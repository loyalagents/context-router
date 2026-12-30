// Opt-in operator controls for one synthetic exercise. No client-provided
// identifiers, prompts, codes, tool arguments or result text enter the log.
export const trialPreference =
  "Give two numbered steps and finish with a lighthouse example labeled Beacon 27.";
const sequence = ["connect", "preference", "work", "preference"];
const events = ["approved", "read", "scope", "revoked", "preference-revoked"];
const before = [0, 1, 2, 4, 5];
const check = (ok) => {
  if (!ok) throw Error("Supervised demo stopped");
};

function verifyProfile(v) {
  check(
    v.id === "marina" &&
      v.allowed &&
      v.policy === "shareable" &&
      v.preference === trialPreference,
  );
}

export function preflight(store) {
  const sample = store.sample("marina");
  verifyProfile({ id: "marina", ...sample });
  for (const { id } of store.profiles) check(store.history(id).length === 0);
}

// Only the server can create a peer, after the native relay check. The MCP
// parser owns framing, per-socket request IDs and argument validation.
export function supervise({
  control,
  report,
  clock,
  view,
  displayed,
  verifyHistory,
  validateProfile = verifyProfile,
  verifying,
  stop,
}) {
  const peers = new Set();
  let owner,
    permission,
    eligible,
    earlyRevision,
    earlyVerified = false,
    revocationConfirmed = false,
    armed = false,
    ended = false,
    complete = false;
  let calls = 0,
    replies = 0,
    started = clock(),
    last = started;
  function time(now = clock()) {
    const limit = calls || armed ? 720000 : 600000;
    for (const k of ["wall", "elapsed"])
      check(now[k] >= last[k] && now[k] - started[k] < limit);
    last = now;
  }
  function abort() {
    if (ended) return;
    ended = true;
    stop(true);
  }
  function observe(v) {
    check(!ended);
    validateProfile(v);
    time();
    const n = v.history.length;
    if (earlyRevision) {
      check(
        v.revision === earlyRevision &&
          v.state === "locked" &&
          n === calls + 1 &&
          v.history.every(
            (e, i) =>
              e.permission === permission &&
              e.type === (i === calls ? "revoked" : events[i]),
          ),
      );
      return;
    }
    // Only local approval and local revocation can advance the timeline
    // between tool calls. They are never inferred from the number of replies.
    const allowed = [[0], [0, 1], [2], [3, 4], [5]][calls];
    check(allowed.includes(n));
    const state =
      n === 0 && calls === 1 ? "pending" : n > 0 && n < 4 ? "active" : "locked";
    check(v.state === state);
    // Dashboard approval and revoke may both commit between heartbeats.
    // Bind the request at pairing. In the standalone UI v.id is a profile.
    if (state === "pending" && v.pendingPermission !== undefined) {
      check(
        v.pendingPermission &&
          (!permission || permission === v.pendingPermission),
      );
      permission = v.pendingPermission;
    }
    if (n) permission ??= v.history[0].permission;
    check(
      v.history.every(
        (e, i) => e.type === events[i] && e.permission === permission,
      ),
    );
  }
  function checkpoint() {
    const v = view();
    observe(v);
    check(v.history.length === before[calls] && displayed(v));
  }
  function command(bytes) {
    try {
      if (earlyRevision) {
        // The socket is retired. A racing step number cannot restart the demo.
        if (bytes.toString() === "x\n") stop(false);
        return;
      }
      check(
        !armed &&
          (calls !== 3 || revocationConfirmed) &&
          replies === calls &&
          bytes.toString() === (calls === 4 ? "x" : String(calls + 1)) + "\n",
      );
      checkpoint();
      check(!verifying());
      for (const p of peers)
        check(
          p.listed &&
            !p.pending &&
            !p.partial &&
            !p.socket.readableLength &&
            !p.socket.writableLength,
        );
      if (calls === 4) {
        ended = true;
        complete = true;
        stop(false);
        return;
      }
      if (!calls) {
        // A late discovery must not take an arm already issued to another set.
        eligible = new Set(peers);
        check(eligible.size > 0);
        started = last;
      }
      armed = true;
      report("ARMED " + (calls + 1));
    } catch {
      abort();
    }
  }
  control.on("data", command);
  for (const event of ["end", "close", "error"]) control.once(event, abort);
  return {
    observe,
    abort,
    // Called synchronously only after the local binding committed a revoke.
    // Once the work check was admitted, retain the normal denial proof.
    revoked() {
      check(!ended && !earlyRevision);
      if (calls === 3) return false;
      const v = view();
      check((calls === 1 || calls === 2) && permission && v.revision);
      armed = false;
      earlyRevision = v.revision;
      observe(v);
      verifyHistory(v.id, v.history);
      return true;
    },
    get endedEarly() {
      return !!earlyRevision;
    },
    // Only a completed screen heartbeat can confirm the local decision.
    // An operator command can neither create this evidence nor queue a call.
    rendered(v) {
      check(!ended);
      if (earlyRevision) {
        // An older heartbeat may still be returning from the browser.
        if (v.revision !== earlyRevision || earlyVerified) return;
        observe(v);
        check(displayed(v));
        verifyHistory(v.id, v.history);
        earlyVerified = true;
        report("EARLY REVOKE VERIFIED");
        return;
      }
      if (
        revocationConfirmed ||
        calls !== 3 ||
        replies !== 3 ||
        v.history.length !== 4
      )
        return;
      observe(v);
      check(
        !armed && peers.has(owner) && !owner.socket.destroyed && displayed(v),
      );
      verifyHistory(v.id, v.history);
      revocationConfirmed = true;
      report("REVOCATION CONFIRMED");
    },
    checkApproval(now) {
      // ProfileAccess has already matched the pending code, peer and
      // revision. Check the same clock sample used for its durable event.
      check(
        !ended &&
          !earlyRevision &&
          !armed &&
          calls === 1 &&
          replies === 1 &&
          peers.has(owner) &&
          !owner.socket.destroyed,
      );
      time(now);
    },
    attach(socket) {
      check(!ended && !earlyRevision);
      const p = { socket, pending: 0, partial: false, listed: false };
      peers.add(p);
      report("VERIFIED");
      return {
        list(tools) {
          check(
            tools.map((t) => t.name).join(",") ===
              "request_demo_access,read_demo_preference,check_demo_work" &&
              tools.every(
                (t) =>
                  t.inputSchema.type === "object" &&
                  t.inputSchema.additionalProperties === false &&
                  !Object.keys(t.inputSchema.properties).length,
              ),
          );
        },
        partial(value) {
          p.partial = value;
        },
        admit(kind) {
          check(
            armed &&
              sequence[calls] === kind &&
              p.listed &&
              (owner ? owner === p : eligible.has(p)),
          );
          checkpoint();
          owner = p;
          eligible = undefined;
          armed = false;
          calls++;
          report("REQUEST " + calls);
        },
        outcome(error) {
          check(
            error === [undefined, undefined, "scope", "revoked"][calls - 1],
          );
          observe(view());
        },
        writing(method) {
          const step = method === "tools/call" ? calls : 0;
          p.pending++;
          // protocol.reply creates this callback for the exact ID being
          // written. A local write does not establish host receipt.
          return (err) => {
            if (ended || earlyRevision) return;
            p.pending--;
            if (err || !peers.has(p)) return abort();
            if (method === "tools/list" && !p.listed) {
              p.listed = true;
              report("DISCOVERED 3");
            }
            if (step) {
              if (step !== replies + 1) return abort();
              replies++;
              report("REPLY " + step + (step > 2 ? " DENIED" : " OK"));
            }
          };
        },
        detach(reason) {
          peers.delete(p);
          if (ended || earlyRevision) return;
          if (
            owner === p ||
            reason !== "end" ||
            !p.listed ||
            p.pending ||
            p.partial
          )
            return abort();
          // Only an orderly EOF from a discovery-only peer is tolerated.
          if (![...peers].some((other) => other.listed)) return abort();
          report("DISCOVERY CLOSED");
          if (eligible?.delete(p) && !eligible.size) abort();
        },
      };
    },
    close() {
      ended = true;
      control.off("data", command);
      for (const event of ["end", "close", "error"]) control.off(event, abort);
      control.pause?.();
      return { calls, replies, complete, revocationConfirmed };
    },
  };
}
