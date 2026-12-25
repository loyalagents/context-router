'use client';

import type { Preference } from '@/app/dashboard/preferences/types';
import { shortClientName, useClientLabel, useIsSampleImporter } from './ClientNames';

type Origin = { kind: 'you' | 'assistant' | 'document' | 'sample' | 'other'; label: string; story: string };
/** Describes the recorded last change. The app has no "verified" state, so none is implied. */
export function useOrigin(preference: Preference): Origin {
  const by = preference.lastModifiedBy;
  const name = useClientLabel(by?.actorClientKey), isSample = useIsSampleImporter();
  if (by?.origin === 'DOCUMENT_ANALYSIS') return { kind: 'document', label: 'From a document', story: 'Taken from a document you imported.' };
  if (by?.actorClientKey) {
    if (isSample(by.actorClientKey)) return { kind: 'sample', label: 'Sample import', story: 'Loaded with the demo sample. You have not confirmed it.' };
    const who = name ? shortClientName(name) : 'an assistant';
    return { kind: 'assistant', label: `Changed by ${who}`, story: `${who === 'an assistant' ? 'An assistant' : who} made the most recent change.` };
  }
  if (by?.actorType === 'USER') return { kind: 'you', label: preference.sourceType === 'USER' ? 'You entered' : 'You approved', story: preference.sourceType === 'USER' ? 'You saved this in the dashboard.' : 'It was suggested, and you accepted it.' };
  if (preference.sourceType === 'USER') return { kind: 'you', label: 'You entered', story: 'Recorded as entered by you.' };
  const label = { INFERRED: 'Inferred', IMPORTED: 'Imported', SYSTEM: 'System' }[preference.sourceType] ?? 'Unknown origin';
  return { kind: 'other', label, story: 'The app has no record of who made the most recent change.' };
}
export default function OriginChip({ preference }: { preference: Preference }) {
  const origin = useOrigin(preference);
  return <span className="demo-origin" data-origin={origin.kind}>{origin.label}</span>;
}
export function OriginStory({ preference }: { preference: Preference }) {
  const origin = useOrigin(preference);
  return <section className="demo-detail-section"><h3>Where it came from</h3><p><span className="demo-origin" data-origin={origin.kind}>{origin.label}</span></p><p>{origin.story}</p></section>;
}
