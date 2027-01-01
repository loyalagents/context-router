'use client';

import { useState } from 'react';
import type {
  Preference,
  PreferenceDefinition,
} from '@/app/dashboard/preferences/types';
import { AiControls } from './AiControls';
import { useSmartSearch } from './useSmartSearch';

export default function PreferenceSearch({
  preferences,
  definitions,
}: {
  preferences: Preference[];
  definitions: PreferenceDefinition[];
}) {
  const { operation, result: smart, error, search, reset, cancel } = useSmartSearch();
  const [text, setText] = useState('');
  const normalized = text.trim().toLowerCase();
  const literal = normalized
    ? preferences.filter((item) =>
        [
          item.slug,
          item.category,
          item.description,
          JSON.stringify(item.value),
        ].some((part) => part?.toLowerCase().includes(normalized)),
      )
    : [];
  const catalog = normalized
    ? definitions.filter((item) =>
        [item.slug, item.category, item.description].some((part) =>
          part.toLowerCase().includes(normalized),
        ),
      )
    : [];
  if (!operation.session) return null;
  return (
    <section
      className="bg-white rounded-lg shadow p-6 mb-6 space-y-3"
      aria-label="Preference search"
    >
      <h2 className="text-lg font-semibold">Search preferences</h2>
      <label className="block">
        Search query{' '}
        <input
          aria-label="Search query"
          value={text}
          maxLength={4000}
          onChange={(e) => {
            reset();
            setText(e.target.value);
          }}
          className="block w-full border rounded p-2"
        />
      </label>
      <p className="text-sm">
        Literal search checks your loaded preferences and schema without AI.
        Smart search uses the local model to match a task to stored preferences.
      </p>
      <button
        type="button"
        disabled={!operation.available || operation.pending || !text.trim()}
        onClick={() => void search(text)}
        className="bg-blue-600 text-white rounded px-4 py-2 disabled:bg-gray-400"
      >
        Smart search
      </button>
      <AiControls
        operation={operation}
        onCancel={cancel}
      />
      {normalized && (
        <div aria-label="Literal search results">
          <h3 className="font-medium">
            Literal results: {literal.length} preferences, {catalog.length}{' '}
            definitions
          </h3>
          <ul>
            {literal.map((item) => (
              <li key={item.id}>
                <code>{item.slug}</code>: {JSON.stringify(item.value)}
              </li>
            ))}
          </ul>
          <details>
            <summary>Matching definitions</summary>
            <ul>
              {catalog.map((item) => (
                <li key={item.id}>
                  <code>{item.slug}</code>: {item.description}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {smart && (
        <div aria-label="Smart search results">
          <h3 className="font-medium">Smart results</h3>
          <p>{smart.queryInterpretation}</p>
          <ul>
            {smart.matchedActivePreferences.map((item) => (
              <li key={item.id}>
                <code>{item.slug}</code>: {JSON.stringify(item.value)}
              </li>
            ))}
          </ul>
          {smart.matchedActivePreferences.length === 0 && (
            <p>No stored preference matched.</p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
