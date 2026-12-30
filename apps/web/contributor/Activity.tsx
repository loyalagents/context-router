'use client';

import { useEffect, useState } from 'react';
import type {
  AccessChange,
  Change,
  Memory,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { useManagement } from './management';
import { categoryName } from './categories';
import { DemoIcon } from '../components/local/DemoShell';

function Version({ event }: { event: Change }) {
  const call = useManagement();
  const [memory, setMemory] = useState<Memory>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    call('entry', { id: event.id, version: event.version })
      .then((result) => {
        if (current) setMemory(result);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [event, call, retry]);
  return (
    <aside aria-label="Version details" className="revision">
      <h3>Version {event.version}</h3>
      {failed ? (
        <>
          <p role="alert">Could not load this version.</p>
          <button
            className="demo-button"
            onClick={() => {
              setFailed(false);
              setRetry((n) => n + 1);
            }}
          >
            Retry version
          </button>
        </>
      ) : memory ? (
        <>
          <p>{memory.value}</p>
          {memory.withdrawn && <p className="hint">Withdrawn · Retained in your history.</p>}
        </>
      ) : (
        <p role="status">Loading…</p>
      )}
    </aside>
  );
}

const actions: Record<AccessChange['action'], string> = {
  enroll: 'Enrolled',
  block: 'Blocked',
  unblock: 'Unblocked',
  disconnect: 'Disconnected',
  request: 'Access requested',
  decline: 'Request declined',
  'request-expired': 'Request expired',
  'request-ended': 'Request ended',
  approve: 'Access approved',
  expire: 'Access expired',
  revoke: 'Access revoked',
  query: 'Query attempted',
  get: 'Get attempted',
  deny: 'Access denied',
};

function AccessEvent({ event }: { event: AccessChange }) {
  const { name, enrollment, action, category, expiresAt, count } = event;
  const query = action === 'query';
  const details: string[] = [];
  if (category) details.push(categoryName(category));
  if (count !== undefined) {
    const unit = query ? (count === 1 ? 'match' : 'matches') : count === 1 ? 'version' : 'versions';
    details.push(count + ' ' + unit);
  }
  if (expiresAt) details.push('Deadline ' + new Date(expiresAt).toLocaleString());
  if (query || action === 'get') details.push('Release attempted, receipt unconfirmed');
  return (
    <>
      <strong>{actions[action]}</strong>
      <p className="demo-history-meta">
        {name} · Enrollment {enrollment}
      </p>
      {details.length > 0 && <p className="demo-history-meta">{details.join(' · ')}</p>}
    </>
  );
}

const filters = ['All', 'Access', 'Memory'] as const;

export default function Activity() {
  const call = useManagement();
  const [events, setEvents] = useState<(Change | AccessChange)[]>();
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  function refresh() {
    setFailed(false);
    setRetry((n) => n + 1);
  }
  useEffect(() => {
    let current = true;
    call('activity', {})
      .then((result) => {
        if (current) {
          setEvents(result.events);
          setFailed(false);
        }
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    window.addEventListener('context-router.session-resumed', refresh);
    return () => {
      current = false;
      window.removeEventListener('context-router.session-resumed', refresh);
    };
  }, [call, retry]);
  useEffect(() => {
    if (!events || failed) return;
    // Only the provider can record an expiry. Request a fresh snapshot when
    // a deadline passes, without inferring access from historical approvals.
    const now = Date.now();
    let next = Infinity;
    for (const event of events) {
      if (event.type !== 'access' || !event.expiresAt) continue;
      const at = Date.parse(event.expiresAt);
      if (at > now) next = Math.min(next, at);
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(refresh, next - now);
    return () => window.clearTimeout(timer);
  }, [events, failed]);
  const shown = events?.filter(
    (event) => filter === 'All' || (event.type === 'access') === (filter === 'Access'),
  );
  return (
    <main className="demo-page activity-page">
      <header className="demo-page-header">
        <div>
          <h1>Activity</h1>
          <p>Memory changes and assistant access in this profile, newest first.</p>
        </div>
        <button className="demo-button" onClick={refresh}>
          Refresh
        </button>
      </header>
      <div role="group" aria-label="Filter activity" className="activity-filters">
        {filters.map((name) => (
          <button
            key={name}
            aria-pressed={filter === name}
            onClick={() => {
              setSelected('');
              setFilter(name);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {failed ? (
        <>
          <p role="alert">Could not load activity.</p>
          <button className="demo-button" onClick={refresh}>
            Retry activity
          </button>
        </>
      ) : !shown ? (
        <p role="status">Loading activity…</p>
      ) : !shown.length ? (
        <div className="demo-empty">
          <h2>
            {filter === 'All' ? 'No activity yet' : 'No ' + filter.toLowerCase() + ' activity yet'}
          </h2>
          <p>
            {filter === 'Access'
              ? 'Enroll an assistant in Connections to try temporary access.'
              : 'Add a fictional memory in Context to start your history.'}
          </p>
        </div>
      ) : (
        <ol className="profile-events" aria-label="Activity">
          {shown.map((event) => (
            <li key={event.eventId}>
              <div className="demo-history-row">
                <span className={event.type === 'access' ? 'event-icon access' : 'event-icon'}>
                  <DemoIcon name={event.type === 'access' ? 'connections' : 'context'} />
                </span>
                <div className="event-description">
                  {event.type === 'access' ? (
                    <AccessEvent event={event} />
                  ) : (
                    <>
                      <strong>
                        {event.type === 'context.withdrawn'
                          ? 'Memory withdrawn'
                          : event.type === 'context.revised'
                            ? 'Memory revised'
                            : 'Memory created'}
                      </strong>
                      <p className="demo-history-meta">
                        {event.sample ? 'Sample setup' : 'You'} · {categoryName(event.category)} ·
                        Version {event.version}
                      </p>
                    </>
                  )}
                  <time className="demo-history-meta" dateTime={event.timestamp}>
                    {new Date(event.timestamp).toLocaleString()}
                  </time>
                </div>
                {event.type !== 'access' && (
                  <button
                    className="demo-button"
                    aria-expanded={selected === event.eventId}
                    onClick={() => setSelected(selected === event.eventId ? '' : event.eventId)}
                  >
                    {selected === event.eventId ? 'Hide version' : 'Inspect version'}
                  </button>
                )}
              </div>
              {event.type !== 'access' && selected === event.eventId && <Version event={event} />}
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
