import type { AppProfile } from "./app-profiles";
import type { Change, Management, Memory } from "./app-contract";
import { random } from "./authority";
import { AuthorityError, denied, invalid, keys, PURPOSES } from "./policy";
import { editableStatement, personStatement } from "./person-editor";
export { requestJson, RequestJsonError } from "./request-json";
export { AuthorityError };

interface BrowserBinding {
  token: string;
  providerCsrf: string;
  csrf: string;
  deadline: number;
  review?: {
    handle: string;
    id: string;
    csrf: string;
    operation: string;
    deadline: number;
  };
}
const unauthenticated = (): never => {
  throw new AuthorityError("unauthenticated");
};
function memory(entry: any, currentVersion = entry.record.version): Memory {
  const categories = entry.classification.categories;
  const purpose = PURPOSES[categories[0] === "work_context" ? 1 : 0];
  return {
    id: entry.id,
    version: entry.record.version,
    currentVersion,
    value: entry.content.value,
    categories,
    purpose,
    restrictions: entry.usePolicy?.rules?.principal?.permittedPurposes ?? null,
    editable:
      currentVersion === entry.record.version && editableStatement(entry),
  };
}

// All calls after request parsing are synchronous through final handoff.
// Only a run-local handle is visible outside the provider process.
export function createManagement(profile: AppProfile, now = Date.now) {
  const { authority } = profile;
  const instance = random();
  const sessions = new Map<string, BrowserBinding>();
  let unlock: { code: string; deadline: number } | undefined;
  function issue() {
    profile.check();
    unlock = { code: random(), deadline: now() + 300000 };
    return unlock.code;
  }
  function authenticated(session: string, csrf: string) {
    profile.check();
    const s = sessions.get(session);
    if (!s || !csrf || csrf !== s.csrf || now() >= s.deadline)
      unauthenticated();
    if (!authority.browserSession(s.token, s.providerCsrf).authenticated)
      unauthenticated();
    return s;
  }
  function handle(
    action: string,
    data: any,
    session: string | undefined,
    csrf: string | undefined,
    send: (bytes: string) => void,
  ) {
    profile.check();
    for (const [key, value] of sessions)
      if (now() >= value.deadline) sessions.delete(key);
    // A public run identifier lets an old tab check the launcher before
    // submitting a code. It carries no profile, session or client authority.
    if (action === "instance") {
      keys(data, []);
      if (session !== undefined || csrf !== undefined) denied();
      return send(
        JSON.stringify({ instance } satisfies Management["instance"][1]),
      );
    }
    if (action === "unlock") {
      keys(data, ["code"]);
      if (
        session !== undefined ||
        csrf !== undefined ||
        !unlock ||
        unlock.code !== data.code ||
        now() >= unlock.deadline
      )
        unauthenticated();
      unlock = undefined;
      const login = profile.login();
      session = random();
      csrf = random();
      sessions.set(session, {
        token: login.token,
        providerCsrf: login.csrf,
        csrf,
        deadline: now() + 3600000,
      });
    }
    const s = authenticated(session, csrf);
    const respond = <K extends keyof Management>(
      kind: K,
      result: Management[K][1],
    ) => {
      if (kind !== action) invalid();
      const bytes = JSON.stringify(result);
      authenticated(session, csrf);
      send(bytes);
    };
    const status = () => ({
      label: profile.label,
      remainingMs: s.deadline - now(),
    });
    switch (action) {
      case "unlock":
        return respond(action, { ...status(), session, csrf });
      case "session":
        keys(data, []);
        return respond(action, status());
      case "lock":
        keys(data, []);
        sessions.delete(session);
        return send(JSON.stringify({ locked: true }));
      case "entries":
        keys(data, []);
        return respond(action, {
          entries: authority
            .managementEntries(s.token)
            .map((entry) => memory(entry)),
        });
      case "entry": {
        keys(data, ["id", "version"]);
        const detail = authority.managementEntry(
          s.token,
          data.id,
          data.version,
        );
        return respond(action, memory(detail.entry, detail.currentVersion));
      }
      case "activity": {
        keys(data, []);
        // The provider pages chronologically. Follow its snapshot to the end
        // before presenting the most recent memory changes, newest first.
        const events: Change[] = [];
        let cursor: string | undefined;
        do {
          const page = authority.activity(s.token, { limit: 100, cursor });
          for (const event of page.events) {
            if (
              event.eventType === "context.created" ||
              event.eventType === "context.revised"
            ) {
              events.push({
                eventId: event.eventId,
                id: event.entryId,
                timestamp: event.timestamp,
                type: event.eventType,
                version: event.data.version,
                category: event.categories[0],
                sample:
                  event.participants.initiator.id ===
                  "urn:context-router:synthetic-initializer",
              });
            }
          }
          cursor = page.nextCursor;
        } while (cursor);
        return respond(action, { events: events.reverse() });
      }
      case "review": {
        keys(data, ["id", "expectedVersion", "value", "purpose"]);
        if (
          !Number.isSafeInteger(data.expectedVersion) ||
          typeof data.value !== "string" ||
          !data.value.trim() ||
          data.value.length > 4000
        )
          invalid();
        const current = authority.managementEntry(s.token, data.id).entry;
        const before = memory(current);
        if (!before.editable || before.purpose.code !== data.purpose) denied();
        const review = authority.reviewPersonWrite(
          s.token,
          "revise",
          personStatement(authority, current, data),
          data.id,
          s.token,
        );
        s.review = {
          handle: random(),
          id: review.reviewId,
          csrf: review.csrf,
          operation: random(),
          deadline: Date.parse(review.expiresAt),
        };
        return respond(action, {
          handle: s.review.handle,
          before,
          request: review.request,
          purpose: review.purpose,
          expiresAt: review.expiresAt,
          subject: authority.accountId(),
          evidenceCount: current.evidence?.length ?? 0,
        });
      }
      case "cancel":
      case "approve": {
        keys(data, ["handle"]);
        const pending = s.review;
        if (!pending || pending.handle !== data.handle) denied();
        delete s.review;
        if (action === "cancel") return respond(action, { cancelled: true });
        if (now() >= pending.deadline) denied();
        const ticket = authority.commitReviewedPersonWrite(
          s.token,
          pending.id,
          pending.csrf,
          s.token,
          pending.operation,
        );
        // The original channel learns only that the mutation committed.
        // The UI requests a separately authorized snapshot even on success.
        return authority.releaseWrite(
          ticket,
          (_status, bytes) => send(bytes),
          () => JSON.stringify({ committed: true }),
        );
      }
      default:
        invalid();
    }
  }
  return { issue, handle };
}
