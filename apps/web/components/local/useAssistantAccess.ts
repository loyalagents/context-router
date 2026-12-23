'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { localJson } from '@/lib/authenticated-fetch';
import { fieldAccess, type Authority, type FieldAccess } from './access-levels';
import { shortClientName, useClientDisplayName } from './ClientNames';
import { maximumValueLevel, type McpPolicy } from './McpPermissionsEditor';

type Client = { id: string; label: string; revoked: boolean; policy: McpPolicy; temporarySensitiveAccess?: { expiresAt: string } };
type Inspection = { status: string; effective?: (Authority & { target: string })[] };
export type AssistantAccess = {
  id: string; name: string; fullName: string; maximum: string; allowSensitive: boolean; temporaryUntil?: string;
  /** Undefined entries were not confirmed by the server and must never read as allowed or blocked. */
  fields: Record<string, FieldAccess>;
};
const inspectable = (slug: string) => slug.length <= 128 && /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(slug);

/** Reads what each connected assistant can do with these fields, using the MCP evaluator. */
export function useAssistantAccess(slugs: string[]) {
  const display = useClientDisplayName();
  const [clients, setClients] = useState<(Omit<AssistantAccess, 'name' | 'fullName'> & { label: string })[] | null>(null);
  const [error, setError] = useState(false);
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration(value => value + 1), []);
  const key = [...new Set(slugs)].filter(inspectable).sort().join(',');
  const loaded = useRef('');
  useEffect(() => {
    const channel = new BroadcastChannel('context-router.mcp-management.v1');
    channel.onmessage = refresh;
    window.addEventListener('focus', refresh); window.addEventListener('pageshow', refresh);
    return () => { channel.close(); window.removeEventListener('focus', refresh); window.removeEventListener('pageshow', refresh); };
  }, [refresh]);
  useEffect(() => {
    if (!key) { setClients(null); return; }
    const controller = new AbortController(), targets = key.split(',');
    if (loaded.current !== key) setClients(null);
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const active: Client[] = [];
      let after: string | undefined;
      do {
        const page: { items: Client[]; nextCursor: string | null } = await localJson('/api/local/mcp/list', after ? { after } : {}, controller.signal);
        active.push(...page.items.filter(item => !item.revoked));
        after = page.nextCursor ?? undefined;
      } while (after);
      const next = [];
      for (const client of active) {
        const fields: Record<string, FieldAccess> = {};
        for (let at = 0; at < targets.length; at += 32) {
          const data = await localJson<Inspection>('/api/local/mcp/inspect', { id: client.id, targets: targets.slice(at, at + 32) }, controller.signal);
          if (data.status !== 'AVAILABLE') break;
          for (const row of data.effective ?? []) fields[row.target] = fieldAccess(row);
        }
        next.push({ id: client.id, label: client.label, maximum: maximumValueLevel(client.policy), allowSensitive: client.policy.allowSensitive, temporaryUntil: client.temporarySensitiveAccess?.expiresAt, fields });
      }
      if (controller.signal.aborted) return;
      loaded.current = key; setClients(next); setError(false);
      const ends = next.flatMap(item => item.temporaryUntil ? [Date.parse(item.temporaryUntil)] : []);
      if (ends.length) expiry = setTimeout(refresh, Math.max(1000, Math.min(...ends) - Date.now() + 500));
    })().catch(() => {
      // Old access must not stay on screen as if it were current.
      if (!controller.signal.aborted) { setClients(null); setError(true); }
    });
    return () => { controller.abort(); clearTimeout(expiry); };
  }, [key, generation, refresh]);
  const assistants = clients?.map(({ label, ...client }) => {
    const fullName = display(client.id, label);
    return { ...client, fullName, name: shortClientName(fullName) };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) ?? null;
  return { assistants, error, refresh };
}
