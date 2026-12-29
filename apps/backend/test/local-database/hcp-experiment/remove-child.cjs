// No server or assistant. The parent supplies a disposable fixture and an
// in-memory management witness on stdin. Only the reached boundary leaves it.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const {
  SyntheticExperiment,
} = require("../../../dist/infrastructure/hcp-experiment/store.js");
const { paths, config, human, point, id, now } = JSON.parse(
  fs.readFileSync(0, "utf8"),
);
let armed = false;
const store = SyntheticExperiment.open(paths, {
  logicalRemoval: true,
  pendingApproval: true,
  clock: () => now,
  fault(boundary) {
    if (!armed || boundary !== point) return;
    if (point === "before-authorized-commit") {
      const journal = fs.readFileSync(
        path.join(paths.root, "entries.sqlite-journal"),
      );
      if (journal.subarray(0, 8).toString("hex") !== "d9d505f920a163d7")
        throw Error("Expected spilled pages");
    }
    fs.writeSync(1, point);
    process.kill(process.pid, "SIGKILL");
  },
});
const authority = store.authorization(config, human);
const ticket = authority.reviewLogicalRemoval(human, id);
// Confine the page-spill hook to this throwaway process, as in process.cjs.
const exec = DatabaseSync.prototype.exec;
DatabaseSync.prototype.exec = function (sql) {
  if (sql === "BEGIN IMMEDIATE")
    exec.call(this, "PRAGMA cache_size=1; PRAGMA cache_spill=ON");
  return exec.call(this, sql);
};
armed = true;
authority.confirmLogicalRemoval(human, ticket);
throw Error("Expected interruption");
