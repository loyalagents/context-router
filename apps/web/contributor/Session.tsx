'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import DemoShell from '../components/local/DemoShell';
import type {
  Management,
  Session as BrowserSession,
  Status,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';

type Call = <K extends Exclude<keyof Management, 'unlock' | 'instance'>>(
  action: K,
  body: Management[K][0],
) => Promise<Management[K][1]>;
const Context = createContext<Call | null>(null);
export function useManagement() {
  const api = useContext(Context);
  if (!api) throw new Error('Unlock required');
  return api;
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
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export default function Session({ children }: { children: ReactNode }) {
  const [access, setAccess] = useState<(BrowserSession & Status) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [disconnected, setDisconnected] = useState(false);
  const instance = useRef('');
  const attempt = useRef(0);
  const current = useRef<typeof access>(null);
  const retire = useCallback((warning = '') => {
    attempt.current++;
    current.current = null;
    setAccess(null);
    setError(warning);
    setDisconnected(true);
  }, []);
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
    check();
    window.addEventListener('focus', check);
    return () => {
      active = false;
      window.removeEventListener('focus', check);
    };
  }, [access, disconnected, checkInstance, retire]);
  const lock = useCallback(() => {
    const previous = current.current;
    if (!previous) return;
    const id = ++attempt.current;
    current.current = null;
    setReady(false);
    setAccess(null);
    void request('lock', {}, previous).catch((e) => {
      if (id === attempt.current && e.message !== '401')
        retire('Could not confirm lock. Stop the running command to end all sessions.');
    });
  }, [retire]);
  const call = useCallback<Call>(
    async (action, body) => {
      if (!access || current.current !== access) throw new Error('Locked');
      try {
        const result = await request(action, body, access);
        if (current.current !== access) throw new Error('Locked');
        return result;
      } catch (e) {
        if (current.current === access && e instanceof Error) {
          if (e.message === '401') lock();
          else if (e.message === '403') retire();
        }
        throw e;
      }
    },
    [access, lock, retire],
  );
  useEffect(() => {
    if (!access) return;
    const timeout = setTimeout(lock, access.remainingMs);
    const check = () => {
      void checkInstance()
        .then(() => call('session', {}))
        .catch(() => {
          if (current.current === access) retire();
        });
    };
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', lock);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', lock);
    };
  }, [access, call, lock, checkInstance, retire]);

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
      const result = await request('unlock', { code });
      if (attempt.current !== id) return;
      current.current = result;
      setAccess(result);
    } catch (e) {
      if (attempt.current !== id) return;
      if (e instanceof Error && e.message === '401')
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
    <Context.Provider value={call}>
      <DemoShell profile={access.label} busy={false} onLock={lock}>
        {children}
      </DemoShell>
    </Context.Provider>
  );
}
