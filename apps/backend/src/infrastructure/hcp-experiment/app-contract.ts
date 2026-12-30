/** Private browser contract. Protocol credentials and provider review secrets
 * never cross this boundary. */
export interface Session {
  session: string;
  csrf: string;
}
export interface Status {
  // Identifies a running profile activation for stale-tab invalidation.
  // No authentication or profile selection rights.
  activation: string;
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
  withdrawn: boolean;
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
  type: "context.created" | "context.revised" | "context.withdrawn";
  id: string;
  version: number;
  timestamp: string;
  category: string;
  sample: boolean;
}
type Empty = Record<string, never>;
export type Category = "general_preferences" | "work_context";
export interface Scope {
  category: Category;
  description: string;
  purpose: Memory["purpose"];
}
export interface NewReview {
  handle: string;
  expiresAt: string;
  purpose: Memory["purpose"];
  subject: string;
  request: {
    classification: { categories: string[] };
    content: { value: string };
    narrowPurposes: string[];
  };
}
export interface WithdrawalReview {
  handle: string;
  expiresAt: string;
  purpose: Memory["purpose"];
  subject: string;
  before: Memory;
  request: { expectedVersion: number; reason: string };
}
export interface Target {
  clientId: string;
  stateKey: string;
}
export interface AccessDetails extends Scope {
  expiresAt: string;
  entries: Memory[];
}
export interface Connection extends Target {
  name: string;
  operator: string;
  status: "disconnected" | "enrolled" | "blocked";
  pending?: AccessDetails; // eligible, NOT yet selected
  active?: AccessDetails; // approved
}
export interface AccessReview extends AccessDetails {
  handle: string;
  name: string;
  operator: string;
  reviewExpiresAt: string;
  copySeconds: number;
  processing: string;
  directivesClaimed: boolean;
}
export type ConnectionAction =
  | "enroll"
  | "block"
  | "unblock"
  | "disconnect"
  | "decline"
  | "revoke"
  | "reconnect";
export interface FlowManagement {
  reviewCreate: [{ category: Category; value: string }, NewReview];
  reviewWithdraw: [{ id: string; expectedVersion: number }, WithdrawalReview];
  connections: [Empty, { clients: Connection[]; scopes: Scope[] }];
  connection: [Target & { action: ConnectionAction }, { committed: true }];
  simulateRequest: [
    Target & { category: Category },
    { status: "pending"; reference: string },
  ];
  reviewAccess: [
    Target & {
      entries: { id: string; version: number }[];
      durationSeconds: number;
    },
    AccessReview,
  ];
  approveAccess: [{ handle: string }, { committed: true }];
  cancelAccess: [{ handle: string }, { cancelled: true }];
  simulateRead: [
    Target & { category: Category; query: string },
    {
      outcome: "denied" | "no-match" | "retrieved";
      count: number;
      value?: string;
      version?: number;
    },
  ];
}
export interface AccessChange {
  eventId: string;
  type: "access";
  timestamp: string;
  name: string; // Controlled client A etc
  enrollment: number; // sequential per client starting at 1
  action:
    | "enroll"
    | "block"
    | "unblock"
    | "disconnect"
    | "request"
    | "decline"
    | "request-expired"
    | "request-ended"
    | "approve"
    | "expire"
    | "revoke"
    | "query"
    | "get"
    | "deny";
  category?: Category; // request, decline, request-expired/ended, approve, expire, revoke, query/get, deny
  expiresAt?: string; // request, approve, request-expired, expire
  count?: number; // approve exact versions count, query and get attempted entry count including zero
}
export interface ProfileReview {
  handle: string;
  label: string; // target
  current: string; // source label
  kind: "existing" | "blank" | "sample";
  expiresAt: string;
  sample?: { notice: string; fixtures: unknown[] }; // exact sample, render in full, each fixture has classification.categories and versions[0].content.value
}
export interface Management extends FlowManagement {
  instance: [Empty, { instance: string }];
  unlock: [{ code: string }, Session & Status];
  session: [Empty, Status];
  lock: [Empty, { locked: true }];
  entries: [Empty, { entries: Memory[] }];
  entry: [{ id: string; version?: number }, Memory];
  review: [Revision, Review];
  cancel: [{ handle: string }, { cancelled: true }];
  approve: [{ handle: string }, { committed: true }];
  activity: [Empty, { events: (Change | AccessChange)[] }];
  profiles: [
    Empty,
    { current: string; profiles: { id: string; label: string }[] },
  ];
  reviewProfile: [{ id: string } | { label: string }, ProfileReview];
  cancelProfile: [{ handle: string }, { cancelled: true }];
  approveProfile: [{ handle: string }, Session & Status];
}
