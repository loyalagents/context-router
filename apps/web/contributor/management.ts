'use client';

import { createContext, useContext } from 'react';
import type { Management } from '../../backend/src/infrastructure/hcp-experiment/app-contract';

export type Call = <K extends Exclude<keyof Management, 'unlock' | 'instance' | 'session' | 'lock'>>(
  action: K,
  body: Management[K][0],
) => Promise<Management[K][1]>;

export class ManagementError extends Error {
  constructor(readonly status: number) {
    super('Management request refused');
  }
}

export const ManagementContext = createContext<Call | null>(null);

export function useManagement() {
  const api = useContext(ManagementContext);
  if (!api) throw new Error('Unlock required');
  return api;
}
