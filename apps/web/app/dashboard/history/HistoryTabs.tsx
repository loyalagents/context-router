'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { GRAPHQL_URL } from '@/lib/runtime-config';
import AuditHistoryTab from '../preferences/components/AuditHistoryTab';
import McpAccessHistoryTab from './McpAccessHistoryTab';
import { ActivityGuide } from '@/components/local/DemoSetupGroup';
import { useLocalSession } from '@/components/local/LocalSession';
import { ClearSessionPermissionActivity, type PermissionRevealState } from '@/components/local/SessionPermissionActivity';
import { activityChangeId, activityClientKey, localClientId } from '@/lib/local-client-name';

interface HistoryTabsProps {
  accessToken: string;
  preferenceDefinitions: Array<{
    slug: string;
    category?: string;
    isSensitive: boolean;
  }>;
}

export default function HistoryTabs({
  accessToken,
  preferenceDefinitions,
}: HistoryTabsProps) {
  const session = useLocalSession();
  const local = !!session;
  const demo = session?.capabilities.runtime?.mode === 'demo';
  const Maintenance = demo ? 'details' : 'div';
  const [clientFilter, setClientFilter] = useState(() => local && typeof window !== 'undefined' ? activityClientKey(window.location.hash) : '');
  const [activeTab, setActiveTab] = useState<'audit' | 'mcp'>(() => clientFilter || demo ? 'mcp' : 'audit');
  const [highlightChangeId, setHighlightChangeId] = useState(() => local && typeof window !== 'undefined' ? activityChangeId(window.location.hash) : null);
  const permissionReveal = useRef<PermissionRevealState>({revealed:false,open:true});
  const [generation, setGeneration] = useState(0);
  const [clearing, setClearing] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const pending = useRef(new AbortController());
  const mounted = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const dialog = useRef<HTMLDialogElement | null>(null);
  const invalidate = useCallback(() => {
    pending.current.abort(); pending.current = new AbortController();
    setGeneration((value) => value + 1);
  }, []);
  useEffect(() => {
    if (!local) return;
    const navigate = () => {
      permissionReveal.current = {revealed:false,open:true};
      const key = activityClientKey(window.location.hash);
      setClientFilter(key);
      setHighlightChangeId(activityChangeId(window.location.hash));
      if (key) setActiveTab('mcp');
      invalidate();
    };
    const showAll = () => { permissionReveal.current = {revealed:false,open:true}; setClientFilter(''); setHighlightChangeId(null); setActiveTab('mcp'); invalidate(); };
    window.addEventListener('context-router.activity-all', showAll);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('popstate', navigate);
    return () => { window.removeEventListener('context-router.activity-all', showAll); window.removeEventListener('hashchange', navigate); window.removeEventListener('popstate', navigate); };
  }, [local, invalidate]);
  const changeClientFilter = (value: string) => {
    permissionReveal.current = {revealed:false,open:true};
    setClientFilter(value);
    setHighlightChangeId(null);
    const id = localClientId(value);
    const { pathname, search, hash } = window.location;
    const destination = pathname + search + (id ? `#mcp-client=${id}` : '');
    if (destination !== pathname + search + hash) window.history.pushState(null, '', destination);
  };
  useEffect(() => {
    mounted.current = true;
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('context-router.history.v1');
      channel.current.onmessage = (event) => { if (event.data === 'invalidate') invalidate(); };
    }
    const refresh = () => invalidate();
    window.addEventListener('focus', refresh); window.addEventListener('pageshow', refresh);
    return () => { mounted.current = false; pending.current.abort(); channel.current?.close(); channel.current = null; window.removeEventListener('focus', refresh); window.removeEventListener('pageshow', refresh); };
  }, [invalidate]);
  useEffect(() => { if (confirming) dialog.current?.showModal(); else dialog.current?.close(); }, [confirming]);
  const clear = async () => {
    if (confirmation !== 'CLEAR HISTORY' || clearing) return;
    setConfirming(false); setConfirmation(''); setClearing(true); setMessage(''); invalidate();
    try {
      const response = await authenticatedFetch(GRAPHQL_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` }, body: JSON.stringify({ query: /* GraphQL */ `mutation ClearHistory($confirmation: String!) { clearMyHistory(confirmation: $confirmation) { status preferenceAuditEventsDeleted mcpAccessEventsDeleted } }`, variables: { confirmation: 'CLEAR HISTORY' } }) });
      const result = await response.json();
      if (!mounted.current) return;
      const status = result.data?.clearMyHistory?.status;
      if (!response.ok || result.errors || !status) throw new Error();
      setMessage(status === 'CLEARED' ? (demo ? 'Stored history cleared; session permission changes remain. Concurrent activity may add new events.' : 'Both history streams cleared. Concurrent activity may add new events.') : status === 'ROLLED_BACK' ? 'History clear rolled back because of concurrent activity. Refresh and review before trying again.' : 'Clear outcome is uncertain. Refresh and review before deciding to clear again. No automatic retry was made.');
    } catch { if (mounted.current) setMessage('Clear outcome is uncertain. Refresh and review before deciding to clear again. No automatic retry was made.'); }
    finally { if (mounted.current) { invalidate(); channel.current?.postMessage('invalidate'); setClearing(false); } }
  };

  return (
    <div className={demo ? 'demo-history-layout demo-activity' : 'space-y-6'}>
      <Maintenance className={demo ? 'demo-activity-maintenance' : 'rounded-lg border bg-white p-5 space-y-3'}>
        {demo && <summary>History maintenance</summary>}
        <div className={demo ? 'demo-maintenance-content' : 'space-y-3'}>
        <p>Mutation and MCP access history stay until explicitly cleared. Clearing history preserves current memory, live provenance, schema, identity and client access.</p>
        <p className="text-sm text-gray-600">Old values may remain in history after Clear memory. History clearing does not erase backups, disk remnants or other clients’ transcripts.</p>
        <button type="button" disabled={clearing} onClick={() => { setConfirmation(''); setConfirming(true); }} className="text-red-700 underline disabled:opacity-50">{clearing ? 'Clearing history…' : demo ? 'Clear stored history' : 'Clear both history streams'}</button>
        {message && <p role="status">{message}</p>}
        {demo && <ClearSessionPermissionActivity onInvalidated={() => { invalidate(); channel.current?.postMessage('invalidate'); }}/>}
        </div>
      </Maintenance>
      <dialog ref={dialog} onCancel={() => setConfirming(false)} className="rounded-lg p-6 max-w-xl backdrop:bg-black/40">
        <form onSubmit={(event) => { event.preventDefault(); void clear(); }} className="space-y-4">
          <h2 className="text-xl font-semibold">{demo ? 'Clear stored history?' : 'Clear both history streams?'}</h2>
          <p>{demo ? 'This permanently deletes stored context changes and MCP access events. Session permission changes, current memory and client access remain. There is no undo.' : 'This permanently deletes recorded changes and MCP access events. Current memory and client access remain. There is no undo.'}</p>
          <label htmlFor="history-confirmation" className="block">Type CLEAR HISTORY to confirm</label>
          <input id="history-confirmation" autoFocus value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="border rounded p-2 w-full" autoComplete="off" />
          <div className="flex gap-4"><button disabled={confirmation !== 'CLEAR HISTORY'} className="bg-red-700 text-white rounded px-4 py-2 disabled:bg-gray-400">Clear history permanently</button><button type="button" onClick={() => setConfirming(false)}>Cancel</button></div>
        </form>
      </dialog>
      <div role="tablist" aria-label="History streams" className="inline-flex rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
        {(demo ? ['mcp', 'audit'] as const : ['audit', 'mcp'] as const).map((tab, index, tabs) => <button
          key={tab} type="button" role="tab" id={`${tab}-tab`} aria-controls={`${tab}-panel`} aria-selected={activeTab === tab} tabIndex={activeTab === tab ? 0 : -1}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const destination = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1] : tabs[(index + 1) % tabs.length];
            setActiveTab(destination); document.getElementById(`${destination}-tab`)?.focus();
          }}
          onClick={() => setActiveTab(tab)}
          className={`rounded-md px-4 py-2 text-sm font-medium ${activeTab === tab ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
        >{tab === 'mcp' ? (demo ? 'Assistant access' : 'MCP Access') : (demo ? 'Context changes' : 'Audit')}</button>)}
      </div>

      <div id="audit-panel" role="tabpanel" aria-labelledby="audit-tab" hidden={activeTab !== 'audit'}>
        {demo && <ActivityGuide what="Each row is one edit to a memory: who made it, with the old and new value." how="Edit any memory, then come back." href="/dashboard" action="Go to Context" />}
        <AuditHistoryTab
          key={`audit-${generation}`}
          invalidationSignal={pending.current.signal}
          clientFilter={local ? clientFilter : undefined}
          onClientFilterChange={local ? changeClientFilter : undefined}
          accessToken={accessToken}
          preferenceDefinitions={preferenceDefinitions}
          shouldLoad={!clearing && activeTab === 'audit'}
          showHeader={false}
        />
      </div>

      <div id="mcp-panel" role="tabpanel" aria-labelledby="mcp-tab" hidden={activeTab !== 'mcp'}>
        {demo && <ActivityGuide what="Each row is one thing an assistant asked for, or one access change you made. The label shows the result." how="Change an assistant's access, or ask a connected assistant for something." href="/dashboard/permissions" action="Go to Connections" />}
        <McpAccessHistoryTab
          highlightChangeId={highlightChangeId}
          permissionReveal={permissionReveal}
          key={`mcp-${generation}`}
          invalidationSignal={pending.current.signal}
          clientFilter={local ? clientFilter : undefined}
          onClientFilterChange={local ? changeClientFilter : undefined}
          accessToken={accessToken}
          shouldLoad={!clearing && activeTab === 'mcp'}
        />
      </div>
    </div>
  );
}
