'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  AccessDetails,
  AccessReview,
  Category,
  Connection,
  ConnectionAction,
  Management,
  Scope,
  Target,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { useDemoDraft } from '../components/local/DemoDrafts';
import { categoryName } from './categories';
import { ManagementError, useManagement } from './management';

type Snapshot = Management['connections'][1];
type Run = (task?: () => Promise<string | void>) => Promise<void>;
type Review = { target: Target; terms: AccessReview };

function CategoryField({
  label,
  scopes,
  category,
  change,
}: {
  label: string;
  scopes: Scope[];
  category: Category;
  change: (category: Category) => void;
}) {
  return (
    <label className="flow-field">
      {label}
      <select value={category} onChange={(event) => change(event.target.value as Category)}>
        {scopes.map((scope) => (
          <option key={scope.category} value={scope.category}>
            {categoryName(scope.category)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Terms({ access }: { access: AccessDetails }) {
  return (
    <>
      <h3>Read only · {categoryName(access.category)}</h3>
      <p className="hint">{access.description}</p>
      <p>
        <strong>Purpose</strong> · {access.purpose.description}
      </p>
      <p>
        <strong>Access ends</strong> · {new Date(access.expiresAt).toLocaleString()}
      </p>
      {access.entries.map((entry) => (
        <div className="revision" key={entry.id}>
          <h3>Version {entry.version}</h3>
          <p>{entry.value}</p>
        </div>
      ))}
    </>
  );
}

function Confirm({ terms, decide }: { terms: AccessReview; decide: (approve: boolean) => void }) {
  return (
    <div className="flow-terms">
      <h2 tabIndex={-1}>Review access</h2>
      <p>
        {terms.name} · Operated by {terms.operator}
      </p>
      <p>{terms.processing}</p>
      <Terms access={terms} />
      <p>
        Access is temporary and limited to these versions. Changing or withdrawing any of them ends this
        approval.
      </p>
      <p>
        Copies may be used for up to{' '}
        {terms.copySeconds === 3600 ? '1 hour' : terms.copySeconds + ' seconds'} after each read, even
        after access expires. Revocation stops new reads and cannot recall released copies.
      </p>
      <p>
        {terms.directivesClaimed
          ? 'The client claims to follow your directives.'
          : 'The client makes no claim to follow your directives.'}
      </p>
      <p className="hint">Review by {new Date(terms.reviewExpiresAt).toLocaleString()}.</p>
      <div className="demo-editor-actions">
        <button className="demo-button demo-primary" onClick={() => decide(true)}>
          Approve access
        </button>
        <button className="demo-button" onClick={() => decide(false)}>
          Back to selection
        </button>
      </div>
    </div>
  );
}

function ReadCheck({ target, scopes, run }: { target: Connection; scopes: Scope[]; run: Run }) {
  const call = useManagement();
  const [result, setResult] = useState<Management['simulateRead'][1]>();
  const [category, setCategory] = useState<Category>(target.active?.category ?? 'general_preferences');
  const [query, setQuery] = useState('');
  return (
    <form
      className="flow-read"
      onSubmit={(event) => {
        event.preventDefault();
        setResult(undefined);
        void run(async () => {
          const { clientId, stateKey } = target;
          setResult(await call('simulateRead', { clientId, stateKey, category, query }));
        });
      }}
    >
      <h3>Test a read</h3>
      <p className="hint">
        The simulated assistant searches for these words and gets the first match by its reference.
      </p>
      <CategoryField
        label="Read category"
        scopes={scopes}
        category={category}
        change={(value) => {
          setCategory(value);
          setResult(undefined);
        }}
      />
      <label className="flow-field">
        Search words
        <input
          required
          maxLength={1000}
          value={query}
          placeholder="A word from a memory"
          onChange={(event) => {
            setQuery(event.target.value);
            setResult(undefined);
          }}
        />
      </label>
      <button className="demo-button" disabled={!query.trim()}>
        Run query and get
      </button>
      <div role="status" aria-live="polite">
        {result && (
          <div className="flow-result">
            {result.outcome === 'denied' ? (
              'Access denied'
            ) : result.outcome === 'no-match' ? (
              'No matching memories were returned.'
            ) : (
              <>
                <strong>
                  {result.count} {result.count === 1 ? 'match' : 'matches'} · First result · Version{' '}
                  {result.version}
                </strong>
                <p>{result.value}</p>
              </>
            )}
          </div>
        )}
      </div>
    </form>
  );
}

function Assistant({
  client,
  scopes,
  run,
  review,
  setReview,
}: {
  client: Connection;
  scopes: Scope[];
  run: Run;
  review?: AccessReview;
  setReview: (review?: Review) => void;
}) {
  const call = useManagement();
  const { clientId, stateKey, name, operator, active, pending, status } = client;
  const target = { clientId, stateKey };
  const [category, setCategory] = useState<Category>('general_preferences');
  const [selected, setSelected] = useState<string[]>([]);
  const [seconds, setSeconds] = useState(300);
  useDemoDraft(selected.length > 0 || !!review);
  function change(action: ConnectionAction) {
    void run(async () => {
      await call('connection', { ...target, action });
      return (
        name +
        ' · ' +
        {
          enroll: 'Enrolled. Approval is required before any reads.',
          reconnect: 'Reconnected with the existing permissions.',
          block: 'Blocked. Access and pending requests ended.',
          unblock: 'Unblocked. New requests are allowed.',
          disconnect: 'Disconnected. Access ended.',
          revoke: 'Access revoked across connections.',
          decline: 'Request declined.',
        }[action]
      );
    });
  }
  function request() {
    void run(async () => {
      await call('simulateRequest', { ...target, category });
      return name + ' requested read access. Review or decline the request.';
    });
  }
  function reviewSelection() {
    if (!pending) return;
    void run(async () => {
      const entries = pending.entries
        .filter((m) => selected.includes(m.id))
        .map(({ id, version }) => ({ id, version }));
      const terms = await call('reviewAccess', { ...target, entries, durationSeconds: seconds });
      setReview({ target, terms });
    });
  }
  function decide(approve: boolean) {
    if (!review) return;
    void run(async () => {
      setReview();
      await call(approve ? 'approveAccess' : 'cancelAccess', { handle: review.handle });
      return approve ? name + ' · Access approved.' : 'Review closed.';
    });
  }
  const enrolled = status === 'enrolled';
  return (
    <section className="flow-card" aria-label={name}>
      <header>
        <div>
          <h2 tabIndex={review ? undefined : -1}>{name}</h2>
          <p className="hint">{operator}</p>
        </div>
        <span className={'flow-state ' + (active ? 'active' : pending ? 'pending' : '')}>
          {active
            ? 'Read access'
            : pending
              ? 'Request pending'
              : enrolled
                ? 'Enrolled · No access'
                : status === 'blocked'
                  ? 'Blocked'
                  : 'Disconnected'}
        </span>
      </header>
      {review ? (
        <Confirm terms={review} decide={decide} />
      ) : (
        <>
          {status === 'disconnected' ? (
            <button className="demo-button demo-primary" onClick={() => change('enroll')}>
              Enroll
            </button>
          ) : (
            <div className="demo-editor-actions">
              {enrolled && !pending && (
                <button className="demo-button" onClick={() => change('reconnect')}>
                  Reconnect
                </button>
              )}
              {enrolled ? (
                <button className="demo-button" onClick={() => change('block')}>
                  Block
                </button>
              ) : (
                <button className="demo-button" onClick={() => change('unblock')}>
                  Unblock
                </button>
              )}
              <button className="demo-button demo-danger" onClick={() => change('disconnect')}>
                Disconnect
              </button>
            </div>
          )}
          {enrolled && (
            <p className="hint">
              Blocking stops access and requests. Disconnecting also removes enrollment.
            </p>
          )}
          {status === 'blocked' && (
            <p className="hint">Requests and reads are blocked. Unblocking allows new requests only.</p>
          )}
          {active ? (
            <div className="flow-terms">
              <Terms access={active} />
              <button className="demo-button demo-danger" onClick={() => change('revoke')}>
                Revoke access
              </button>
              <p className="hint">Stops new reads on all connections. Enrollment stays in place.</p>
            </div>
          ) : pending ? (
            <div className="flow-terms">
              <h3>Read request · {categoryName(pending.category)}</h3>
              <p>{pending.purpose.description}</p>
              <p className="hint">Request expires {new Date(pending.expiresAt).toLocaleString()}.</p>
              {pending.entries.length ? (
                <>
                  <fieldset className="flow-choices">
                    <legend>Choose exact versions</legend>
                    {pending.entries.map((entry) => (
                      <label key={entry.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(entry.id)}
                          onChange={(event) =>
                            setSelected(
                              event.target.checked
                                ? [...selected, entry.id]
                                : selected.filter((id) => id !== entry.id),
                            )
                          }
                        />
                        <span>
                          Version {entry.version}
                          <strong>{entry.value}</strong>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <label className="flow-field">
                    Access duration
                    <select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>
                      {[60, 300, 600, 900].map((s) => (
                        <option key={s} value={s}>
                          Up to {s / 60} {s === 60 ? 'minute' : 'minutes'}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : (
                <p className="hint">No memories are available for this purpose.</p>
              )}
              <div className="demo-editor-actions">
                <button
                  className="demo-button demo-primary"
                  onClick={reviewSelection}
                  disabled={!selected.length}
                >
                  Review access
                </button>
                <button className="demo-button" onClick={() => change('decline')}>
                  Decline
                </button>
              </div>
            </div>
          ) : (
            enrolled && (
              <div className="flow-terms">
                <h3>Simulate an access request</h3>
                <CategoryField
                  label="Request category"
                  scopes={scopes}
                  category={category}
                  change={setCategory}
                />
                <p>{scopes.find((scope) => scope.category === category)?.purpose.description}</p>
                <button className="demo-button demo-primary" onClick={request}>
                  Simulate request
                </button>
              </div>
            )
          )}
          {enrolled && <ReadCheck target={client} scopes={scopes} run={run} />}
        </>
      )}
    </section>
  );
}

export default function Connections() {
  const call = useManagement();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [review, setReview] = useState<Review>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const refreshQueued = useRef(false);
  const checking = useRef<PromiseWithResolvers<void> | null>(null);
  const page = useRef<HTMLElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const restore = useRef<{ control: HTMLElement; client?: string } | null>(null);
  const [acting, setActing] = useState(false);
  useDemoDraft(false, acting);
  // Disabling the fieldsets can blur even a control in the other card. Wait
  // for the final snapshot and respect any new focus chosen in the meantime.
  useLayoutEffect(() => {
    if (busy || running.current || checking.current || !restore.current) return;
    const { control, client } = restore.current;
    restore.current = null;
    if (document.activeElement !== document.body && document.activeElement !== control) return;
    if (alert.current) alert.current.focus();
    else if (control.isConnected && !control.matches(':disabled')) control.focus();
    else if (client) {
      // A state change remounts the card. Its current step is either the
      // assistant heading or the review heading, never the approval button.
      const card = page.current?.querySelector(`[data-client="${CSS.escape(client)}"]`);
      card?.querySelector<HTMLElement>('h2[tabindex]')?.focus();
    }
  }, [busy, snapshot, error]);
  // An older read can succeed or fail while hidden. In either case wait
  // for verification and repeat only the read, keeping the action's outcome.
  const refresh = useCallback(async () => {
    for (;;) {
      while (checking.current) await checking.current.promise;
      if (!page.current) return;
      refreshQueued.current = false;
      try {
        const current = await call('connections', {});
        if (!refreshQueued.current) return current;
      } catch (e) {
        if (!refreshQueued.current) throw e;
      }
    }
  }, [call]);
  // Only refreshes repeat. A failed action (including a lost approval reply)
  // always drops the review and fetches fresh state before another decision.
  const run = useCallback<Run>(
    async (task) => {
      if (running.current || checking.current) {
        if (!task) refreshQueued.current = true;
        return;
      }
      running.current = true;
      const control = document.activeElement;
      restore.current =
        control instanceof HTMLElement && page.current?.contains(control)
          ? { control, client: control.closest<HTMLElement>('[data-client]')?.dataset.client }
          : null;
      setBusy(true);
      setActing(Boolean(task));
      setError('');
      setNotice('');
      try {
        if (task) {
          try {
            const message = await task();
            if (message) setNotice(message);
          } catch (e) {
            setReview(undefined);
            setError(
              e instanceof ManagementError && (e.status === 409 || e.status === 422)
                ? 'Request refused. Check current access and the request limit of five per minute.'
                : 'Outcome unknown. Check current access before trying again.',
            );
          }
        }
        const current = await refresh();
        if (!current) return;
        setSnapshot(current);
        setReview((previous) => {
          if (!previous) return;
          const { target, terms } = previous;
          if (
            Date.parse(terms.reviewExpiresAt) > Date.now() &&
            current.clients.some(
              (client) =>
                client.clientId === target.clientId &&
                client.stateKey === target.stateKey &&
                client.pending &&
                terms.entries.every((reviewed) =>
                  client.pending!.entries.some(
                    (current) => current.id === reviewed.id && current.version === reviewed.version,
                  ),
                ),
            )
          )
            return previous;
        });
      } catch {
        setReview(undefined);
        setSnapshot(undefined);
        setError('Could not verify current access. Refresh before taking another action.');
      } finally {
        running.current = false;
        setBusy(false);
        setActing(false);
      }
    },
    [refresh],
  );
  useEffect(() => {
    void run();
  }, [run]);
  useLayoutEffect(() => {
    const pause = () => {
      checking.current ??= Promise.withResolvers<void>();
      refreshQueued.current = true;
    };
    const release = () => {
      checking.current?.resolve();
      checking.current = null;
    };
    const resume = () => {
      release();
      if (!running.current) void run();
    };
    window.addEventListener('context-router.session-checking', pause);
    window.addEventListener('context-router.session-resumed', resume);
    return () => {
      window.removeEventListener('context-router.session-checking', pause);
      window.removeEventListener('context-router.session-resumed', resume);
      release();
    };
  }, [run]);
  useEffect(() => {
    if (!snapshot || busy) return;
    const deadlines = snapshot.clients.flatMap((c) =>
      c.active ? [c.active.expiresAt] : c.pending ? [c.pending.expiresAt] : [],
    );
    if (review) deadlines.push(review.terms.reviewExpiresAt);
    if (!deadlines.length) return;
    const ms = Math.min(...deadlines.map((at) => Date.parse(at))) - Date.now();
    const timer = window.setTimeout(() => run(), Math.max(ms, 1000));
    return () => window.clearTimeout(timer);
  }, [snapshot, review, busy, run]);

  return (
    <main ref={page} className="demo-page flow-page">
      <header className="demo-page-header">
        <div>
          <h1>Connections</h1>
          <p>Try two simulated assistants on this device. No data goes to an external service.</p>
          <p>
            Enrollment lasts until you disconnect. Read approvals last up to 15 minutes. Switching
            profiles or restarting ends them early.
          </p>
        </div>
        <button className="demo-button" disabled={busy} onClick={() => run()}>
          Refresh
        </button>
      </header>
      {error ? (
        <p role="alert" tabIndex={-1} ref={alert}>
          {error}
        </p>
      ) : (
        <p role="status" className="flow-notice">
          {busy ? 'Checking…' : notice}
        </p>
      )}
      <div className="flow-grid" aria-busy={busy}>
        {snapshot?.clients.map((client) => (
          <fieldset
            className="flow-panel"
            data-client={client.clientId}
            key={JSON.stringify([
              client.clientId,
              client.stateKey,
              client.pending?.entries.map((m) => [m.id, m.version]),
            ])}
            disabled={busy || (!client.active && !!review && review.target.clientId !== client.clientId)}
          >
            <Assistant
              client={client}
              scopes={snapshot.scopes}
              run={run}
              setReview={setReview}
              review={review?.target.clientId === client.clientId ? review.terms : undefined}
            />
          </fieldset>
        ))}
      </div>
    </main>
  );
}
