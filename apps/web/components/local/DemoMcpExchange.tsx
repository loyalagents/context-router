'use client';

import { useEffect, useState } from 'react';
import { localJson } from '@/lib/authenticated-fetch';

type Exchange = { available: true; request: string; response: string } | { available: false; reason: string };
export default function DemoMcpExchange({ clientKey, correlationId, active, invalidationSignal }: {
  clientKey: string; correlationId?: string | null; active: boolean; invalidationSignal?: AbortSignal;
}) {
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [error, setError] = useState(false), [retry, setRetry] = useState(0);
  const [copied, setCopied] = useState('');
  useEffect(() => {
    setExchange(null); setError(false); setCopied('');
    if (!active || invalidationSignal?.aborted) return;
    if (!correlationId) { setExchange({ available: false, reason: 'not-captured' }); return; }
    const controller = new AbortController();
    const signal = invalidationSignal ? AbortSignal.any([controller.signal, invalidationSignal]) : controller.signal;
    const discard = () => { setExchange(null); setCopied(''); };
    signal.addEventListener('abort', discard);
    void localJson<Exchange>('/api/local/mcp/exchange', { clientKey, correlationId }, signal).then(value => {
      if (signal.aborted) return;
      if (value.available) {
        // Keep exactly the captured JSON values; only indentation changes.
        setExchange({ available: true, request: JSON.stringify(JSON.parse(value.request), null, 2), response: JSON.stringify(JSON.parse(value.response), null, 2) });
      } else setExchange(value);
    }).catch(() => { if (!signal.aborted) setError(true); });
    return () => { signal.removeEventListener('abort', discard); controller.abort(); };
  }, [clientKey, correlationId, active, invalidationSignal, retry]);
  if (!active || invalidationSignal?.aborted) return null;
  if (error) return <div role="alert">Call details could not be loaded. <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>Retry call details</button></div>;
  if (!exchange) return <p role="status">Loading request and response…</p>;
  if (!exchange.available) return <p role="status">{exchange.reason === 'too-large'
    ? 'This call exceeded the 1 MiB capture limit. Its full bodies were not retained.'
    : 'Full call bodies are unavailable. Only recent calls from this demo app session are retained. Make a new call, then open its details.'}</p>;
  async function copy(label: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(`${label} copied`); }
    catch { setCopied('Copy failed. Select the JSON to copy it manually.'); }
  }
  return <section aria-label="Request and response" className="space-y-3">
    <p className="text-xs text-gray-500">JSON-RPC request and response bodies captured for this demo app session.</p>
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      {(['Request', 'Response'] as const).map(label => {
        const text = label === 'Request' ? exchange.request : exchange.response;
        return <div key={label} className="min-w-0 overflow-hidden rounded-lg border border-gray-200">
          <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-4 py-3">
            <h3 className="text-sm font-semibold text-gray-800">{label}</h3>
            <button type="button" className="text-sm text-blue-700 underline" onClick={() => void copy(label, text)}>Copy {label.toLowerCase()}</button>
          </div>
          <pre aria-label={`${label} JSON`} tabIndex={0} className="max-h-[32rem] overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs leading-5 text-gray-700">{text}</pre>
        </div>;
      })}
    </div>
    {copied && <p role="status" className="text-xs">{copied}</p>}
  </section>;
}
