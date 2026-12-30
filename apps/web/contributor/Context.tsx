'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type Ref } from 'react';
import { ContextFilters, ContextList } from '../components/local/ContextList';
import { DemoIcon } from '../components/local/DemoShell';
import { useDemoDraft } from '../components/local/DemoDrafts';
import type {
  Category,
  Memory,
  NewReview,
  Review,
  WithdrawalReview,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { ManagementError, useManagement } from './management';
import { categoryName } from './categories';

type PendingReview =
  | (NewReview & { kind: 'create' })
  | (Review & { kind: 'edit' })
  | (WithdrawalReview & { kind: 'withdraw' });
type Saved = boolean | 'withdrawn';

function Inspector({
  item,
  editing,
  startEditing,
  editButton,
  reload,
}: {
  item?: Memory;
  editing: boolean;
  startEditing: () => void;
  editButton: Ref<HTMLButtonElement>;
  reload: (saved: Saved) => void;
}) {
  const call = useManagement();
  // The list snapshot stays fixed until the draft closes. Only an explicit
  // comparison can change the version used for the next review.
  const [base, setBase] = useState(item);
  const [text, setText] = useState(item?.value ?? '');
  const [category, setCategory] = useState<Category>('general_preferences');
  const [checked, setChecked] = useState<Memory>();
  const [matches, setMatches] = useState<number>();
  const [withdrawing, setWithdrawing] = useState(false);
  const step = useRef<HTMLHeadingElement>(null);
  const [review, setReview] = useState<PendingReview>();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  useDemoDraft(editing, pending);
  useEffect(() => {
    if (!pending) step.current?.focus();
  }, [review, notice, checked, pending, matches]);

  async function prepare(withdraw = false) {
    if (pending) return;
    setPending(true);
    setWithdrawing(withdraw);
    try {
      if (!base) {
        setReview({ kind: 'create', ...(await call('reviewCreate', { category, value: text })) });
      } else if (withdraw) {
        startEditing();
        setReview({
          kind: 'withdraw',
          ...(await call('reviewWithdraw', {
            id: base.id,
            expectedVersion: base.version,
          })),
        });
      } else {
        setReview({
          kind: 'edit',
          ...(await call('review', {
            id: base.id,
            expectedVersion: base.version,
            value: text,
            purpose: base.purpose.code,
          })),
        });
      }
    } catch {
      setNotice(
        base
          ? 'Could not review this version. Check the saved version before continuing.'
          : 'Could not review this memory. Check saved memories before continuing.',
      );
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
      if (review.kind === 'withdraw') reload(false);
    } catch {
      setNotice('Unable to confirm cancellation. Check the saved version before continuing.');
    } finally {
      setPending(false);
    }
  }
  async function compare() {
    setPending(true);
    try {
      if (item) {
        setChecked(await call('entry', { id: item.id }));
      } else {
        const { entries } = await call('entries', {});
        setMatches(entries.filter((m) => m.value === text && m.categories.includes(category)).length);
      }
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
      reload(review.kind === 'withdraw' ? 'withdrawn' : true);
    } catch (e) {
      setNotice(
        e instanceof ManagementError && e.status === 409
          ? 'This review is no longer current. Check the saved version and review again.'
          : 'Save outcome unknown. Check saved memories and Activity before making another change.',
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
        {matches !== undefined ? (
          <>
            <h2 ref={step} tabIndex={-1}>
              Compare your draft
            </h2>
            <p className="hint">
              {matches
                ? 'Saved wording matches your draft in this category. Check Activity before creating another copy.'
                : 'No memory in this category currently matches your wording. Check Activity if you’re unsure.'}
            </p>
          </>
        ) : checked ? (
          <>
            <h2 ref={step} tabIndex={-1}>
              Compare your draft
            </h2>
            <div className="revision">
              <h3>Saved version {checked.version}</h3>
              <p>{checked.value}</p>
            </div>
            <p className="demo-edit-notice">
              {withdrawing
                ? checked.withdrawn
                  ? 'This memory is withdrawn. Check Activity for the history.'
                  : 'This memory is still available. Close this comparison and review it again to withdraw it.'
                : checked.value === text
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
          <h3>{withdrawing ? 'Version selected for withdrawal' : 'Your draft'}</h3>
          <p>{text}</p>
        </div>
        <div className="demo-editor-actions">
          {!checked && matches === undefined ? (
            <button className="demo-button" onClick={compare}>
              {item ? 'Check saved version' : 'Check saved memories'}
            </button>
          ) : (
            !withdrawing &&
            (checked?.editable || matches === 0) && (
              <button
                className="demo-button"
                onClick={() => {
                  if (checked) setBase(checked);
                  setChecked(undefined);
                  setMatches(undefined);
                  setNotice('');
                }}
              >
                Continue editing
              </button>
            )
          )}
          <button className="demo-button" onClick={() => reload(false)}>
            {withdrawing ? 'Close comparison' : 'Discard draft'}
          </button>
        </div>
      </>
    );
  if (review)
    return (
      <>
        <h2 ref={step} tabIndex={-1}>
          {review.kind === 'withdraw'
            ? 'Review withdrawal'
            : review.kind === 'create'
              ? 'Review memory'
              : 'Review change'}
        </h2>
        {review.kind !== 'create' && (
          <div className="revision">
            <h3>
              {categoryName(review.before.categories[0])} · Version {review.before.version}
            </h3>
            <p>{review.before.value}</p>
          </div>
        )}
        {review.kind !== 'withdraw' && (
          <div className="revision proposed">
            <h3>
              {review.kind === 'create'
                ? categoryName(review.request.classification.categories[0]) + ' · Version 1'
                : 'Proposed version ' + (review.before.version + 1)}
            </h3>
            <p>{review.request.content.value}</p>
          </div>
        )}
        <p className="demo-edit-notice">
          {review.kind === 'withdraw'
            ? 'Withdrawal prevents future reads by assistants. The memory and its version history stay on this device. Already released copies cannot be recalled.'
            : 'Approve and save applies this change once.'}{' '}
          Purpose · {review.purpose.description}. This review expires at{' '}
          {new Date(review.expiresAt).toLocaleString()}.
        </p>
        {review.kind === 'edit' && (
          <p className="demo-edit-notice">
            This replaces the assertion.{' '}
            {review.evidenceCount > 0 &&
              `It removes ${review.evidenceCount} evidence ${review.evidenceCount === 1 ? 'item' : 'items'}. `}
            Prior confirmations, basis and validity deadline do not carry over. Categories and purpose
            restrictions stay in place.
          </p>
        )}
        <p className="demo-edit-notice">
          {review.kind === 'create'
            ? 'Only this purpose is permitted. Assistants need your separate approval.'
            : 'This ends every access approval that includes this memory. Even restoring the original wording requires fresh approval.'}
        </p>
        <details className="review-details">
          <summary>Exact change and restrictions</summary>
          <dl>
            {review.kind !== 'create' && (
              <>
                <dt>Memory</dt>
                <dd>{review.before.id}</dd>
              </>
            )}
            <dt>Subject</dt>
            <dd>{review.subject}</dd>
            <dt>Categories</dt>
            <dd>
              {(review.kind === 'create'
                ? review.request.classification.categories
                : review.before.categories
              ).join(', ')}
            </dd>
            <dt>Principal purposes</dt>
            <dd>
              {review.kind === 'create'
                ? review.request.narrowPurposes.join(', ')
                : review.before.restrictions === null
                  ? 'Unrestricted'
                  : review.before.restrictions.join(', ') || 'None'}
            </dd>
          </dl>
          <pre>{JSON.stringify(review.request, null, 2)}</pre>
        </details>
        <div className="demo-editor-actions">
          <button
            className={
              review.kind === 'withdraw' ? 'demo-button demo-danger' : 'demo-button demo-primary'
            }
            onClick={approve}
          >
            {review.kind === 'withdraw' ? 'Confirm withdrawal' : 'Approve and save'}
          </button>
          <button className="demo-button" onClick={back}>
            {review.kind === 'withdraw' ? 'Keep memory' : 'Back to editing'}
          </button>
        </div>
      </>
    );
  return (
    <>
      <div className="demo-detail-heading">
        <span>{base ? categoryName(base.categories[0]) : 'New memory'}</span>
        {base && <span>Version {base.version}</span>}
      </div>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void prepare();
          }}
        >
          {!item && (
            <div className="flow-field">
              <label htmlFor="memory-category">Category</label>
              <select
                id="memory-category"
                value={category}
                onChange={(event) => setCategory(event.target.value as Category)}
              >
                <option value="general_preferences">General preferences</option>
                <option value="work_context">Work context</option>
              </select>
            </div>
          )}
          <label>
            {item ? 'New wording' : 'Memory text'}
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
            <button className="demo-button demo-primary" disabled={!text.trim() || text === base?.value}>
              {item ? 'Review change' : 'Review memory'}
            </button>
            <button type="button" className="demo-button" onClick={() => reload(false)}>
              Discard draft
            </button>
          </div>
        </form>
      ) : item ? (
        <>
          <p className="demo-detail-value">{item.value}</p>
          {item.withdrawn ? (
            <p className="hint">
              <strong>Withdrawn</strong> · Kept in your history. Assistants can no longer read it.
            </p>
          ) : (
            item.editable && (
              <div className="demo-editor-actions">
                <button className="demo-button" ref={editButton} onClick={startEditing}>
                  Edit memory
                </button>
                <button className="demo-button demo-danger" onClick={() => prepare(true)}>
                  Withdraw memory
                </button>
              </div>
            )
          )}
          <dl className="demo-detail-meta">
            <div>
              <dt>Purpose</dt>
              <dd>{item.purpose.description}</dd>
            </div>
          </dl>
        </>
      ) : null}
    </>
  );
}

export default function Context() {
  const call = useManagement();
  const [entries, setEntries] = useState<Memory[]>();
  const [selectedId, select] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [draft, setDraft] = useState<Memory | 'new'>();
  const editing = Boolean(draft);
  const [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState<Saved>(false);
  const status = useRef<HTMLDivElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<'edit' | 'add' | null>(null);
  const beforeCreation = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (saved) status.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (entries && returnFocus.current) {
      const button = returnFocus.current === 'edit' && editButton.current ? editButton : addButton;
      returnFocus.current = null;
      button.current?.focus();
    }
  }, [entries]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A Fast Refresh or concurrent save must never rebase an open draft.
    if (draft) return;
    let current = true;
    call('entries', {})
      .then((result) => {
        if (!current) return;
        // Creation returns only a receipt. Select a new row after the
        // independent read only when a single ID appeared.
        const previous = beforeCreation.current;
        if (previous) {
          const added = result.entries.filter((entry) => !previous.has(entry.id));
          if (added.length === 1) select(added[0].id);
          beforeCreation.current = null;
        }
        setEntries(result.entries);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [call, refresh, draft]);
  function reload(committed: Saved) {
    if (!committed && editing) returnFocus.current = draft === 'new' ? 'add' : 'edit';
    if (committed && draft === 'new')
      beforeCreation.current = new Set(entries?.map((entry) => entry.id));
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
  const selected =
    draft === 'new'
      ? undefined
      : (draft ?? filtered.find((row) => row.id === selectedId) ?? filtered[0]);
  return (
    <main className="demo-page demo-context-page">
      <header className="demo-page-header">
        <div>
          <h1>Your context</h1>
          <p>Create, correct and withdraw memories in this fictional profile.</p>
        </div>
        <button
          className="demo-button demo-primary"
          ref={addButton}
          disabled={editing || !entries || failed}
          onClick={() => {
            setSaved(false);
            setDraft('new');
          }}
        >
          <DemoIcon name="plus" /> Add memory
        </button>
      </header>
      <div role="status" aria-live="polite" aria-atomic="true" ref={status} tabIndex={-1}>
        {saved ? (
          <p className="saved">
            {saved === 'withdrawn' ? 'Memory withdrawn.' : 'Memory saved.'}{' '}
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
              ordered={filtered.map((row) =>
                row.withdrawn ? { ...row, value: 'Withdrawn · ' + row.value } : row,
              )}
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
                      : 'Use Add memory to save your first fictional detail.'}
                  </p>
                </div>
              }
            />
            <aside className="demo-inspector" aria-label="Memory details">
              {selected || draft === 'new' ? (
                <Inspector
                  key={
                    selected ? selected.id + ':' + selected.version + ':' + selected.withdrawn : 'new'
                  }
                  item={selected}
                  editing={editing}
                  editButton={editButton}
                  startEditing={() => {
                    if (!selected) return;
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
