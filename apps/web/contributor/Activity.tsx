'use client';

import { useEffect, useState } from 'react';
import type { Change, Memory } from '../../backend/src/infrastructure/hcp-experiment/app-contract';
import { useManagement } from './Session';
import { categoryName } from './categories';

function Version({ event }: { event: Change }) {
  const call = useManagement();
  const [memory, setMemory] = useState<Memory>();
  const [failed, setFailed] = useState(false);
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
  }, [event, call]);
  return (
    <aside aria-label="Version details" className="revision">
      <h3>Version {event.version}</h3>
      {failed ? (
        <p role="alert">Version unavailable.</p>
      ) : memory ? (
        <p>{memory.value}</p>
      ) : (
        <p role="status">Loading…</p>
      )}
    </aside>
  );
}

export default function Activity() {
  const call = useManagement();
  const [events, setEvents] = useState<Change[]>();
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    call('activity', {})
      .then((result) => {
        if (current) setEvents(result.events);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [call]);
  return (
    <main className="demo-page">
      <header className="demo-page-header">
        <div>
          <h1>Activity</h1>
          <p>Memory changes in this profile, newest first.</p>
        </div>
      </header>
      {failed ? (
        <p role="alert">Could not load activity. Refresh the page and unlock to try again.</p>
      ) : !events ? (
        <p role="status">Loading activity…</p>
      ) : !events.length ? (
        <h2>No activity yet</h2>
      ) : (
        <ol className="profile-events">
          {events.map((event) => (
            <li key={event.eventId}>
              <div className="demo-history-row">
                <div>
                  <strong>
                    {event.type === 'context.revised' ? 'Memory revised' : 'Memory created'}
                  </strong>
                  <p className="demo-history-meta">
                    {event.sample ? 'Sample setup' : 'You'} · {categoryName(event.category)} · Version{' '}
                    {event.version}
                  </p>
                  <time className="demo-history-meta" dateTime={event.timestamp}>
                    {new Date(event.timestamp).toLocaleString()}
                  </time>
                </div>
                <button
                  className="demo-button"
                  aria-expanded={selected === event.eventId}
                  onClick={() => setSelected(selected === event.eventId ? '' : event.eventId)}
                >
                  {selected === event.eventId ? 'Hide version' : 'Inspect version'}
                </button>
              </div>
              {selected === event.eventId && <Version event={event} />}
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
