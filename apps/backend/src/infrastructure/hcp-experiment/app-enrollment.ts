import { createHmac, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { denied } from "./policy";

export type EnrollmentAction = "enroll" | "block" | "unblock" | "disconnect";
export interface Enrollment {
  generation: string;
  clientId: string;
  enrollmentId: string | null;
  revision: number;
  status: "disconnected" | "enrolled" | "blocked";
}

// Only the private app composition has this binding. Its two registrations
// are fixed. A registration can have many successive, distinct enrollments.
export class AppBinding {
  readonly #key: Buffer;
  constructor(
    readonly id: string,
    credential: string,
    readonly checkOwner: () => void,
  ) {
    this.#key = createHmac("sha256", credential)
      .update("cr-app-v2:enrollment")
      .digest();
  }

  // The provider's append-only events are the enrollment record. Authenticate
  // just this private subset in the same database, without changing the
  // catalog on every transition. This cannot detect whole-store rollback.
  private history(db: DatabaseSync) {
    const generation = String(
      db.prepare("SELECT store_id FROM store_metadata").get().store_id,
    );
    const rows = db
      .prepare(
        "SELECT sequence,event_id,event FROM audit_events WHERE json_extract(event,'$.eventType')='app.enrollment' ORDER BY sequence",
      )
      .all();
    const mac = createHmac("sha256", this.#key)
      .update(JSON.stringify([this.id, generation, rows.length, rows]))
      .digest("hex");
    return { generation, rows, mac };
  }

  initialize(db: DatabaseSync) {
    db.prepare("INSERT INTO app_profile VALUES(1,?,?)").run(
      this.id,
      this.history(db).mac,
    );
  }

  read(db: DatabaseSync): Enrollment[] {
    const { generation, rows, mac } = this.history(db);
    const profile = db
      .prepare("SELECT profile_id,enrollment_mac FROM app_profile")
      .get();
    if (profile?.profile_id !== this.id || profile.enrollment_mac !== mac)
      throw new Error("App enrollment binding refused");
    const clients = ["a", "b"].map(
      (clientId): Enrollment => ({
        generation,
        clientId,
        enrollmentId: null,
        revision: 0,
        status: "disconnected",
      }),
    );
    for (const row of rows) {
      const { data } = JSON.parse(String(row.event));
      const current = clients.find((c) => c.clientId === data.clientId);
      if (!current || data.revision !== current.revision + 1)
        throw new Error("App enrollment history refused");
      current.status = data.status;
      current.enrollmentId = data.enrollmentId;
      current.revision = data.revision;
    }
    return clients;
  }

  next(
    db: DatabaseSync,
    expected: Enrollment,
    action: EnrollmentAction,
  ): Enrollment {
    const current = this.read(db).find(
      (c) => c.clientId === expected?.clientId,
    );
    if (
      !current ||
      current.generation !== expected.generation ||
      current.revision !== expected.revision ||
      current.status !== expected.status ||
      current.enrollmentId !== expected.enrollmentId
    )
      denied();
    const next = { ...current, revision: current.revision + 1 };
    if (action === "enroll" && current.status === "disconnected")
      return {
        ...next,
        status: "enrolled",
        enrollmentId: "urn:uuid:" + randomUUID(),
      };
    if (action === "disconnect" && current.status !== "disconnected")
      return { ...next, status: "disconnected" };
    if (action === "block" && current.status === "enrolled")
      return { ...next, status: "blocked" };
    if (action === "unblock" && current.status === "blocked")
      return { ...next, status: "enrolled" };
    return denied();
  }

  seal(db: DatabaseSync) {
    if (
      db
        .prepare("UPDATE app_profile SET enrollment_mac=? WHERE profile_id=?")
        .run(this.history(db).mac, this.id).changes !== 1
    )
      throw new Error("App enrollment update refused");
  }
}
