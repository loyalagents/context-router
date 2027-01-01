'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Preference, PreferenceDefinition } from '@/app/dashboard/preferences/types';
import PreferenceItem from '@/app/dashboard/preferences/components/PreferenceItem';
import { DemoIcon } from './DemoShell';
import Link from 'next/link';
import OriginChip, { OriginStory } from './OriginChip';
import { useAssistantAccess, type AssistantAccess } from './useAssistantAccess';
import { useSmartSearch } from './useSmartSearch';
import { ContextFilters, ContextList, contextText } from './ContextList';
export { contextText } from './ContextList';

/** One-click tasks that show what local AI search is for. */
const EXAMPLE_TASKS = ['plan my morning routine', 'order takeout', 'plan a family trip'];

const levelFor = (assistant: AssistantAccess, slug: string) => assistant.fields[slug]?.level ?? 'Unknown';
/** The model may cite its private row numbers, which mean nothing outside its prompt. */
const readable = (text: string) => /\breferences?\b/i.test(text) ? '' : text.trim();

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
  const { assistants, error: accessError } = useAssistantAccess(preferences.map(item => item.slug));
  const smart = useSmartSearch();
  const [task, setTask] = useState('');
  const [seconds, setSeconds] = useState(0);
  const searching = smart.operation.pending;
  useEffect(() => {
    if (!searching) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [searching]);
  const matched = smart.result && smart.result.matchedActivePreferences.flatMap(match => preferences.find(item => item.id === match.id) ?? []);
  const showEverything = () => { smart.reset(); setSearch(''); setTask(''); setSelectedId(null); };
  const askAi = (text = search) => { setTask(text.trim()); setCategory(''); setSelectedId(null); void smart.search(text); };
  const sensitive = new Set(definitions.filter(item => item.isSensitive).map(item => item.id));
  const categories = [...new Set(preferences.map(item => item.category || 'Other'))].sort();
  // A task sentence sent to local AI is not a literal filter while it runs or after it fails.
  const normalized = searching || smart.error ? '' : search.trim().toLowerCase();
  const filtered = preferences.filter(item => (!category || (item.category || 'Other') === category) && (!normalized || [contextText(item.value), item.category, item.description, item.slug].some(value => value?.toLowerCase().includes(normalized))));
  const groups = matched
    ? [{ name: 'Matches, most relevant first', members: matched }]
    : categories.map(name => ({ name, members: filtered.filter(item => (item.category || 'Other') === name) }));
  const ordered = groups.flatMap(group => group.members);
  // Identity is always the complete preference ID. A filter never retargets a draft.
  const selected = (interacting ? preferences : ordered).find(item => item.id === selectedId) ?? ordered[0];
  const resolvedId = selected?.id ?? null;
  useEffect(() => { if (!interacting && selectedId !== resolvedId) setSelectedId(resolvedId); }, [interacting, selectedId, resolvedId]);
  const choose = (id: string) => { if (!interacting) setSelectedId(id); };
  return <main className={`demo-page demo-context-page${toolsOpen ? ' demo-tools-open' : ''}`}>
    <header className="demo-page-header"><div><h1>Your context</h1><p>Memories your connected assistants can read, within the access you allow.</p></div><Link prefetch={false} className="demo-button demo-primary" href="/dashboard/permissions"><DemoIcon name="connections"/>Connect to AI</Link></header>
    <div className="demo-toolbar">
      <ContextFilters search={search} category={category} categories={categories} interacting={interacting}
        placeholder='Search, or describe a task such as "order takeout"' maxLength={4000}
        setSearch={value => {smart.reset();setSearch(value);setSelectedId(null);}} setCategory={value => {smart.reset();setCategory(value);setSelectedId(null);}}
        action={<button type="button" className="demo-button demo-primary" disabled={interacting || searching || !search.trim() || !smart.operation.available} title={smart.operation.available ? 'Runs on this Mac' : 'Local AI is not ready'} onClick={() => askAi()}>Ask local AI</button>}/>
      <button className="demo-button" aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}><DemoIcon name="plus"/>Add or import</button>
    </div>
    <div className="demo-examples" role="group" aria-label="Example tasks"><span>Try:</span>{EXAMPLE_TASKS.map(text => <button type="button" key={text} disabled={interacting || searching || !smart.operation.available} onClick={() => { setSearch(text); askAi(text); }}>{text}</button>)}</div>
    {searching ? <div role="status" className="demo-ai-status"><span><strong>Local AI is reading your context…</strong> {seconds}s. It runs on this Mac and can take 20 seconds or more.</span><button type="button" className="demo-link" onClick={smart.cancel}>Cancel</button></div>
      : smart.error ? <div role="alert" className="demo-ai-status demo-ai-error"><span><strong>Local AI did not finish.</strong> {smart.error} Your memories are unchanged.</span><span>{task && smart.operation.available && <button type="button" className="demo-link" disabled={interacting} onClick={() => askAi(task)}>Try again</button>} <button type="button" className="demo-link" disabled={interacting} onClick={showEverything}>Show everything</button></span></div>
      : matched ? <div role="status" className="demo-ai-status"><span><strong>{matched.length ? `${matched.length} ${matched.length === 1 ? 'memory matches' : 'memories match'} “${task}”` : `Local AI found no memories for “${task}”`}</strong>{readable(smart.result!.queryInterpretation) && ` ${readable(smart.result!.queryInterpretation)}`}</span><button type="button" className="demo-link" disabled={interacting} onClick={showEverything}>Show everything</button></div>
      : null}
    {status}
    <section ref={toolsPanel} tabIndex={-1} className="demo-context-tools" aria-label="Context tools" hidden={!toolsOpen}>{tools}</section>
    <div className="demo-library">
      <ContextList categories={categories} filtering={Boolean(matched || normalized || category)} groups={groups} ordered={ordered} selected={selected}
        interacting={interacting} choose={choose} empty={<div className="demo-empty"><h2>{preferences.length ? 'No matching context' : 'Your context starts here'}</h2><p>{matched ? 'Describe the task another way, or show everything.' : preferences.length ? 'Try a different search or category.' : 'Add a memory or import a document to get started.'}</p></div>}
        renderItem={item => <><span className="demo-row-origin"><OriginChip preference={item}/>{matched && <span className="demo-category-name">{item.category || 'Other'}</span>}{sensitive.has(item.definitionId) && <span className="demo-row-sensitive">Sensitive</span>}</span><span className="demo-context-value">{contextText(item.value)}</span>{!!assistants?.length && <span className="demo-row-access">{assistants.map(assistant => <span key={assistant.id} data-level={levelFor(assistant, item.slug)}>{`${assistant.name}: ${levelFor(assistant, item.slug)}`}</span>)}</span>}</>}/>
      <aside className="demo-inspector" aria-label="Context details">{selected ? <PreferenceItem key={selected.id} preference={selected} detailSections={<>
        <OriginStory preference={selected}/>
        <section className="demo-detail-section" aria-label="Who can see it"><h3>Who can see it</h3>
          {accessError ? <p role="status">Current access could not be loaded.</p> : !assistants ? <p role="status">Checking access…</p> : !assistants.length ? <p>No assistants are connected.</p> :
            <ul>{assistants.map(assistant => <li key={assistant.id}><span title={assistant.fullName}>{`${assistant.name}:`}</span><span className="demo-level" data-level={levelFor(assistant, selected.slug)}>{levelFor(assistant, selected.slug)}</span></li>)}</ul>}
          <Link prefetch={false} className="demo-link" href="/dashboard/permissions">Change access</Link>
        </section></>} accessToken={accessToken} onUpdate={onUpdate} onDelete={id => {setInteracting(false);onInteractionChange(false);setSelectedId(null);onDelete(id);}} demoDetail definition={definitions.find(definition => definition.id === selected.definitionId)} onInteractionChange={active => {if(active) setSelectedId(selected.id);setInteracting(active);onInteractionChange(active);}}/> : <div className="demo-empty">Select a memory to see its details.</div>}</aside>
    </div>
    <div className="demo-context-footer"><span>Stored on this Mac</span><Link prefetch={false} href="/dashboard/history">View activity <DemoIcon name="arrow"/></Link></div>
  </main>;
}
