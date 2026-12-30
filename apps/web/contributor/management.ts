'use client';

import { createContext, useContext } from 'react';
import type {
  Management,
  ProfileReview,
} from '../../backend/src/infrastructure/hcp-experiment/app-contract';

export type Call = <
  K extends Exclude<keyof Management, 'unlock' | 'instance' | 'session' | 'lock' | 'approveProfile'>,
>(
  action: K,
  body: Management[K][0],
) => Promise<Management[K][1]>;

export class ManagementError extends Error {
  constructor(readonly status: number) {
    super('Management request refused');
  }
}

export const ManagementContext = createContext<Call | null>(null);
// Session owns both sets of credentials during a switch. The page only sees
// the decision it reviewed and, on success, a fresh dashboard.
export const ProfileSwitchContext = createContext<((review: ProfileReview) => Promise<void>) | null>(
  null,
);

export function useProfileSwitch() {
  const approve = useContext(ProfileSwitchContext);
  if (!approve) throw new Error('Unlock required');
  return approve;
}

export function useManagement() {
  const api = useContext(ManagementContext);
  if (!api) throw new Error('Unlock required');
  return api;
}
