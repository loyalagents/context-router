'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  Management,
  ProfileReview,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { useDemoDraft } from '../components/local/DemoDrafts';
import { categoryName } from './categories';
import { ManagementError, useManagement, useProfileSwitch } from './management';

type Snapshot = Management['profiles'][1];
type Target = Management['reviewProfile'][0];

function Sample({ sample }: { sample: NonNullable<ProfileReview['sample']> }) {
  return (
    <div className="flow-terms">
      <h3>First use of this sample</h3>
      <p>{sample.notice}</p>
      {sample.fixtures.map((fixture, index) => {
        const row = fixture as {
          classification?: { categories?: unknown[] };
          versions?: { content?: { value?: unknown } }[];
        };
        const category = row?.classification?.categories?.[0];
        const value = row?.versions?.[0]?.content?.value;
        if (typeof category !== 'string' || typeof value !== 'string') return null;
        return (
          <div key={index} className="revision">
            <h3>{categoryName(category)}</h3>
            <p>{value}</p>
          </div>
        );
      })}
      <details className="review-details">
        <summary>Exact sample</summary>
        <pre>{JSON.stringify(sample.fixtures, null, 2)}</pre>
      </details>
    </div>
  );
}

export default function Profiles() {
  const call = useManagement();
  const switchProfile = useProfileSwitch();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [name, setName] = useState('');
  const [review, setReview] = useState<ProfileReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  useDemoDraft(!!review || !!name, busy);

  useEffect(() => {
    let active = true;
    call('profiles', {}).then(
      (result) => {
        if (active) setSnapshot(result);
      },
      () => {
        if (active) setError('Could not load profiles.');
      },
    );
    return () => {
      active = false;
    };
  }, [call, retry]);

  useEffect(() => {
    if (error) alert.current?.focus();
    else if (review) heading.current?.focus();
  }, [review, error]);

  useEffect(() => {
    if (!review || busy) return;
    const timeout = window.setTimeout(
      () => {
        setReview(undefined);
        setError('This switch review expired. Review the profile again.');
      },
      Date.parse(review.expiresAt) - Date.now(),
    );
    return () => window.clearTimeout(timeout);
  }, [review, busy]);

  async function prepare(target: Target) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setReview(await call('reviewProfile', target));
    } catch (e) {
      setError(
        e instanceof ManagementError && e.status === 422 && 'label' in target
          ? 'Choose a unique name of up to 80 characters with no spaces at either end.'
          : 'Could not review this profile. Check your selection and try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function decide(approve: boolean) {
    if (busy || !review) return;
    setBusy(true);
    try {
      if (approve) await switchProfile(review);
      else await call('cancelProfile', { handle: review.handle });
    } catch {
      setError(
        approve
          ? 'Switch refused. Your current profile is unchanged. Check the destination before reviewing again.'
          : 'Could not confirm cancellation. Review the profile again before switching.',
      );
    } finally {
      setReview(undefined);
      setBusy(false);
    }
  }

  return (
    <main className="demo-page profiles-page">
      <header className="demo-page-header">
        <div>
          <h1>Profiles</h1>
          <p>Each profile has its own memories, connections and Activity in this checkout.</p>
        </div>
      </header>
      {error && (
        <p role="alert" tabIndex={-1} ref={alert}>
          {error}
        </p>
      )}
      {!snapshot ? (
        error ? (
          <button
            className="demo-button"
            onClick={() => {
              setError('');
              setRetry((n) => n + 1);
            }}
          >
            Retry profiles
          </button>
        ) : (
          <p role="status">Loading profiles…</p>
        )
      ) : review ? (
        <section className="flow-card profile-review" aria-busy={busy}>
          <h2 tabIndex={-1} ref={heading}>
            {review.kind === 'blank' ? 'Create ' : 'Switch to '}
            <bdi>{review.label}</bdi>
            {review.kind === 'blank' ? ' and switch?' : '?'}
          </h2>
          {review.kind === 'blank' && (
            <p>This profile will start empty, with no assistants enrolled.</p>
          )}
          <p>
            Leaving <strong dir="auto">{review.current}</strong> ends its pending requests and temporary access.
            Enrollments stay with that profile. Copies already released keep their original limits.
          </p>
          <p>
            Other tabs will lock and lose unsaved drafts. This tab keeps its original unlock deadline.
          </p>
          {review.sample && <Sample sample={review.sample} />}
          <p className="hint">Review expires {new Date(review.expiresAt).toLocaleString()}.</p>
          <div className="demo-editor-actions">
            <button className="demo-button demo-primary" disabled={busy} onClick={() => decide(true)}>
              Confirm switch
            </button>
            <button className="demo-button" disabled={busy} onClick={() => decide(false)}>
              Cancel
            </button>
          </div>
        </section>
      ) : (
        <div className="flow-grid" aria-busy={busy}>
          <section className="flow-card" aria-label="Available profiles">
            <h2>In this checkout</h2>
            <ul className="profile-list">
              {snapshot.profiles.map(({ id, label }) => (
                <li key={id}>
                  <strong dir="auto">{label}</strong>
                  {id === snapshot.current ? (
                    <span className="flow-state active">Current</span>
                  ) : (
                    <button
                      className="demo-button"
                      aria-label={'Switch to ' + label}
                      disabled={busy}
                      onClick={() => prepare({ id })}
                    >
                      Switch
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <form
            className="flow-card"
            onSubmit={(event) => {
              event.preventDefault();
              void prepare({ label: name });
            }}
          >
            <h2>Create a blank profile</h2>
            <p>Start with no memories or assistant access. Use a fictional name.</p>
            <label className="flow-field">
              Profile name
              <input
                autoComplete="off"
                disabled={busy}
                maxLength={80}
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <button className="demo-button demo-primary" disabled={busy || !name.trim()}>
              Review new profile
            </button>
          </form>
        </div>
      )}
    </main>
  );
}
