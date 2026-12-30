// Test-only owned child. Secrets arrive over private IPC, never argv/env/stdout.
const fs = require("node:fs");
const realNow = Date.now;
let fixedTime, nextTime, armed, phase, resumeRead;
Date.now = () => {
  const now = fixedTime ?? realNow();
  if (nextTime !== undefined) {
    fixedTime = nextTime;
    nextTime = undefined;
  }
  return now;
};
const {
  AuthorizationRepository,
} = require("../../../dist/infrastructure/hcp-experiment/authority.js");
for (const name of [
  "approve",
  "decline",
  "approveConfirmation",
  "approveKeepBoth",
  "confirmEntry",
  "listGrants",
  "revoke",
  "relinquish",
  "replacePolicy",
  "protocolUpsert",
  "protocolConsume",
  "protocolDestroy",
  "protocolFind",
  "ownGrant",
  "prepareRead",
  "releaseRead",
  "commitWrite",
  "audit",
  "disclosures",
  "editClassification",
  "editPrincipalRule",
  "principalRule",
  "listPolicy",
  "setPolicy",
  "exportContext",
  "exportAudit",
  "previewImport",
  "applyImport",
  "reportSharing",
  "prepareNotification",
  "finishNotification",
  "reviewPersonWrite",
  "commitReviewedPersonWrite",
  "commitMutation",
  "managementEntry",
  "managementEntries",
]) {
  const original = AuthorizationRepository.prototype[name];
  AuthorizationRepository.prototype[name] = function (...args) {
    // Added C6 observation must not shadow an outer C4/C5 fault phase.
    if (
      [
        "reviewPersonWrite",
        "commitReviewedPersonWrite",
        "commitMutation",
        "managementEntry",
        "managementEntries",
      ].includes(name) &&
      armed?.operation !== name
    )
      return original.apply(this, args);
    const previous = phase;
    phase =
      name +
      (["protocolUpsert", "protocolFind", "protocolDestroy"].includes(name)
        ? ":" + args[0]
        : "");
    try {
      // After receipt in the HTTPS worker but before any repository default time.
      if (name === "finishNotification") fault("before-operation");
      const result = original.apply(this, args);
      if (
        armed?.point === "during-management-serialization" &&
        armed.operation === name &&
        result &&
        typeof result === "object"
      )
        Object.defineProperty(result, "toJSON", {
          value: () => {
            const previous = phase;
            phase = name;
            try {
              fault("during-management-serialization");
              return Array.isArray(result) ? [...result] : { ...result };
            } finally {
              phase = previous;
            }
          },
        });
      if (
        armed?.point === "during-management-serialization" &&
        armed.operation === name &&
        Array.isArray(result?.events)
      )
        Object.defineProperty(result.events, "toJSON", {
          value: () => {
            const previous = phase;
            phase = name;
            try {
              fault("during-management-serialization");
              return [...result.events];
            } finally {
              phase = previous;
            }
          },
        });
      if (name !== "prepareNotification" || result) fault("after-operation");
      return result;
    } finally {
      phase = previous;
    }
  };
}
// Advance time after a selected token binding, including the final lookup
// after an own-grant response has already been serialized.
const protocolBinding = AuthorizationRepository.prototype.protocolBinding;
AuthorizationRepository.prototype.protocolBinding = function (...args) {
  const result = protocolBinding.apply(this, args);
  if (phase === "protocolFind:AccessToken" || phase === "prepareRead")
    fault("after-binding");
  return result;
};
// Exercise the final HTML render boundary separately from result JSON serialization.
const replace = String.prototype.replace;
String.prototype.replace = function (...args) {
  const result = replace.apply(this, args);
  if (
    armed?.point === "during-management-page-render" &&
    String(this) === (armed.title ?? "Import recorded")
  ) {
    const previous = phase;
    phase = armed.operation;
    try {
      fault("during-management-page-render");
    } finally {
      phase = previous;
    }
  }
  return result;
};
const prepareRead = AuthorizationRepository.prototype.prepareRead;
AuthorizationRepository.prototype.prepareRead = function (...args) {
  const ticket = prepareRead.apply(this, args);
  if (armed?.point === "after-preparation" && armed.action === "yield") {
    armed = undefined;
    fs.writeSync(1, JSON.stringify({ boundary: "after-preparation" }) + "\n");
    return new Promise((resolve) => {
      resumeRead = () => resolve(ticket);
    });
  }
  return ticket;
};
const commitWrite = AuthorizationRepository.prototype.commitWrite;
AuthorizationRepository.prototype.commitWrite = function (...args) {
  const ticket = commitWrite.apply(this, args);
  if (armed?.point === "after-write-preparation" && armed.action === "yield") {
    armed = undefined;
    fs.writeSync(
      1,
      JSON.stringify({ boundary: "after-write-preparation" }) + "\n",
    );
    return new Promise((resolve) => {
      resumeRead = () => resolve(ticket);
    });
  }
  return ticket;
};
const {
  createSyntheticAuthorization,
} = require("../../../dist/composition/hcp-authorization.js");
let server;
const {
  SyntheticExperiment,
} = require("../../../dist/infrastructure/hcp-experiment/store.js");
const openStore = SyntheticExperiment.open;
let sourceFaults = false;
SyntheticExperiment.open = function (paths, options) {
  return openStore.call(
    this,
    paths,
    sourceFaults ? { ...options, clock: Date.now, fault } : options,
  );
};
let uncertainCommit;
const { DatabaseSync } = require("node:sqlite");
const nativeExec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  // Observe the transaction after deferred grant endings have actually run.
  if (
    sql === "COMMIT" &&
    phase === "revoke" &&
    armed?.point === "before-revocation-commit" &&
    this.prepare(
      `SELECT 1 FROM revocation_outbox o JOIN grants g ON g.id=o.grant_id
      JOIN audit_events a ON json_extract(a.event,'$.grantId')=g.id
      WHERE g.status='revoked' AND o.state='pending' AND json_extract(a.event,'$.eventType')='grant.revoked'`,
    ).get()
  )
    fault("before-revocation-commit");
  if (
    sql === "ROLLBACK" &&
    armed?.point === "before-rollback" &&
    this.prepare("SELECT 1 FROM revocation_outbox WHERE state='pending'").get()
  )
    fault("before-rollback");
  const result = nativeExec.call(this, sql);
  if (sql === "COMMIT" && uncertainCommit) {
    if (uncertainCommit.now !== undefined) fixedTime = uncertainCommit.now;
    armed = uncertainCommit.nextFault;
    uncertainCommit = undefined;
    throw new Error("Synthetic indeterminate native COMMIT acknowledgement");
  }
  return result;
};
function fault(point) {
  if (
    !armed ||
    armed.point !== point ||
    (armed.operation && armed.operation !== phase)
  )
    return;
  if (armed.skip > 0) {
    armed.skip--;
    return;
  }
  const action = armed;
  armed = undefined;
  if (action.action === "uncertain-commit") {
    uncertainCommit = action;
    return;
  }
  if (["replace-data", "remove-data"].includes(action.action)) {
    fs.renameSync(action.path, action.path + ".old");
    if (action.action === "replace-data")
      fs.copyFileSync(action.path + ".old", action.path);
    return;
  }
  if (action.action === "advance") {
    fixedTime = action.now;
    nextTime = action.nextNow;
    if (action.nextFault) armed = action.nextFault;
    return;
  }
  if (action.action === "throw")
    throw new Error("Injected C2 persistence failure");
  fs.writeSync(1, JSON.stringify({ boundary: point }) + "\n");
  if (action.action === "observe") return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
// Observe the complete protected MCP envelope, not just its inner HCP object.
const stringify = JSON.stringify;
JSON.stringify = function (value, ...args) {
  const bytes = stringify.call(JSON, value, ...args);
  if (value?.type === "https://hcp.example/problems/idempotency-unresolved") {
    const previous = phase;
    phase = "commitWrite";
    try {
      fault("during-unresolved-serialization");
    } finally {
      phase = previous;
    }
  }
  if (value?.type === "https://hcp.example/problems/idempotency-conflict") {
    const previous = phase;
    phase = "commitWrite";
    try {
      fault("during-conflict-serialization");
    } finally {
      phase = previous;
    }
  }
  if (
    value?.jsonrpc === "2.0" &&
    value.result?.structuredContent &&
    !value.result.isError
  ) {
    if (phase !== "releaseRead")
      throw new Error("MCP success serialized outside release");
    fault("during-mcp-serialization");
  }
  return bytes;
};
const responseEnd = require("node:http").ServerResponse.prototype.end;
require("node:http").ServerResponse.prototype.end = function (bytes, ...args) {
  if (typeof bytes === "string" && bytes.startsWith('{"jsonrpc":"2.0"')) {
    const envelope = JSON.parse(bytes);
    if (
      envelope.result?.structuredContent &&
      !envelope.result.isError &&
      phase !== "releaseRead"
    )
      throw new Error("MCP handoff outside synchronous release");
  }
  return responseEnd.call(this, bytes, ...args);
};
process.on("message", async ({ id, command, value }) => {
  try {
    let result = {};
    if (command === "start") {
      fixedTime = value.now;
      armed = value.barrier;
      sourceFaults = !!value.options.source;
      server = sourceFaults
        ? await require("../../../dist/infrastructure/hcp-experiment/source.js").serveSource(
            value.paths.sandbox,
          )
        : await createSyntheticAuthorization(value.paths, {
            ...value.options,
            ...(value.options.approveFixtures
              ? {
                  initialize: (bootstrap) => {
                    const reviewed = bootstrap.review(
                      value.options.humanCredential,
                    );
                    if (
                      !reviewed.fixtures.length ||
                      !reviewed.notice.includes("synthetic")
                    )
                      throw new Error("Unreviewed fixtures");
                    bootstrap.approve(
                      value.options.humanCredential,
                      reviewed.reviewId,
                      reviewed.digest,
                    );
                  },
                }
              : {}),
            clock: Date.now,
            fault,
          });
      result = { issuer: server.issuer };
    } else if (command === "arm") armed = value;
    else if (command === "resume") {
      const resume = resumeRead;
      resumeRead = undefined;
      if (!resume) throw new Error("No paused read");
      resume();
    } else if (command === "clock") fixedTime = value;
    else if (command === "close") await server.close();
    else throw new Error("Unknown fixture command");
    process.send({ id, ok: true, result }, () => {
      if (command === "close") process.disconnect();
    });
  } catch (error) {
    // Never forward messages, stacks, addresses or credentials over IPC.
    const code = command === "start" && error?.code === "EADDRINUSE"
      ? "EADDRINUSE" : undefined;
    process.send({ id, ok: false, code });
  }
});
