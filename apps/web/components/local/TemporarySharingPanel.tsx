'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { localJson } from '@/lib/authenticated-fetch';

const labels = {
  scope: 'Work context denied',
  'preference-revoked': 'Preference denied after revocation',
  approved: 'Access approved',
  revoked: 'Access revoked',
  removed: 'Preference removed locally',
  admitted: 'Read admitted',
  denied: 'Request denied',
  withheld: 'Reply withheld',
  declined: 'Request declined',
  changed: 'Saved data changed',
  disconnected: 'Connection closed',
  expired: 'Session or time limit reached',
};
type View = {
  supervised?: true;
  codeMismatch?: true;
  stage: 'idle' | 'pending' | 'review' | 'active';
  id?: string;
  expires?: number;
  field?: string;
  value?: string;
  historyGap: boolean;
  removed: boolean;
  removal?: { id: string; field: string; value: string; expires: number };
  activity: { event: keyof typeof labels; id: string; at: number }[];
};
const primary = 'rounded-lg bg-slate-900 px-4 py-2 font-medium text-white disabled:opacity-50';

export default function TemporarySharingPanel() {
  const [view, setView] = useState<View>();
  const [updates, setUpdates] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mismatchId, setMismatchId] = useState<string>();
  const [unknown, setUnknown] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const run = useCallback(async (action: string, details = {}) => {
    const change = action !== 'status';
    if (saving.current || (!change && operation.current)) return;
    operation.current?.abort();
    const controller = new AbortController();
    operation.current = controller;
    if (change) {
      saving.current = true;
      setBusy(true);
      setError('');
      setMismatchId(undefined);
    }
    try {
      const route = action.endsWith('Removal') ? '/api/local/preferences/removal' : '/api/local/mcp/temporary';
      const next = await localJson<View>(route, { action, ...details },
        AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
      if (operation.current !== controller) return;
      if (next.codeMismatch) setMismatchId(next.id);
      setView(next);
      setUpdates(n => n + 1);
      setUnknown(false);
    } catch {
      if (operation.current !== controller) return;
      setUnknown(true);
      if (change) setError(action === 'reviewRemoval'
        ? 'Couldn’t review removal. This fixture needs one manually saved global response.format. Location copies, earlier deletions or archived definitions can prevent removal.'
        : action === 'review'
        ? 'Review failed. Check the code and request time.'
        : 'Change unconfirmed. Check current access before taking another action.');
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        saving.current = false;
        setBusy(false);
      }
    }
  }, []);

  const supervised = view?.supervised;
  useEffect(() => {
    const refresh = () => { if (supervised || !document.hidden) void run('status'); };
    refresh();
    const timer = setInterval(refresh, supervised ? 750 : 2000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      operation.current?.abort();
      operation.current = null;
    };
  }, [run, supervised]);

  const mismatch = !!mismatchId && mismatchId === view?.id;
  const active = view?.stage === 'active';
  const request = view?.stage === 'pending' || view?.stage === 'review';
  return (
    <section aria-label="Temporary sharing" aria-busy={busy}
      data-relay-stage={supervised ? (unknown ? 'unknown' : view.stage) : undefined}
      data-updates={supervised ? updates : undefined}
      data-request={supervised ? view.id : undefined}
      className="mb-8 rounded-2xl border border-slate-300 bg-white text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">{!view ? 'Checking connection' :
            supervised ? 'Marina · Supervised synthetic demo' : 'Offline · Synthetic connection'}</p>
          <h2 className="text-lg font-semibold">Temporary sharing</h2>
        </div>
        <span role="status" className={active && !unknown ? 'font-semibold text-emerald-800' : 'font-medium'}>
          {unknown ? 'Access unknown' : !view ? 'Checking access…' : active ? 'Access active' : 'No access'}
        </span>
      </header>
      <div className="grid gap-6 p-5 text-sm md:grid-cols-2">
        <div className="space-y-3">
          {supervised ? <div className="space-y-2">
            <p>Only the paired connection can read Marina’s fictional response format once. It cannot read work context or edit anything.</p>
            <p>Use only with the approved demo client. Context Router cannot verify the app or chat. In Claude Desktop the result may go to Anthropic.</p>
          </div> : view && <p>This permission lets the simulated connection read only your saved response format. It cannot edit anything. Other connections keep their own permissions.</p>}
          {view?.removed && <p>The response format is unavailable in this fixture. Earlier replies and backups may still contain it.</p>}
          {supervised && view?.stage === 'idle' && view.activity.length > 0 &&
            <p>Sharing ended. Previously shared replies cannot be recalled.</p>}
          {view?.stage === 'idle' && !view.removed && (!supervised || !view.activity.length) && <p>Waiting for a request. Save a fictional text preference named <code>response.format</code> first.</p>}
          {view?.expires && !unknown && <p className="font-medium">
            {active ? 'Access ends' : 'Request expires'} at {new Date(view.expires).toLocaleTimeString()} · {view.id?.slice(0, 8)}
          </p>}
          {error && <p role="alert" className="text-red-800">{error}</p>}
          {view?.stage === 'pending' && !unknown && (
            <form key={view.id} className="space-y-2" onSubmit={event => {
              event.preventDefault();
              const code = String(new FormData(event.currentTarget).get('code')).trim().toUpperCase();
              void run('review', { code });
            }}>
              <label className="block">Connection code
                <input className="mt-1 block w-full rounded border p-2 font-mono" name="code" required
                  aria-invalid={mismatch} aria-describedby={mismatch ? 'pairing-error' : undefined}
                  maxLength={8} pattern="[A-Fa-f0-9]{8}" autoComplete="off" />
              </label>
              {mismatch && <p id="pairing-error" role="alert" className="text-red-800">
                That code didn’t match. Check the eight characters and try again.
              </p>}
              <button disabled={busy} className={primary}>Review preference</button>
            </form>
          )}
          {view?.stage === 'review' && !unknown && (view.value ? <>
            <p className="font-medium">Share this exact value of {view.field}?</p>
            <blockquote className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-3">{view.value}</blockquote>
            {supervised ? <p>One read during this supervised session, up to 12 minutes from the first armed request. No automatic renewal.</p> :
              <p>Repeated reads are allowed until you revoke, change saved data, lock the dashboard or disconnect. No automatic renewal.</p>}
            <button disabled={busy} className={primary} onClick={() => void run('approve', { id: view.id })}>
              {supervised ? 'Allow one demo read' : 'Allow for 15 minutes'}
            </button>
          </> : <p>Review in progress in another session.</p>)}
          {active && <p>Revoking stops future reads. It cannot recall earlier replies.</p>}
          {(request || active) && <div>
            <button data-revoke={supervised && active ? 'true' : undefined} className="rounded-lg border border-red-700 px-4 py-2 font-medium text-red-800" disabled={busy}
              onClick={() => void run('revoke', { id: view?.id })}>
              {active ? 'Revoke access' : 'Decline request'}
            </button>
          </div>}
          {view && !supervised && !view.removed && !unknown && <div className="space-y-2 border-t pt-3">
            {view.removal ? <>
              <h3 className="font-semibold">Remove this synthetic {view.removal.field}?</h3>
              <blockquote className="whitespace-pre-wrap break-words rounded-lg bg-slate-100 p-3">{view.removal.value}</blockquote>
              <p>This ends sharing, clears the value and its history snapshots, and blocks saving this field again in this fixture. Activity remains. Backups, disk remnants and earlier replies may still contain the value.</p>
              <p>Confirm by {new Date(view.removal.expires).toLocaleTimeString()}.</p>
              <div className="flex flex-wrap gap-2">
                <button disabled={busy} className="rounded-lg bg-red-800 px-4 py-2 font-medium text-white disabled:opacity-50"
                  onClick={() => void run('confirmRemoval', { id: view.removal?.id })}>Remove from this fixture</button>
                <button disabled={busy} className="rounded-lg border px-4 py-2"
                  onClick={() => void run('cancelRemoval', { id: view.removal?.id })}>Cancel</button>
              </div>
            </> : <button disabled={busy} className="font-medium text-red-800 underline"
              onClick={() => void run('reviewRemoval')}>Review removal</button>}
          </div>}
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Activity</h3>
          <p className="text-slate-600">Latest 30 events, newest first. Admission means the read was authorized. Delivery can still fail.</p>
          {view?.historyGap && <p role="alert">Activity may be incomplete after a storage or connection error.</p>}
          {view?.activity.length === 0 && <p>No activity yet.</p>}
          <ol className="max-h-64 overflow-auto">
            {view?.activity.map(({ at, event, id }, i) => (
              <li key={i} data-event={supervised ? event : undefined} data-permission={supervised ? id : undefined} className="flex flex-wrap justify-between gap-1 border-t py-2">
                <span>{labels[event]}</span>
                <span className="text-slate-600">{new Date(at).toLocaleTimeString()} · {id.slice(0, 8)}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
