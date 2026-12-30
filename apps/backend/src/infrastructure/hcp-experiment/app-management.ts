import type { AppProfile, Sample } from "./app-profiles";
import type { Management, Memory } from "./app-contract";
import { random } from "./authority";
import { createConnections } from "./app-connections";
import { AuthorityError, denied, invalid, keys, PURPOSES } from "./policy";
import { editableStatement, personStatement } from "./person-editor";
export { requestJson, RequestJsonError } from "./request-json";
export { AuthorityError };

interface BrowserBinding {
  token: string;
  providerCsrf: string;
  csrf: string;
  deadline: number;
  review?:
    | {
        kind: "profile";
        handle: string;
        deadline: number;
        activate: ReturnType<AppProfile["reviewSwitch"]>["activate"];
      }
    | {
        kind: "memory" | "access";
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
    withdrawn: entry.record.status === "deleted",
    editable:
      currentVersion === entry.record.version && editableStatement(entry),
  };
}

// All calls after request parsing are synchronous through final handoff.
// Only a run-local handle is visible outside the provider process.
export function createManagement(
  profile: AppProfile,
  now = Date.now,
  samples: readonly Sample[] = [],
) {
  let { authority } = profile;
  let connections = createConnections(authority, memory);
  const instance = random();
  let activation = random();
  const sessions = new Map<string, BrowserBinding>();
  let unlock: { code: string; deadline: number } | undefined;
  function check() {
    profile.check();
    // A stale management facade must never follow a switch in another one.
    if (authority !== profile.authority) unauthenticated();
  }
  function bind(deadline: number) {
    check();
    const login = profile.login(deadline);
    const session = random(),
      csrf = random();
    sessions.set(session, {
      token: login.token,
      providerCsrf: login.csrf,
      csrf,
      deadline,
    });
    return { session, csrf };
  }
  function issue() {
    check();
    unlock = { code: random(), deadline: now() + 300000 };
    return unlock.code;
  }
  function authenticated(session: string, csrf: string) {
    check();
    const s = sessions.get(session);
    if (!s || !csrf || csrf !== s.csrf || now() >= s.deadline)
      unauthenticated();
    if (
      !authority.browserSession(s.token, s.providerCsrf).authenticated ||
      now() >= s.deadline
    )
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
    check();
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
      ({ session, csrf } = bind(now() + 3600000));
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
      activation,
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
      case "profiles":
        keys(data, []);
        return respond(action, {
          current: profile.id,
          profiles: profile.profiles(),
        });
      case "reviewProfile": {
        const { details, activate } = profile.reviewSwitch(data, samples);
        const handle = random(),
          deadline = Math.min(s.deadline, now() + 300000);
        s.review = { kind: "profile", handle, deadline, activate };
        return respond(action, {
          ...details,
          handle,
          expiresAt: new Date(deadline).toISOString(),
        });
      }
      case "cancelProfile":
      case "approveProfile": {
        keys(data, ["handle"]);
        const pending = s.review;
        if (pending?.kind !== "profile" || pending.handle !== data.handle)
          return denied();
        delete s.review;
        if (action === "cancelProfile")
          return respond(action, { cancelled: true });
        const checkTime = () => {
          if (now() >= pending.deadline) denied();
        };
        const verify = () => {
          authenticated(session, csrf);
          checkTime();
        };
        verify();
        pending.activate(verify, checkTime);
        unlock = undefined;
        sessions.clear();
        activation = random();
        authority = profile.authority;
        connections = createConnections(authority, memory);
        // The approving tab alone receives a new binding. The original
        // one-hour deadline still applies, including time spent switching.
        let bytes: string;
        try {
          ({ session, csrf } = bind(s.deadline));
          bytes = JSON.stringify({
            ...status(),
            session,
            csrf,
          } satisfies Management["approveProfile"][1]);
          verify();
        } catch {
          // A refusal here is after activation. The old profile cannot
          // resume, even if the provider refused the replacement login.
          sessions.clear();
          throw new Error("Profile changed without a confirmed session");
        }
        return send(bytes);
      }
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
      case "activity":
        keys(data, []);
        return respond(action, authority.appActivity(s.token));
      case "connections":
        keys(data, []);
        return respond(action, connections.list(s.token));
      case "connection":
        connections.change(s.token, data);
        return respond(action, { committed: true });
      case "simulateRequest":
        return respond(action, connections.request(s.token, data));
      case "simulateRead":
        return respond(action, connections.read(s.token, data));
      case "reviewAccess": {
        const { ticket, details } = connections.review(s.token, data);
        s.review = {
          kind: "access",
          handle: random(),
          id: ticket.reviewId,
          csrf: ticket.csrf,
          operation: random(),
          deadline: Date.parse(ticket.reviewExpiresAt),
        };
        return respond(action, { handle: s.review.handle, ...details });
      }
      case "cancelAccess":
      case "approveAccess": {
        keys(data, ["handle"]);
        const pending = s.review;
        if (pending?.kind !== "access" || pending.handle !== data.handle)
          return denied();
        delete s.review;
        if (action === "cancelAccess")
          return respond(action, { cancelled: true });
        if (now() >= pending.deadline) denied();
        authority.approve(
          s.token,
          pending.id,
          pending.csrf,
          s.token,
          "provider-app",
        );
        return respond(action, { committed: true });
      }
      case "reviewCreate":
      case "reviewWithdraw":
      case "review": {
        const create = action === "reviewCreate",
          withdraw = action === "reviewWithdraw";
        keys(
          data,
          create
            ? ["category", "value"]
            : withdraw
              ? ["id", "expectedVersion"]
              : ["id", "expectedVersion", "value", "purpose"],
        );
        if (!create && !Number.isSafeInteger(data.expectedVersion)) invalid();
        if (
          create &&
          !["general_preferences", "work_context"].includes(data.category)
        )
          invalid();
        if (
          !withdraw &&
          (typeof data.value !== "string" ||
            !data.value.trim() ||
            data.value.length > 4000)
        )
          invalid();
        const current = create
          ? undefined
          : authority.managementEntry(s.token, data.id).entry;
        const before = current && memory(current);
        if (
          !create &&
          (!before.editable ||
            (!withdraw && before.purpose.code !== data.purpose))
        )
          denied();
        const purpose = create
          ? PURPOSES[data.category === "work_context" ? 1 : 0].code
          : before.purpose.code;
        const statement = withdraw
          ? {
              expectedVersion: data.expectedVersion,
              purpose,
              reason: "Person withdrew their statement",
            }
          : {
              ...personStatement(authority, current, { ...data, purpose }),
              ...(create ? { narrowPurposes: [purpose] } : {}),
            };
        const review = authority.reviewPersonWrite(
          s.token,
          create ? "create" : withdraw ? "withdraw" : "revise",
          statement,
          data.id,
          s.token,
        );
        s.review = {
          kind: "memory",
          handle: random(),
          id: review.reviewId,
          csrf: review.csrf,
          operation: random(),
          deadline: Date.parse(review.expiresAt),
        };
        const details = {
          handle: s.review.handle,
          request: review.request,
          purpose: review.purpose,
          expiresAt: review.expiresAt,
          subject: authority.accountId(),
        };
        if (action === "reviewCreate") return respond(action, details);
        if (action === "reviewWithdraw")
          return respond(action, { ...details, before });
        return respond(action, {
          ...details,
          before,
          evidenceCount: current.evidence?.length ?? 0,
        });
      }
      case "cancel":
      case "approve": {
        keys(data, ["handle"]);
        const pending = s.review;
        if (pending?.kind !== "memory" || pending.handle !== data.handle)
          return denied();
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
