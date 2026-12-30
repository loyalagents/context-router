/** Private browser contract. Protocol credentials and provider review secrets
 * never cross this boundary. */
export interface Session {
  session: string;
  csrf: string;
}
export interface Status {
  label: string;
  remainingMs: number;
}
export interface Memory {
  id: string;
  version: number;
  currentVersion: number;
  value: string;
  categories: string[];
  purpose: { code: string; description: string };
  restrictions: string[] | null;
  editable: boolean;
}
export interface Revision {
  id: string;
  expectedVersion: number;
  value: string;
  purpose: string;
}
export interface Review {
  before: Memory;
  handle: string;
  request: { content: { value: string }; expectedVersion: number };
  purpose: Memory["purpose"];
  expiresAt: string;
  subject: string;
  evidenceCount: number;
}
export interface Change {
  eventId: string;
  type: "context.created" | "context.revised";
  id: string;
  version: number;
  timestamp: string;
  category: string;
  sample: boolean;
}
type Empty = Record<string, never>;
export interface Management {
  instance: [Empty, { instance: string }];
  unlock: [{ code: string }, Session & Status];
  session: [Empty, Status];
  lock: [Empty, { locked: true }];
  entries: [Empty, { entries: Memory[] }];
  entry: [{ id: string; version?: number }, Memory];
  review: [Revision, Review];
  cancel: [{ handle: string }, { cancelled: true }];
  approve: [{ handle: string }, { committed: true }];
  activity: [Empty, { events: Change[] }];
}
