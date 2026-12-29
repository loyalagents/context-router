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
import { ManagementContext, ManagementError, type Call } from './management';
import DemoShell from '../components/local/DemoShell';
import type {
  Management,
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
  const [checking, setChecking] = useState(false);
  const verifying = useRef(false);
  const expiry = useRef<Clock | null>(null);
  const timer = useRef(0);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const instance = useRef('');
  const attempt = useRef(0);
  const current = useRef<typeof access>(null);
  const clear = useCallback(() => {
    attempt.current++;
    current.current = null;
    window.clearTimeout(timer.current);
    expiry.current = null;
    verifying.current = false;
    restoreFocus.current = null;
    setChecking(false);
    setReady(false);
    setAccess(null);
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
        if (current.current !== access) throw new Error('Locked');
        return result;
      } catch (e) {
        if (current.current === access && e instanceof ManagementError) {
          if (e.status === 401) clear();
          else if (e.status === 403) retire();
        }
        throw e;
      }
    },
    [access, clear, retire],
  );

  useLayoutEffect(() => {
    if (!checking && restoreFocus.current) {
      restoreFocus.current.focus();
      restoreFocus.current = null;
    }
  }, [checking]);

  useEffect(() => {
    if (!access) return;
    const scheduleLock = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(lock, Math.ceil(timeLeft(expiry.current)));
    };
    scheduleLock();
    const check = async () => {
      if (current.current !== access || verifying.current) return;
      verifying.current = true;
      restoreFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setChecking(true);
      // Retry one interrupted read only. Each attempt first verifies the public
      // run ID. A lock, expiry or new login invalidates all pending completions.
      for (let n = 0; n < 2; n++) {
        if (current.current !== access) return;
        try {
          await checkInstance();
          if (current.current !== access) return;
          if (timeLeft(expiry.current) <= 0) return lock();
          const started = clock();
          const status = await request('session', {}, access);
          if (current.current !== access) return;
          if (status.label !== access.label) return retire();
          expiry.current = deadline(started, status.remainingMs, expiry.current);
          scheduleLock();
          verifying.current = false;
          setChecking(false);
          return;
        } catch (e) {
          if (current.current !== access) return;
          if (e instanceof ManagementError && e.status === 401) return clear();
          if (!(e instanceof TransportError) || n > 0) return retire();
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      }
    };
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', lock);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', lock);
    };
  }, [access, lock, checkInstance, clear, retire]);

  async function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || disconnected || !ready) return;
    const id = ++attempt.current;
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
      expiry.current = deadline(started, result.remainingMs);
      current.current = result;
      setAccess(result);
    } catch (e) {
      if (attempt.current !== id) return;
      if (e instanceof ManagementError && e.status === 401)
        setError('Unable to unlock. Type unlock in the running terminal for a fresh code.');
      else retire();
    } finally {
      setBusy(false);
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
    <ManagementContext.Provider value={call}>
      {checking && (
        <main className="local-session-screen">
          <section>
            <p role="status">Rechecking this session…</p>
            <button className="demo-button" onClick={lock}>
              Lock dashboard
            </button>
          </section>
        </main>
      )}
      <div hidden={checking} inert={checking}>
        <DemoShell profile={access.label} busy={false} onLock={lock}>
          {children}
        </DemoShell>
      </div>
    </ManagementContext.Provider>
  );
}
