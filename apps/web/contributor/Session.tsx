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

type Call = <K extends Exclude<keyof Management, 'unlock'>>(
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
  const current = useRef<typeof access>(null);
  const lock = useCallback(() => {
    const previous = current.current;
    current.current = null;
    setAccess(null);
    if (previous) void request('lock', {}, previous).catch(() => {});
  }, []);
  const call = useCallback<Call>(
    async (action, body) => {
      if (!access || current.current !== access) throw new Error('Locked');
      try {
        const result = await request(action, body, access);
        if (current.current !== access) throw new Error('Locked');
        return result;
      } catch (e) {
        if (current.current === access && e instanceof Error && ['401', '403'].includes(e.message))
          lock();
        throw e;
      }
    },
    [access, lock],
  );
  useEffect(() => {
    if (!access) return;
    const timeout = setTimeout(lock, access.remainingMs);
    const check = () => {
      void call('session', {}).catch(() => {
        if (current.current === access) lock();
      });
    };
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', lock);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', lock);
    };
  }, [access, call, lock]);

  async function unlock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code')).trim();
    e.currentTarget.reset();
    setBusy(true);
    setError('');
    try {
      const result = await request('unlock', { code });
      current.current = result;
      setAccess(result);
    } catch {
      setError('Unable to unlock. Type unlock in the running terminal for a fresh code.');
    } finally {
      setBusy(false);
    }
  }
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
