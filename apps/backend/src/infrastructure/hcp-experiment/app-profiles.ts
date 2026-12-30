/** Private development composition. Only a reviewed sample or an empty
 * profile can enter the same application store. Never serves client routes. */
import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import {
  ancestry,
  assertRoot,
  exists,
  missing,
  privateRoot,
  regular,
  samePin,
  syncDirectory,
} from "../filesystem/private-files";
import { inspectJournal } from "../storage/sqlite/sqlite-files";
import { controlledConfiguration } from "./controlled-configuration";
import { createFile, driver } from "./ownership";
import { createSchema, validateSchema } from "./schema";
import { SyntheticExperiment, type ProfileIdentity } from "./store";
import { GENERAL_PROFILE, type SyntheticFixture } from "./fixtures";
import { PURPOSES } from "./policy";

export type Sample =
  | { id: "marina" | "rowan"; label: string; preference: string; work: string }
  | { id: "empty"; label: string };
type Selection = {
  name: string;
  identity: ProfileIdentity;
  credential: string;
};
type Answer = (question: string) => Promise<string>;

const CATALOG = 0x43525031;
const TABLES = [
  "CREATE TABLE profiles (alias TEXT PRIMARY KEY, root TEXT NOT NULL, initialized INTEGER NOT NULL, selection TEXT CHECK(selection IS NULL OR json_valid(selection)), CHECK(initialized=(selection IS NOT NULL))) STRICT",
];
const active = new Set<string>();
export class ProfileStartError extends Error {
  constructor(
    readonly reason:
      | "busy"
      | "checkout"
      | "incomplete"
      | "missing-sample"
      | "cancelled"
      | "refused",
  ) {
    super("Synthetic profile refused");
  }
}
const refuse = (reason: ProfileStartError["reason"] = "refused"): never => {
  throw new ProfileStartError(reason);
};

// The catalog holds only private selection and identity metadata, never memories.
// Its exclusive SQLite lock spans review, serving and shutdown, across profiles.
function catalog(checkout: string) {
  const root = path.join(checkout, ".cr-dev-demo");
  if (active.has(root)) refuse("busy");
  active.add(root);
  let db: ReturnType<typeof driver> | undefined;
  try {
    let parent: ReturnType<typeof ancestry>;
    try {
      parent = ancestry(checkout);
    } catch {
      refuse("checkout");
    }
    const fresh = !exists(root);
    if (fresh) {
      if (fs.lstatSync(checkout).uid !== process.getuid()) refuse("checkout");
      fs.mkdirSync(root, { mode: 0o700 });
      syncDirectory(parent);
    }
    const owner = privateRoot(root);
    const file = path.join(root, "profiles.sqlite");
    let pin: ReturnType<typeof createFile>;
    try {
      pin = fresh ? createFile(file) : regular(file);
    } catch (error) {
      if (!fresh && missing(error)) refuse("incomplete");
      throw error;
    }
    let lost = false;
    function checkOwner() {
      if (lost) refuse();
      try {
        assertRoot(owner);
        if (
          !samePin(regular(file), pin) ||
          exists(file + "-wal") ||
          exists(file + "-shm")
        )
          refuse();
      } catch (error) {
        lost = true;
        throw error;
      }
    }
    checkOwner();
    inspectJournal(file + "-journal");
    try {
      db = driver(file);
      db.exec("PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE");
    } catch (error) {
      if ((error as { errcode?: number })?.errcode === 5) refuse("busy"); // SQLITE_BUSY
      throw error;
    }
    if (fresh) {
      createSchema(db, CATALOG, TABLES);
      for (const id of ["empty", "marina", "rowan"])
        db.prepare("INSERT INTO profiles VALUES(?,?,0,NULL)").run(id, root);
    }
    validateSchema(db, CATALOG, TABLES);
    const rows = db
      .prepare("SELECT alias,root FROM profiles ORDER BY alias")
      .all();
    if (
      rows.map((r) => r.alias).join() !== "empty,marina,rowan" ||
      rows.some((r) => r.root !== root)
    )
      refuse();
    db.exec("COMMIT");
    syncDirectory(owner);
    checkOwner();
    return {
      root,
      checkOwner,
      read(alias: Sample["id"]): Selection | null {
        const value = db
          .prepare("SELECT selection FROM profiles WHERE alias=?")
          .get(alias)?.selection;
        if (value === null) return null;
        const selection = JSON.parse(String(value));
        if (
          typeof selection?.name !== "string" ||
          !selection.name.startsWith(alias + "-") ||
          !/^(marina|rowan|empty)-[0-9a-f-]{36}$/.test(selection.name) ||
          typeof selection.credential !== "string" ||
          !/^[\w-]{43}$/.test(selection.credential)
        )
          refuse();
        return selection;
      },
      publish(alias: Sample["id"], selection: Selection) {
        checkOwner();
        if (
          db
            .prepare(
              "UPDATE profiles SET initialized=1,selection=? WHERE alias=?",
            )
            .run(JSON.stringify(selection), alias).changes !== 1
        )
          refuse();
        checkOwner();
      },
      close() {
        db.close();
        active.delete(root);
      },
    };
  } catch (error) {
    db?.close();
    active.delete(root);
    throw error;
  }
}

function statements(sample: Sample): SyntheticFixture[] | null {
  if (sample.id === "empty") return null;
  return [
    ["general_preferences", sample.preference],
    ["work_context", sample.work],
  ].map(([category, value], index) => ({
    status: "active",
    classification: { categories: [category] },
    versions: [
      {
        content: { profile: GENERAL_PROFILE, value, language: "en" },
        assertion: { declarationType: "person-declared" },
        evidence: [],
        usePolicy: {
          rules: { principal: { permittedPurposes: [PURPOSES[index].code] } },
        },
      },
    ],
  }));
}

export async function openProfile(
  checkout: string,
  sample: Sample,
  answer: Answer,
  reset = false,
) {
  if (
    !["marina", "rowan", "empty"].includes(sample.id) ||
    (reset && sample.id === "empty")
  )
    refuse();
  const registry = catalog(checkout);
  // The issuer is stable for reopens and independent of the browser origin.
  // P1 exposes no protocol listener, including for the inert A/B registrations.
  const configuration = controlledConfiguration(9443);
  const paths = (name: string) => ({
    sandbox: registry.root,
    root: path.join(registry.root, name),
  });
  let previous: SyntheticExperiment | undefined,
    store: SyntheticExperiment | undefined;
  try {
    let selection = registry.read(sample.id);
    if (selection)
      previous = SyntheticExperiment.openProfile(
        paths(selection.name),
        selection.identity,
        configuration,
        selection.credential,
      );
    if (reset && !previous) refuse("missing-sample");
    if (
      reset &&
      (await answer(
        "Reset " +
          sample.label +
          "? This replaces the selected sample, edits, Activity and credentials. The previous copy stays inactive on disk. Type reset " +
          sample.id +
          " to continue.",
      )) !==
        "reset " + sample.id
    )
      refuse("cancelled");
    if (!selection || reset) {
      const name = sample.id + "-" + randomUUID();
      const credential = randomBytes(32).toString("base64url");
      registry.checkOwner();
      store = SyntheticExperiment.createProfile(
        paths(name),
        statements(sample),
      );
      const authority = store.authorization(configuration, credential);
      if (sample.id !== "empty") {
        const review = authority.reviewBootstrap(credential);
        const prompt = [
          "Initialize " + sample.label + " with these fictional memories?",
          review.notice,
          JSON.stringify(review.fixtures, null, 2),
          "Type approve within five minutes to use this exact sample. Anything else cancels.",
        ].join("\n");
        if ((await answer(prompt)) !== "approve") refuse("cancelled");
        authority.approveBootstrap(credential, review.reviewId, review.digest);
      }
      if (!authority.entryReadEnabled()) refuse();
      // If interrupted before activation the old pointer wins. Incomplete and
      // retired generations stay unselectable, with no automatic repair.
      if (previous)
        previous.profileIdentity(configuration, selection.credential);
      selection = {
        name,
        identity: store.profileIdentity(configuration, credential),
        credential,
      };
      registry.publish(sample.id, selection);
      previous?.close();
    } else store = previous;
    const human = selection.credential;
    const authority = store.authorization(configuration, human);
    let closed = false;
    return {
      label: sample.label,
      authority,
      check() {
        registry.checkOwner();
        authority.assertServing();
      },
      login() {
        registry.checkOwner();
        const guest = authority.beginBrowserSession();
        return authority.loginBrowser(guest.token, guest.csrf, human);
      },
      close() {
        if (closed) return;
        closed = true;
        try {
          store.close();
        } finally {
          registry.close();
        }
      },
    };
  } catch (error) {
    try {
      store?.close();
    } finally {
      try {
        previous?.close();
      } finally {
        registry.close();
      }
    }
    throw error;
  }
}
export type AppProfile = Awaited<ReturnType<typeof openProfile>>;
