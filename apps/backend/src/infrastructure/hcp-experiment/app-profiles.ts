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
import { AppBinding } from "./app-enrollment";
import { BOOTSTRAP_NOTICE, hash } from "./authority";
import type { Management, ProfileReview } from "./app-contract";
import { createFile, driver } from "./ownership";
import { createSchema, validateSchema } from "./schema";
import { SyntheticExperiment, type ProfileIdentity } from "./store";
import {
  GENERAL_PROFILE,
  validateFixtures,
  type SyntheticFixture,
} from "./fixtures";
import { PURPOSES, invalid, denied, keys } from "./policy";

export type Sample =
  | { id: "marina" | "rowan"; label: string; preference: string; work: string }
  | { id: "empty"; label: string };
type Selection = {
  name: string;
  identity: ProfileIdentity;
  credential: string;
};
type Answer = (question: string) => Promise<string>;

export const APP_DIRECTORY = ".cr-dev-demo-v2";
const CATALOG = 0x43525032;
const builtin = new Map<string, string>([
  ["empty", "Empty"],
  ["marina", "Marina"],
  ["rowan", "Rowan"],
]);
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const TABLES = [
  "CREATE TABLE profiles (alias TEXT PRIMARY KEY, label TEXT NOT NULL UNIQUE, root TEXT NOT NULL, initialized INTEGER NOT NULL, selection TEXT CHECK(selection IS NULL OR json_valid(selection)), CHECK(initialized=(selection IS NOT NULL))) STRICT",
  "CREATE TABLE inventory (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL) STRICT",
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

function checkLabel(label: string) {
  if (
    typeof label !== "string" ||
    !label ||
    label.trim() !== label ||
    label.length > 80 ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(label)
  )
    refuse();
}

function checkSelection(id: string, value: string): Selection {
  const s = JSON.parse(value);
  if (
    typeof s?.name !== "string" ||
    !s.name.startsWith(id + "-") ||
    !uuid.test(s.name.slice(id.length + 1)) ||
    s.identity?.profile !== id ||
    typeof s.credential !== "string" ||
    !/^[\w-]{43}$/.test(s.credential)
  )
    refuse();
  return s;
}

// The catalog holds only private selection and identity metadata, never memories.
// Its exclusive SQLite lock spans review, serving and shutdown, across profiles.
function catalog(checkout: string, allowCreate: boolean) {
  const root = path.join(checkout, APP_DIRECTORY);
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
      if (!allowCreate) refuse("incomplete");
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
      for (const [id, label] of builtin)
        db.prepare("INSERT INTO profiles VALUES(?,?,?,0,NULL)").run(
          id,
          label,
          root,
        );
    }
    validateSchema(db, CATALOG, TABLES);
    const rows = () =>
      db.prepare("SELECT * FROM profiles ORDER BY alias").all();
    // Detect a lost or spliced row, even if all three builtins still exist.
    // Only initial creation and explicit publication may update this digest.
    const inventory = rows();
    const digest = hash(JSON.stringify(inventory));
    if (fresh) db.prepare("INSERT INTO inventory VALUES(1,?)").run(digest);
    if (db.prepare("SELECT digest FROM inventory").get()?.digest !== digest)
      refuse();
    const profiles = new Map<
      string,
      { label: string; selection: Selection | null }
    >();
    for (const row of inventory) {
      const id = String(row.alias),
        label = String(row.label);
      checkLabel(label);
      if (
        row.root !== root ||
        (builtin.has(id)
          ? builtin.get(id) !== label
          : !uuid.test(id) || !row.selection)
      )
        refuse();
      profiles.set(id, {
        label,
        selection:
          row.selection === null
            ? null
            : checkSelection(id, String(row.selection)),
      });
    }
    for (const id of builtin.keys()) if (!profiles.has(id)) refuse();
    db.exec("COMMIT");
    syncDirectory(owner);
    checkOwner();
    return {
      root,
      checkOwner,
      read(id: string) {
        checkOwner();
        return profiles.get(id) ?? refuse();
      },
      list() {
        checkOwner();
        return Array.from(profiles, ([id, { label }]) => ({ id, label }));
      },
      publish(id: string, label: string, selection: Selection) {
        checkOwner();
        const json = JSON.stringify(selection);
        checkSelection(id, json);
        db.exec("BEGIN EXCLUSIVE");
        try {
          if (builtin.has(id)) {
            if (
              db
                .prepare(
                  "UPDATE profiles SET initialized=1,selection=? WHERE alias=?",
                )
                .run(json, id).changes !== 1
            )
              refuse();
          } else {
            db.prepare("INSERT INTO profiles VALUES(?,?,?,1,?)").run(
              id,
              label,
              root,
              json,
            );
          }
          if (
            db
              .prepare("UPDATE inventory SET digest=?")
              .run(hash(JSON.stringify(rows()))).changes !== 1
          )
            refuse();
          checkOwner();
          db.exec("COMMIT");
        } catch (error) {
          if (db.isTransaction) db.exec("ROLLBACK");
          throw error;
        }
        checkOwner();
        profiles.set(id, { label, selection });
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

type Seed = Exclude<Sample, { id: "empty" }>;
function statements(sample: Seed): SyntheticFixture[] {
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

// Internal storage entry points. A new blank profile receives its ID here.
// A lookup by ID can never create a missing profile.
export async function createBlankProfile(checkout: string, label: string) {
  checkLabel(label);
  return startProfile(checkout, { id: randomUUID(), newLabel: label });
}

export async function openProfile(
  checkout: string,
  sample: Sample | string,
  answer: Answer,
  reset = false,
) {
  if (typeof sample === "string") {
    if (!uuid.test(sample) || reset) refuse();
    return startProfile(checkout, { id: sample });
  }
  if (!builtin.has(sample.id) || builtin.get(sample.id) !== sample.label)
    refuse();
  if (sample.id === "empty") {
    if (reset) refuse();
    return startProfile(checkout, { id: sample.id });
  }
  if (typeof sample.preference !== "string" || typeof sample.work !== "string")
    refuse();
  return startProfile(checkout, { id: sample.id, seed: sample, answer, reset });
}

async function startProfile(
  checkout: string,
  {
    id,
    newLabel,
    seed,
    answer,
    reset,
  }: {
    id: string;
    newLabel?: string;
    seed?: Seed;
    answer?: Answer;
    reset?: boolean;
  },
) {
  const registry = catalog(checkout, builtin.has(id) || newLabel !== undefined);
  let previous: SyntheticExperiment | undefined, staged: Generation | undefined;
  try {
    if (newLabel && taken(registry, newLabel)) refuse();
    const entry = newLabel
      ? { label: newLabel, selection: null }
      : registry.read(id);
    const { label, selection } = entry;
    if (reset) {
      if (!selection) refuse("missing-sample");
      previous = reopen(registry, id, selection);
      if (
        (await answer(
          "Reset " +
            label +
            "? This replaces the selected sample, edits, Activity and credentials. The previous copy stays inactive on disk. Type reset " +
            id +
            " to continue.",
        )) !==
        "reset " + id
      )
        refuse("cancelled");
    }
    staged = prepare(
      registry,
      id,
      label,
      reset ? null : selection,
      seed ? statements(seed) : null,
    );
    if (staged.review) {
      const { notice, fixtures } = staged.review;
      const prompt = [
        "Initialize " + label + " with these fictional memories?",
        notice,
        JSON.stringify(fixtures, null, 2),
        "Type approve within five minutes to use this exact sample. Anything else cancels.",
      ].join("\n");
      if ((await answer(prompt)) !== "approve") refuse("cancelled");
    }
    staged.finish();
    if (
      previous &&
      JSON.stringify(
        previous.profileIdentity(configuration, selection.credential),
      ) !== JSON.stringify(selection.identity)
    )
      refuse();
    staged.publish();
    previous?.close();
    return serve(registry, staged);
  } catch (error) {
    try {
      staged?.store.close();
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

type Catalog = ReturnType<typeof catalog>;
type Generation = ReturnType<typeof prepare>;

// The issuer is stable for reopens and independent of the browser origin.
// Provisioning keys and A/B registrations conveys no client access.
const configuration = controlledConfiguration(9443);
function paths(registry: Catalog, name: string) {
  return { sandbox: registry.root, root: path.join(registry.root, name) };
}
function taken(registry: Catalog, label: string) {
  const normalized = (value: string) => value.normalize("NFKC").toLowerCase();
  return registry.list().some((p) => normalized(p.label) === normalized(label));
}
function reopen(registry: Catalog, id: string, selection: Selection) {
  return SyntheticExperiment.openProfile(
    paths(registry, selection.name),
    selection.identity,
    configuration,
    selection.credential,
    new AppBinding(id, selection.credential, registry.checkOwner),
  );
}

// CLI and in-app approval share the same admission, bootstrap and publication.
// Failed or interrupted new generations remain unselected on disk.
function prepare(
  registry: Catalog,
  id: string,
  label: string,
  existing: Selection | null,
  fixtures: SyntheticFixture[] | null,
) {
  registry.checkOwner();
  const name = existing?.name ?? id + "-" + randomUUID();
  const credential =
    existing?.credential ?? randomBytes(32).toString("base64url");
  const store = existing
    ? reopen(registry, id, existing)
    : SyntheticExperiment.createProfile(
        paths(registry, name),
        fixtures,
        new AppBinding(id, credential, registry.checkOwner),
      );
  try {
    const authority = store.authorization(configuration, credential);
    const review =
      !existing && fixtures ? authority.reviewBootstrap(credential) : undefined;
    let selection = existing;
    return {
      id,
      label,
      store,
      authority,
      review,
      finish() {
        if (review)
          authority.approveBootstrap(
            credential,
            review.reviewId,
            review.digest,
          );
        if (!authority.entryReadEnabled()) refuse();
        if (!existing)
          selection = {
            name,
            identity: store.profileIdentity(configuration, credential),
            credential,
          };
      },
      publish() {
        if (
          !selection ||
          JSON.stringify(store.profileIdentity(configuration, credential)) !==
            JSON.stringify(selection.identity)
        )
          refuse();
        if (!existing) registry.publish(id, label, selection);
      },
      login(deadline?: number) {
        const guest = authority.beginBrowserSession();
        return authority.loginBrowser(
          guest.token,
          guest.csrf,
          credential,
          deadline,
        );
      },
      retire() {
        authority.endPreviousAppRun(credential);
        store.close();
      },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}

function serve(registry: Catalog, current: Generation) {
  let closed = false,
    failed = false;
  function check() {
    if (closed || failed) refuse();
    registry.checkOwner();
    current.authority.assertServing();
  }
  function reviewSwitch(
    choice: Management["reviewProfile"][0],
    samples: readonly Sample[],
  ) {
    check();
    const source = current;
    keys(choice, ["id", "label"]);
    let id: string,
      label: string,
      existing: Selection | null = null,
      fixtures: SyntheticFixture[] | null = null;
    if ("label" in choice) {
      if ("id" in choice) invalid();
      label = choice.label;
      try {
        checkLabel(label);
      } catch {
        invalid();
      }
      if (taken(registry, label)) invalid();
      id = randomUUID();
    } else {
      id = choice.id;
      if (id === current.id || !registry.list().some((p) => p.id === id))
        invalid();
      const entry = registry.read(id);
      label = entry.label;
      existing = entry.selection;
      if (!existing && id !== "empty") {
        const seed = samples.find((s) => s.id === id);
        if (!seed || seed.id === "empty" || seed.label !== label) refuse();
        fixtures = validateFixtures(statements(seed as Seed));
      }
    }
    // No file creation, provider startup, or authority changes on review.
    const details: Omit<ProfileReview, "handle" | "expiresAt"> = {
      label,
      current: source.label,
      kind: existing ? "existing" : fixtures ? "sample" : "blank",
      ...(fixtures ? { sample: { notice: BOOTSTRAP_NOTICE, fixtures } } : {}),
    };
    const digest = fixtures && hash(JSON.stringify(fixtures));
    return {
      details,
      activate(verify: () => void, checkTime: () => void) {
        check();
        if (source !== current) denied();
        let next: Generation | undefined;
        try {
          next = prepare(registry, id, label, existing, fixtures);
          if (
            fixtures &&
            (next.review?.notice !== BOOTSTRAP_NOTICE ||
              next.review.digest !== digest ||
              hash(JSON.stringify(next.review.fixtures)) !== digest)
          )
            refuse();
          verify();
          next.finish();
          verify();
        } catch {
          next?.store.close();
          check();
          // A refused destination is never reset or replaced. Source remains live.
          denied();
        }
        // From this point any interruption requires a fresh, verified reopen.
        // The exclusive catalog lock spans both stores and is held until close.
        failed = true;
        try {
          source.retire();
          checkTime();
          next.publish();
          next.authority.assertServing();
          current = next;
          failed = false;
        } catch {
          next.store.close();
          source.store.close();
          refuse();
        }
      },
    };
  }
  return {
    get id() {
      return current.id;
    },
    get label() {
      return current.label;
    },
    get authority() {
      return current.authority;
    },
    check,
    reviewSwitch,
    profiles() {
      check();
      return registry.list();
    },
    login(deadline?: number) {
      check();
      return current.login(deadline);
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        current.store.close();
      } finally {
        registry.close();
      }
    },
  };
}
export type AppProfile = Awaited<ReturnType<typeof openProfile>>;
