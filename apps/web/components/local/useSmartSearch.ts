'use client';

import { useState } from 'react';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { operationFailure } from '@/lib/local-upload';
import type { Preference } from '@/app/dashboard/preferences/types';
import { useAiOperation } from './AiControls';

export interface SearchResult {
  queryInterpretation: string;
  matchedDefinitions: { slug: string; description: string }[];
  matchedActivePreferences: Pick<Preference, 'id' | 'slug' | 'value'>[];
}
const query = /* GraphQL */ `
  query LocalSmartSearch($input: SmartPreferenceSearchInput!) {
    smartSearchPreferences(input: $input) {
      queryInterpretation
      matchedDefinitions {
        slug
        description
      }
      matchedActivePreferences {
        id
        slug
        value
      }
    }
  }
`;

/** One explicit local-model search at a time; nothing runs until search() is called. */
export function useSmartSearch() {
  const operation = useAiOperation('search');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState('');
  const search = async (text: string) => {
    if (!text.trim() || operation.pending || !operation.available) return;
    const request = operation.begin();
    setResult(null);
    setError('');
    try {
      const response = await authenticatedFetch('/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...request.headers },
        signal: request.signal,
        body: JSON.stringify({
          query,
          variables: {
            input: { query: text.trim(), includeSuggestions: false },
          },
        }),
      });
      const payload = await response.json();
      if (!response.ok || payload.errors?.length) {
        const message = payload.errors?.[0]?.message ?? '';
        throw new Error(
          /local model busy/i.test(message)
            ? 'The local model is busy. Wait for the current operation to finish.'
            : /deadline/i.test(message)
              ? 'Smart search reached its deadline.'
              : message === 'Local model context limit' || message === 'Local model input limit'
                ? 'This search exceeds the local model’s context limit. Literal search is still available.'
                : message === 'Local model invalid response'
                  ? 'The local model could not return valid search results. You can retry or use literal search.'
              : 'Smart search is unavailable. Check model status.',
        );
      }
      request.signal.throwIfAborted();
      if (operation.isCurrent(request.controller))
        setResult(payload.data.smartSearchPreferences);
    } catch (cause) {
      if (operation.isCurrent(request.controller))
        setError(operationFailure(cause, request.signal));
    } finally {
      operation.finish(request.controller);
    }
  };
  const reset = () => { operation.cancel(); setResult(null); setError(''); };
  const cancel = () => { operation.cancel(); setResult(null); setError('Smart search cancelled.'); };
  return { operation, result, error, search, reset, cancel };
}
