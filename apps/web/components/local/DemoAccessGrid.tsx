'use client';

import { useCallback, useEffect, useState } from 'react';
import { localGraphql } from '@/lib/authenticated-fetch';
import { categoryTarget, summarizeCategory } from './access-levels';
import { useAssistantAccess, type AssistantAccess } from './useAssistantAccess';

export type AccessCategory = { name: string; target: string };
type Data = { activePreferences: { slug: string; category: string | null }[]; preferenceCatalog: { slug: string; category: string }[] };
const query = /* GraphQL */ `query DemoAccessGrid { activePreferences { slug category } preferenceCatalog { slug category } }`;

/** Shows the server's current decision for every saved memory. Editing always goes through preview and save. */
export default function DemoAccessGrid({ canEdit, edit }: {
  canEdit: (id: string) => boolean;
  edit: (id: string, trigger: HTMLButtonElement, name?: string, category?: AccessCategory) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    void localGraphql<Data>(query, undefined, controller.signal)
      .then(value => { if (!controller.signal.aborted) { setData(value); setFailed(false); } })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    window.addEventListener('focus', reload);
    return () => { controller.abort(); window.removeEventListener('focus', reload); };
  }, [attempt, reload]);
  const memories = data?.activePreferences ?? [];
  const { assistants, error, refresh } = useAssistantAccess(memories.map(item => item.slug));
  const categories = [...new Set(memories.map(item => item.category || 'Other'))].sort();
  const visible = (assistant: AssistantAccess) => {
    const levels = memories.map(item => assistant.fields[item.slug]?.level);
    return levels.some(level => !level) ? 'Some access could not be confirmed.' : `Can see ${levels.filter(level => level !== 'Blocked').length} of ${memories.length} memories`;
  };
  return <section className="demo-access" aria-label="Who can see what">
    <h2>Who can see what</h2>
    <p>Every saved memory, by category and assistant. Select a cell to change it; you preview the result before anything is saved.</p>
    {failed || error ? <p role="alert">Current access could not be loaded. <button type="button" className="demo-link" onClick={() => { reload(); refresh(); }}>Try again</button></p>
      : !data || (memories.length > 0 && !assistants) ? <p role="status">Checking what each assistant can see…</p>
      : !memories.length ? <p>No memories are saved yet.</p>
      : !assistants?.length ? <p>No assistants are connected.</p>
      : <div className="demo-access-scroll" tabIndex={0} role="region" aria-label="Access table"><table>
        <thead><tr><th scope="col">Category</th>{assistants.map(assistant => <th scope="col" key={assistant.id}>
          <span title={assistant.fullName}>{assistant.name}</span>
          <small>{visible(assistant)}</small>
          <small>{assistant.temporaryUntil ? `Sensitive reads until ${new Date(assistant.temporaryUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `Sensitive data: ${assistant.allowSensitive ? 'on' : 'off'}`}</small>
          <button type="button" className="demo-link" aria-label={`Change overall access for ${assistant.fullName}`} disabled={!canEdit(assistant.id)} onClick={event => edit(assistant.id, event.currentTarget, assistant.name)}>Change</button>
        </th>)}</tr></thead>
        <tbody>{categories.map(name => {
          const rows = memories.filter(item => (item.category || 'Other') === name), target = categoryTarget(name, rows.map(item => item.slug), data.preferenceCatalog);
          return <tr key={name}><th scope="row"><span className="demo-category-name">{name}</span><small>{rows.length} {rows.length === 1 ? 'memory' : 'memories'}</small></th>
            {assistants.map(assistant => {
              const summary = summarizeCategory(rows.map(item => assistant.fields[item.slug]));
              return <td key={assistant.id}><button type="button" className="demo-access-cell" data-level={summary.level} data-partial={summary.partial || undefined} disabled={!canEdit(assistant.id)}
                aria-label={`${assistant.fullName}, ${name}: ${summary.label}. ${summary.detail}. Change access`}
                onClick={event => edit(assistant.id, event.currentTarget, assistant.name, target ? { name, target } : undefined)}>
                <strong>{summary.label}</strong><small>{summary.detail}</small></button></td>;
            })}</tr>;
        })}</tbody>
      </table></div>}
  </section>;
}
