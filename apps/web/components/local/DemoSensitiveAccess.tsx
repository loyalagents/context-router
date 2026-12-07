'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { localJson } from '@/lib/authenticated-fetch';

type Status = { available: boolean; state: string; canStart: boolean; revision?: string; allowanceId?: string; expiresAt?: string };

export default function DemoSensitiveAccess({ clientId, onChanged, disabled, onBusy }: { clientId: string; onChanged: () => void; disabled: boolean; onBusy: (busy: boolean) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const life = useRef({ mounted: false, pending: false, epoch: 0, signature: '', controller: new AbortController() });
  const changed = useRef(onChanged); changed.current = onChanged;
  const accept = useCallback((next: Status) => {
    const signature = `${next.revision}:${next.state}`;
    if (life.current.signature && life.current.signature !== signature) changed.current();
    life.current.signature = signature;
    setStatus(next); setError('');
  }, []);
  const refresh = useCallback(async () => {
    const state = life.current;
    if (state.pending || !state.mounted) return;
    const epoch = ++state.epoch;
    try {
      const next = await localJson<Status>('/api/local/mcp/sensitive-access/status', { id: clientId }, state.controller.signal);
      if (state.mounted && epoch === state.epoch) accept(next);
    } catch {
      if (state.mounted && epoch === state.epoch) { setStatus(null); setError('Sensitive read status is unavailable. Refresh before changing access.'); }
    }
  }, [accept, clientId]);
  useEffect(() => {
    const state = life.current; state.mounted = true; state.controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => { await refresh(); if (state.mounted) timer = setTimeout(poll, 2000); };
    void poll(); const focus = () => { void refresh(); };
    window.addEventListener('focus', focus);
    return () => { state.mounted = false; state.epoch++; state.controller.abort(); clearTimeout(timer); window.removeEventListener('focus', focus); };
  }, [refresh]);
  async function change() {
    const state = life.current;
    if (!status || state.pending || disabled) return;
    const ending = status.state === 'active';
    state.pending = true; state.epoch++; setBusy(true); onBusy(true); setError('');
    try {
      const next = await localJson<Status>(ending ? '/api/local/mcp/sensitive-access/end' : '/api/local/mcp/sensitive-access/start',
        ending ? { id: clientId, allowanceId: status.allowanceId } : { id: clientId, revision: status.revision }, state.controller.signal);
      if (state.mounted) accept(next);
    } catch {
      if (state.mounted) { setStatus(null); setError('Access change could not be confirmed. Refresh status before trying again.'); }
    } finally { state.pending = false; if (state.mounted) { setBusy(false); onBusy(false); void refresh(); } }
  }
  const active = status?.state === 'active';
  const text = !status ? 'Checking sensitive read access…' : !status.available ? 'Temporary sensitive reads are unavailable for this demo.' :
    active && status.expiresAt ? `Sensitive reads allowed until ${new Date(status.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` :
    status.state === 'saved' ? 'Sensitive reads allowed by saved permissions' : status.state === 'partial' ? 'Some sensitive reads allowed by saved permissions' : 'Sensitive reads blocked';
  return <section className="mt-5 rounded border border-blue-200 bg-blue-50 p-4" aria-label="Sensitive read access">
    <h3 className="font-semibold">Temporary sensitive reads</h3>
    <p role="status" className="mt-2">{text}</p>
    <p className="mt-2">Applies to all chats using this agent connection, within its saved category permissions. Allows reading only. Ends after 30 minutes, when you end access, when permissions change, or when Context Router restarts.</p>
    <p className="mt-2">Saved permissions and drafts stay unchanged. Saving permissions ends temporary access.</p>
    {status?.available && !active && !status.canStart && <p className="mt-2">There are no additional sensitive reads to allow within this agent’s saved scope.</p>}
    {error && <p role="alert" className="mt-2">{error}</p>}
    <button type="button" className="demo-button mt-3" disabled={disabled || busy || !!error || !status?.available || (!active && !status.canStart)} onClick={() => void change()}>
      {active ? 'End access now' : 'Allow sensitive reads for 30 minutes'}
    </button>
    {error && <button type="button" className="demo-button mt-3 ml-3" disabled={busy} onClick={() => void refresh()}>Refresh sensitive access</button>}
  </section>;
}
