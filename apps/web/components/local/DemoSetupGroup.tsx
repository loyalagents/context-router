'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

/** Collapses consecutive demo-seed rows. Every row stays available, in recorded order. */
export function renderWithSetupGroups<T>(rows: T[], isSetup: (row: T) => boolean, keyOf: (row: T) => string, render: (row: T) => ReactNode): ReactNode[] {
  const output: ReactNode[] = [];
  for (let at = 0; at < rows.length;) {
    if (!isSetup(rows[at])) { output.push(render(rows[at++])); continue; }
    const start = at;
    while (at < rows.length && isSetup(rows[at])) at++;
    const group = rows.slice(start, at);
    output.push(<details key={`setup:${keyOf(group[0])}`} className="demo-setup-group">
      <summary>Demo setup: {group.length} {group.length === 1 ? 'event' : 'events'} from loading the sample</summary>
      <div className="divide-y divide-gray-200">{group.map(render)}</div>
    </details>);
  }
  return output;
}

function valueText(state: unknown): string | null {
  if (!state || typeof state !== 'object' || Array.isArray(state) || !('value' in state)) return null;
  const { value } = state as { value: unknown };
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? null;
}
/** Callers render this only when the event's values may be shown. */
export function DemoBeforeAfter({ before, after, eventType }: { before: unknown; after: unknown; eventType: string }) {
  const from = valueText(before), to = valueText(after);
  if (from === null && to === null) return null;
  // A suggestion is not a saved value; label it so it cannot read as one.
  const proposal = eventType === 'PREFERENCE_SUGGESTION_REJECTED' ? 'Rejected suggestion, not saved' : eventType === 'PREFERENCE_SUGGESTED_UPSERTED' ? 'Suggested, not saved' : null;
  if (proposal) return <div className="demo-change"><div><small>{proposal}</small>{to ?? from}</div></div>;
  return <div className="demo-change"><div><small>Before</small>{from ?? 'Nothing saved'}</div><div><small>After</small>{to ?? 'Removed'}</div></div>;
}

/** Says what an Activity list shows and how to create an entry. */
export function ActivityGuide({ what, how, href, action }: { what: string; how: string; href: string; action: string }) {
  return <div className="demo-activity-guide"><p><strong>{what}</strong><span>To add one: {how}</span></p><Link prefetch={false} href={href} className="demo-link">{action}</Link></div>;
}
