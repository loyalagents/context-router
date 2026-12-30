'use client';

import {
  useLayoutEffect,
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ManagementContext, ManagementError, ProfileSwitchContext, type Call } from './management';
import DemoShell from '../components/local/DemoShell';
import type {
  Management,
  ProfileReview,
  Session as BrowserSession,
  Status,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';

type Access = BrowserSession & Status;
class TransportError extends Error {}
function interrupted(): never {
  throw new TransportError();
}

const clock = () => ({ wall: Date.now(), elapsed: performance.now() });
type Clock = ReturnType<typeof clock>;
function timeLeft(end: Clock | null) {
  return end ? Math.min(end.wall - Date.now(), end.elapsed - performance.now()) : 0;
}

// Include transit time in the lifetime. A delayed response, clock change or
// Fast Refresh must never give an existing session a later deadline.
function deadline(start: Clock, ms: number, previous: Clock | null = null) {
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 3600000) throw new Error('Invalid session lifetime');
  const end = {
    wall: Math.min(start.wall + ms, previous?.wall ?? Infinity),
    elapsed: Math.min(start.elapsed + ms, previous?.elapsed ?? Infinity),
  };
  if (timeLeft(end) <= 0) throw new Error('Expired session');
  return end;
}

async function request<K extends keyof Management>(
  action: K,
  body: Management[K][0],
  binding?: BrowserSession,
): Promise<Management[K][1]> {
  const response = await fetch('/manage/app/' + action, {
    method: 'POST',
    credentials: 'omit',
    keepalive: action === 'lock',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...(binding ? { 'x-cr-session': binding.session, 'x-cr-csrf': binding.csrf } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(action === 'instance' || action === 'session' ? 5000 : 15000),
  }).catch(interrupted);
  if (!response.ok) throw new ManagementError(response.status);
  // Headers can arrive before the connection drops. Malformed JSON is a
  // protocol failure and must never enter the transport retry.
  const text = await response.text().catch(interrupted);
  return JSON.parse(text);
}

export default function Session({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const [checking, setChecking] = useState<boolean | 'profile'>(false);
  const [verifiedProbe, setVerifiedProbe] = useState(0);
  const [generation, setGeneration] = useState(0);
  const peers = useRef<BroadcastChannel | null>(null);
  const pending = useRef<Set<string> | null>(null);
  const switching = useRef(false);
  const verifying = useRef(false);
  const expiry = useRef<Clock | null>(null);
  const timer = useRef(0);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const instance = useRef('');
  const attempt = useRef(0);
  const probe = useRef(0);
  const current = useRef<typeof access>(null);
  const clear = useCallback(() => {
    attempt.current++;
    pending.current = null;
    current.current = null;
    window.clearTimeout(timer.current);
    expiry.current = null;
    verifying.current = false;
    switching.current = false;
    restoreFocus.current = null;
    setBusy(false);
    setChecking(false);
    setReady(false);
    setAccess(null);
  }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('context-router.profiles');
    peers.current = channel;
    // A switch can overtake a pending unlock or another switch reply. Only
    // remember notices until we know which activation that reply belongs to.
    channel.onmessage = ({ data }) => {
      if (typeof data === 'string') pending.current?.add(data);
    };
    return () => {
      peers.current = null;
      channel.close();
    };
  }, []);
  const retire = useCallback(
    (warning = '') => {
      clear();
      setError(warning);
      setDisconnected(true);
    },
    [clear],
  );
  const checkInstance = useCallback(async () => {
    const result = await request('instance', {});
    if (
      !result.instance ||
      typeof result.instance !== 'string' ||
      (instance.current && instance.current !== result.instance)
    )
      throw new Error('Launcher changed');
    instance.current = result.instance;
  }, []);
  useEffect(() => {
    if (access || disconnected) return;
    let active = true;
    const check = () => {
      void checkInstance()
        .then(() => {
          if (active) setReady(true);
        })
        .catch(() => {
          if (active && !current.current) retire();
        });
    };
    const leave = () => {
      attempt.current++;
      pending.current = null;
      setBusy(false);
    };
    check();
    window.addEventListener('pagehide', leave);
    window.addEventListener('focus', check);
    return () => {
      active = false;
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('focus', check);
    };
  }, [access, disconnected, checkInstance, retire]);
  const lock = useCallback(() => {
    const previous = current.current;
    if (!previous) return;
    const warning = 'Could not confirm lock. Stop the running command to end all sessions.';
    // Never send even a lock request to an unverified launcher.
    if (verifying.current) return retire(warning);
    clear();
    const id = attempt.current;
    void request('lock', {}, previous).catch((e) => {
      if (id === attempt.current && !(e instanceof ManagementError && e.status === 401)) retire(warning);
    });
  }, [clear, retire]);

  const call = useCallback<Call>(
    async (action, body) => {
      if (!access || current.current !== access || verifying.current) throw new Error('Locked');
      if (timeLeft(expiry.current) <= 0) {
        clear();
        throw new Error('Expired');
      }
      try {
        const result = await request(action, body, access);
        if (current.current !== access || switching.current) throw new Error('Locked');
        return result;
      } catch (e) {
        if (current.current === access && !switching.current && e instanceof ManagementError) {
          if (e.status === 401) clear();
          else if (e.status === 403) retire();
        }
        throw e;
      }
    },
    [access, clear, retire],
  );

  // Always check a switch reply. Recheck an unlock only when a peer
  // announced a possible switch away from that same activation in transit.
  async function accept(next: Access, started: Clock, notices: Set<string>) {
    if (typeof next.activation !== 'string' || !next.activation)
      throw new Error('Missing activation');
    let end = deadline(started, next.remainingMs, expiry.current);
    while (notices.delete(next.activation)) {
      await checkInstance();
      if (pending.current !== notices) return;
      const checkingAt = clock();
      const status = await request('session', {}, next);
      if (pending.current !== notices) return;
      if (status.label !== next.label || status.activation !== next.activation)
        throw new Error('Stale profile');
      end = deadline(checkingAt, status.remainingMs, end);
    }
    expiry.current = end;
    current.current = next;
    setAccess(next);
  }

  async function switchProfile({ handle, label, current: from }: ProfileReview) {
    if (!access || current.current !== access || access.label !== from || verifying.current)
      throw new Error('Locked');
    if (timeLeft(expiry.current) <= 0) {
      clear();
      throw new Error('Expired');
    }
    // Fence overlapping focus probes and responses until the old session
    // is retired. A lost reply must never trigger another approval.
    const id = ++attempt.current;
    const notices = new Set<string>();
    pending.current = notices;
    switching.current = true;
    verifying.current = true;
    setChecking('profile');
    const started = clock();
    let committed = false;
    try {
      const next = await request('approveProfile', { handle }, access);
      committed = true;
      peers.current?.postMessage(access.activation);
      if (current.current !== access) return;
      if (
        next.label !== label ||
        next.activation === access.activation ||
        typeof next.session !== 'string' ||
        !next.session ||
        next.session === access.session ||
        typeof next.csrf !== 'string' ||
        !next.csrf ||
        next.csrf === access.csrf
      )
        throw new Error('Invalid profile change');
      notices.add(next.activation);
      await accept(next, started, notices);
      if (current.current === next) setGeneration((previous) => previous + 1);
    } catch (e) {
      // Even if the initiating tab locked, the server could have completed
      // the switch. Only outgoing peers need to check their own session.
      if (!committed && !(e instanceof ManagementError && e.status < 500))
        peers.current?.postMessage(access.activation);
      if (current.current !== access) return;
      if (!committed && e instanceof ManagementError) {
        if (e.status === 401) return clear();
        if (e.status === 403) return retire();
        if (e.status === 409 || e.status === 422) {
          // A peer can switch while a refusal is in transit. Verify that
          // this tab still owns its old session before redisplaying it.
          if (notices.has(access.activation)) {
            try {
              await accept(access, clock(), notices);
            } catch {
              if (current.current === access) clear();
              return;
            }
          }
          throw e;
        }
      }
      const reason = committed
        ? 'Profile changed. Could not confirm this session.'
        : 'Switch outcome unknown.';
      retire(
        reason + ' Type unlock in the running terminal for a fresh code and check the current profile.',
      );
    } finally {
      if (attempt.current === id) {
        pending.current = null;
        verifying.current = false;
        switching.current = false;
        setChecking(false);
      }
    }
  }

  useLayoutEffect(() => {
    if (!verifiedProbe || verifiedProbe !== probe.current || !current.current || verifying.current) return;
    // Resume only after the same session is visible and has its focus back.
    restoreFocus.current?.focus();
    restoreFocus.current = null;
    window.dispatchEvent(new Event('context-router.session-resumed'));
  }, [verifiedProbe]);

  useEffect(() => {
    if (!access) return;
    const scheduleLock = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(lock, Math.ceil(timeLeft(expiry.current)));
    };
    scheduleLock();
    const check = async (peer = false) => {
      if (current.current !== access || switching.current || (verifying.current && !peer)) return;
      const id = ++probe.current;
      const active = () => current.current === access && id === probe.current;
      if (!verifying.current && !restoreFocus.current)
        restoreFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      verifying.current = true;
      window.dispatchEvent(new Event('context-router.session-checking'));
      setChecking(true);
      // Retry one interrupted read only. Each attempt first verifies the public
      // run ID. A lock, expiry or new login invalidates all pending completions.
      for (let n = 0; n < 2; n++) {
        if (!active()) return;
        try {
          await checkInstance();
          if (!active()) return;
          if (timeLeft(expiry.current) <= 0) return lock();
          const started = clock();
          const status = await request('session', {}, access);
          if (!active()) return;
          if (status.label !== access.label || status.activation !== access.activation) return retire();
          expiry.current = deadline(started, status.remainingMs, expiry.current);
          scheduleLock();
          verifying.current = false;
          setChecking(false);
          setVerifiedProbe(id);
          return;
        } catch (e) {
          if (!active()) return;
          if (e instanceof ManagementError && e.status === 401) return clear();
          if (!(e instanceof TransportError) || n > 0) return retire();
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }
    };
    const focus = () => void check();
    const channel = peers.current;
    const changed = ({ data }: MessageEvent) => {
      // A late notice cannot affect a newer session, even after A → B → A.
      // Supersede any probe that could have completed before the switch.
      if (data === access.activation) void check(true);
    };
    channel?.addEventListener('message', changed);
    window.addEventListener('focus', focus);
    window.addEventListener('pagehide', lock);
    return () => {
      window.clearTimeout(timer.current);
      channel?.removeEventListener('message', changed);
      window.removeEventListener('focus', focus);
      window.removeEventListener('pagehide', lock);
    };
  }, [access, lock, checkInstance, clear, retire]);

  async function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disconnected || !ready) return;
    const id = ++attempt.current;
    const notices = new Set<string>();
    pending.current = notices;
    const code = String(new FormData(e.currentTarget).get('code')).trim();
    e.currentTarget.reset();
    setBusy(true);
    setError('');
    try {
      await checkInstance();
      if (attempt.current !== id) return;
      const started = clock();
      const result = await request('unlock', { code });
      if (attempt.current !== id) return;
      await accept(result, started, notices);
    } catch (e) {
      if (attempt.current !== id) return;
      if (e instanceof ManagementError && e.status === 401)
        setError('Unable to unlock. Type unlock in the running terminal for a fresh code.');
      else retire();
    } finally {
      if (pending.current === notices) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  if (disconnected)
    return (
      <main className="local-session-screen">
        <section>
          <h1>Dashboard disconnected</h1>
          {error && <p role="alert">{error}</p>}
          <p>Close this tab and open the current dashboard address from your terminal.</p>
        </section>
      </main>
    );
  if (!access && !ready)
    return (
      <main className="local-session-screen" role="status">
        Checking launcher…
      </main>
    );
  if (!access)
    return (
      <main className="local-session-screen">
        <form onSubmit={unlock}>
          <div className="profile-identity">
            <span className="demo-logo">cr</span>Context Router
          </div>
          <h1>Unlock your dashboard</h1>
          <p>
            Enter the one-time code from the file shown in your terminal. Use fictional information only.
          </p>
          <label>
            Unlock code
            <input name="code" type="password" required autoComplete="off" disabled={busy} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="demo-button demo-primary" disabled={busy}>
            {busy ? 'Unlocking…' : 'Unlock dashboard'}
          </button>
          <p className="hint">
            Need another code? Type <code>unlock</code> in the running terminal.
          </p>
        </form>
      </main>
    );
  return (
    <ManagementContext.Provider key={generation} value={call}>
      {checking && (
        <main className="local-session-screen">
          <section>
            <p role="status">
              {checking === 'profile' ? 'Switching profile…' : 'Rechecking this session…'}
            </p>
            <button className="demo-button" onClick={lock}>
              Lock dashboard
            </button>
          </section>
        </main>
      )}
      <div hidden={!!checking} inert={!!checking}>
        <ProfileSwitchContext.Provider value={switchProfile}>
          <DemoShell profile={access.label} busy={false} onLock={lock}>
            {children}
          </DemoShell>
        </ProfileSwitchContext.Provider>
      </div>
    </ManagementContext.Provider>
  );
}
