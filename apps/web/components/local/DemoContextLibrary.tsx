'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Preference, PreferenceDefinition } from '@/app/dashboard/preferences/types';
import PreferenceItem from '@/app/dashboard/preferences/components/PreferenceItem';
import { DemoIcon } from './DemoShell';
import Link from 'next/link';

import { ContextFilters, ContextList, contextText } from './ContextList';
export { contextText } from './ContextList';

export default function DemoContextLibrary({ preferences, definitions, accessToken, onUpdate, onDelete, onInteractionChange, tools, status }: {
  preferences: Preference[]; definitions: PreferenceDefinition[]; accessToken: string;
  onUpdate: (preference: Preference) => void; onDelete: (id: string) => void;
  onInteractionChange: (active: boolean) => void;
  tools: ReactNode; status: ReactNode;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [interacting, setInteracting] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsPanel = useRef<HTMLElement>(null);
  useEffect(() => { if (toolsOpen) { toolsPanel.current?.focus(); toolsPanel.current?.scrollIntoView({block:'nearest'}); } }, [toolsOpen]);
  const categories = [...new Set(preferences.map(item => item.category || 'Other'))].sort();
  const normalized = search.trim().toLowerCase();
  const filtered = preferences.filter(item => (!category || (item.category || 'Other') === category) && (!normalized || [contextText(item.value), item.category, item.description, item.slug].some(value => value?.toLowerCase().includes(normalized))));
  const ordered = categories.flatMap(name => filtered.filter(item => (item.category || 'Other') === name));
  // Identity is always the complete preference ID. A filter never retargets a draft.
  const selected = (interacting ? preferences : ordered).find(item => item.id === selectedId) ?? ordered[0];
  const resolvedId = selected?.id ?? null;
  useEffect(() => { if (!interacting && selectedId !== resolvedId) setSelectedId(resolvedId); }, [interacting, selectedId, resolvedId]);
  const choose = (id: string) => { if (!interacting) setSelectedId(id); };
  return <main className={`demo-page demo-context-page${toolsOpen ? ' demo-tools-open' : ''}`}>
    <header className="demo-page-header"><div><h1>Your context</h1><p>Memories your connected assistants can read, within the access you allow.</p></div><Link prefetch={false} className="demo-button demo-primary" href="/dashboard/permissions"><DemoIcon name="connections"/>Connect to AI</Link></header>
    <div className="demo-toolbar">
      <ContextFilters search={search} category={category} categories={categories} interacting={interacting}
        setSearch={value => {setSearch(value);setSelectedId(null);}} setCategory={value => {setCategory(value);setSelectedId(null);}}/>
      <button className="demo-button" aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}><DemoIcon name="plus"/>Add or import</button>
    </div>
    {status}
    <section ref={toolsPanel} tabIndex={-1} className="demo-context-tools" aria-label="Context tools" hidden={!toolsOpen}>{tools}</section>
    <div className="demo-library">
      <ContextList categories={categories} filtering={Boolean(normalized || category)} ordered={ordered} selected={selected}
        interacting={interacting} choose={choose} empty={<div className="demo-empty"><h2>{preferences.length ? 'No matching context' : 'Your context starts here'}</h2><p>{preferences.length ? 'Try a different search or category.' : 'Add a memory or import a document to get started.'}</p></div>}/>
      <aside className="demo-inspector" aria-label="Context details">{selected ? <PreferenceItem key={selected.id} preference={selected} accessToken={accessToken} onUpdate={onUpdate} onDelete={id => {setInteracting(false);onInteractionChange(false);setSelectedId(null);onDelete(id);}} demoDetail definition={definitions.find(definition => definition.id === selected.definitionId)} onInteractionChange={active => {if(active) setSelectedId(selected.id);setInteracting(active);onInteractionChange(active);}}/> : <div className="demo-empty">Select a memory to see its details.</div>}</aside>
    </div>
    <div className="demo-context-footer"><span>Stored on this Mac</span><Link prefetch={false} href="/dashboard/history">View activity <DemoIcon name="arrow"/></Link></div>
  </main>;
}
