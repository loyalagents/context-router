'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type Ref } from 'react';
import { ContextFilters, ContextList } from '../components/local/ContextList';
import { DemoIcon } from '../components/local/DemoShell';
import { useDemoDraft } from '../components/local/DemoDrafts';
import type { Memory, Review } from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { ManagementError, useManagement } from './management';
import { categoryName } from './categories';

function Inspector({
  item,
  editing,
  startEditing,
  editButton,
  reload,
}: {
  item: Memory;
  editing: boolean;
  startEditing: () => void;
  editButton: Ref<HTMLButtonElement>;
  reload: (saved: boolean) => void;
}) {
  const call = useManagement();
  // The list snapshot stays fixed until the draft closes. Only an explicit
  // comparison can change the version used for the next review.
  const [base, setBase] = useState(item);
  const [text, setText] = useState(item.value);
  const [checked, setChecked] = useState<Memory>();
  const step = useRef<HTMLHeadingElement>(null);
  const [review, setReview] = useState<Review>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  useDemoDraft(editing, pending);
  useEffect(() => {
    if (!pending) step.current?.focus();
  }, [review, notice, checked, pending]);

  async function prepare() {
    setPending(true);
    try {
      setReview(
        await call('review', {
          id: item.id,
          expectedVersion: base.version,
          value: text,
          purpose: base.purpose.code,
        }),
      );
    } catch {
      setNotice('Could not review this version. Check the saved version to continue editing.');
    } finally {
      setPending(false);
    }
  }
  async function back() {
    if (!review || pending) return;
    setPending(true);
    setReview(undefined);
    try {
      await call('cancel', { handle: review.handle });
    } catch {
      setNotice('Unable to confirm cancellation. Check the saved version before continuing.');
    } finally {
      setPending(false);
    }
  }
  async function compare() {
    setPending(true);
    try {
      setChecked(await call('entry', { id: item.id }));
    } catch {
      setNotice('Could not check the saved version. Your draft is still here. Try again.');
    } finally {
      setPending(false);
    }
  }
  async function approve() {
    if (!review || pending) return;
    setPending(true);
    setReview(undefined);
    try {
      await call('approve', { handle: review.handle });
      reload(true);
    } catch (e) {
      setNotice(
        e instanceof ManagementError && e.status === 409
          ? 'This review is no longer current. Check the saved version and review again.'
          : 'Save outcome unknown. Check the saved version and Activity before making another change.',
      );
    } finally {
      // Keep an uncertain result visible until the person explicitly checks
      // the saved version. A fresh list can already include this revision.
      setPending(false);
    }
  }

  if (pending) return <p role="status">Working…</p>;
  if (notice)
    return (
      <>
        {checked ? (
          <>
            <h2 ref={step} tabIndex={-1}>
              Compare your draft
            </h2>
            <div className="revision">
              <h3>Saved version {checked.version}</h3>
              <p>{checked.value}</p>
            </div>
            <p className="demo-edit-notice">
              {checked.value === text
                ? 'The saved wording matches your draft. Check Activity for the history.'
                : !checked.editable
                  ? 'This memory can no longer be edited.'
                  : 'Choose Continue editing to use this saved version. Review your changes again before saving.'}
            </p>
          </>
        ) : (
          <h2 ref={step} tabIndex={-1} role="alert">
            {notice}
          </h2>
        )}
        <div className="revision proposed">
          <h3>Your draft</h3>
          <p>{text}</p>
        </div>
        <div className="demo-editor-actions">
          {!checked ? (
            <button className="demo-button" onClick={compare}>
              Check saved version
            </button>
          ) : (
            checked.editable && (
              <button
                className="demo-button"
                onClick={() => {
                  setBase(checked);
                  setChecked(undefined);
                  setNotice('');
                }}
              >
                Continue editing
              </button>
            )
          )}
          <button className="demo-button" onClick={() => reload(false)}>
            Discard draft
          </button>
        </div>
      </>
    );
  if (review)
    return (
      <>
        <h2 ref={step} tabIndex={-1}>
          Review change
        </h2>
        <div className="revision">
          <h3>Version {review.before.version}</h3>
          <p>{review.before.value}</p>
        </div>
        <div className="revision proposed">
          <h3>Proposed version {review.before.version + 1}</h3>
          <p>{review.request.content.value}</p>
        </div>
        <p className="demo-edit-notice">
          Approve and save applies this change once. You’re making a fictional statement for “
          {review.purpose.description}”. This review expires at{' '}
          {new Date(review.expiresAt).toLocaleString()}.
        </p>
        <p className="demo-edit-notice">
          This replaces the assertion.{' '}
          {review.evidenceCount > 0 &&
            `It removes ${review.evidenceCount} evidence ${review.evidenceCount === 1 ? 'item' : 'items'}. `}
          Prior confirmations, basis and validity deadline do not carry over. Categories and purpose
          restrictions stay in place.
        </p>
        <details className="review-details">
          <summary>Exact change and restrictions</summary>
          <dl>
            <dt>Memory</dt>
            <dd>{item.id}</dd>
            <dt>Subject</dt>
            <dd>{review.subject}</dd>
            <dt>Categories</dt>
            <dd>{review.before.categories.join(', ')}</dd>
            <dt>Principal purposes</dt>
            <dd>
              {review.before.restrictions === null
                ? 'Unrestricted'
                : review.before.restrictions.join(', ') || 'None'}
            </dd>
          </dl>
          <pre>{JSON.stringify(review.request, null, 2)}</pre>
        </details>
        <div className="demo-editor-actions">
          <button className="demo-button demo-primary" onClick={approve}>
            Approve and save
          </button>
          <button className="demo-button" onClick={back}>
            Back to editing
          </button>
        </div>
      </>
    );
  return (
    <>
      <div className="demo-detail-heading">
        <span>{categoryName(base.categories[0])}</span>
        <span>Version {base.version}</span>
      </div>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void prepare();
          }}
        >
          <label>
            New wording
            <textarea
              autoFocus
              required
              maxLength={4000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p className="demo-edit-notice">
            Use fictional details only. You’ll review the change before saving.
          </p>
          <div className="demo-editor-actions">
            <button className="demo-button demo-primary" disabled={!text.trim() || text === base.value}>
              Review change
            </button>
            <button type="button" className="demo-button" onClick={() => reload(false)}>
              Discard draft
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="demo-detail-value">{item.value}</p>
          {item.editable && (
            <button className="demo-button" ref={editButton} onClick={startEditing}>
              Edit memory
            </button>
          )}
          <dl className="demo-detail-meta">
            <div>
              <dt>Purpose</dt>
              <dd>{item.purpose.description}</dd>
            </div>
          </dl>
        </>
      )}
    </>
  );
}

export default function Context() {
  const call = useManagement();
  const [entries, setEntries] = useState<Memory[]>();
  const [selectedId, select] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [draft, setDraft] = useState<Memory>();
  const editing = Boolean(draft);
  const [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef(false);
  useEffect(() => {
    if (saved) status.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (entries && focusEdit.current) {
      focusEdit.current = false;
      editButton.current?.focus();
    }
  }, [entries]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A Fast Refresh or concurrent save must never rebase an open draft.
    if (draft) return;
    let current = true;
    call('entries', {})
      .then((result) => {
        if (current) setEntries(result.entries);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [call, refresh, draft]);
  function reload(committed: boolean) {
    focusEdit.current = !committed && editing;
    setSaved(committed);
    setEntries(undefined);
    setFailed(false);
    setDraft(undefined);
    setSearch('');
    setCategory('');
    setRefresh((n) => n + 1);
  }
  const rows = (entries ?? [])
    .map((entry) => ({ ...entry, category: categoryName(entry.categories[0]) }))
    .sort((a, b) => a.category.localeCompare(b.category));
  const categories = [...new Set(rows.map((r) => r.category))];
  const filtered = rows.filter(
    (row) =>
      (!category || category === row.category) &&
      (row.category + ' ' + row.value).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selected = draft ?? filtered.find((row) => row.id === selectedId) ?? filtered[0];
  return (
    <main className="demo-page demo-context-page">
      <header className="demo-page-header">
        <div>
          <h1>Your context</h1>
          <p>Review and edit the memories in this fictional profile.</p>
        </div>
      </header>
      <div role="status" aria-live="polite" aria-atomic="true" ref={status} tabIndex={-1}>
        {saved ? (
          <p className="saved">
            Memory saved.{' '}
            <Link href="/dashboard/history" prefetch={false}>
              View activity
            </Link>
          </p>
        ) : !entries && !failed ? (
          'Loading memories…'
        ) : null}
      </div>
      {failed ? (
        <p role="alert">
          Could not load memories.{' '}
          <button className="demo-button" onClick={() => reload(saved)}>
            Refresh
          </button>
        </p>
      ) : !entries ? null : (
        <>
          <div className="demo-toolbar">
            <ContextFilters
              search={search}
              category={category}
              categories={categories}
              interacting={editing}
              setSearch={(v) => {
                setSearch(v);
                select('');
              }}
              setCategory={(v) => {
                setCategory(v);
                select('');
              }}
            />
          </div>
          <div className="demo-library">
            <ContextList
              categories={categories}
              filtering={Boolean(search.trim() || category)}
              ordered={filtered}
              selected={selected}
              interacting={editing}
              choose={(id) => {
                if (!editing) select(id);
              }}
              empty={
                <div className="demo-empty">
                  <h2>{rows.length ? 'No matching memories' : 'No memories yet'}</h2>
                  <p>
                    {rows.length
                      ? 'Try another search or category.'
                      : 'This editor works with existing memories. Start Marina or Rowan to try a sample.'}
                  </p>
                </div>
              }
            />
            <aside className="demo-inspector" aria-label="Memory details">
              {selected ? (
                <Inspector
                  key={selected.id + ':' + selected.version}
                  item={selected}
                  editing={editing}
                  editButton={editButton}
                  startEditing={() => {
                    select(selected.id);
                    setSaved(false);
                    setDraft(selected);
                  }}
                  reload={reload}
                />
              ) : (
                <p className="hint">Select a memory to see its details.</p>
              )}
            </aside>
          </div>
          <div className="demo-context-footer">
            <span>Stored locally · Synthetic data only</span>
            <Link href="/dashboard/history" prefetch={false}>
              View activity <DemoIcon name="arrow" />
            </Link>
          </div>
        </>
      )}
    </main>
  );
}
