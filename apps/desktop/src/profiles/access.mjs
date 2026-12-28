import { randomBytes, randomUUID } from "node:crypto";

import { policies, validText } from "./memory.mjs";

const deny = (error) => ({ error });
const locked = () => deny("locked");
const lifetime = 15 * 60_000;
function valid(t, start, ms) {
  return ["wall", "elapsed"].every(
    (k) =>
      Number.isSafeInteger(t[k]) && t[k] >= start[k] && t[k] - start[k] < ms,
  );
}

// Only the local management view can call manage(). Transport peers receive
// a capability for their own lifetime, never a profile or permission selector.
export class ProfileAccess {
  #store;
  #now;
  #current;
  #peers = new Set();
  #pending;
  #grant;
  #revision = randomUUID();
  #stopped = false;
  #version;
  #lastClose;
  constructor(store, now) {
    this.#store = store;
    this.#now = now;
    this.#current = store.profiles[0].id;
    this.#version = store.sample(this.#current).version;
  }
  #change() {
    this.#revision = randomUUID();
  }
  #owned(operation) {
    if (this.#stopped) throw Error("Profile session stopped");
    try {
      return operation();
    } catch (error) {
      // Loss of ownership, clock, audit or display always retires authority.
      this.#stopped = true;
      this.#grant = this.#pending = undefined;
      this.#drop();
      throw error;
    }
  }
  #drop() {
    const peers = [...this.#peers];
    this.#peers.clear();
    for (const peer of peers) peer.disconnect();
  }
  #record(permission, type, reason = null, guard) {
    const now = this.#now();
    guard?.(now);
    this.#store.append(this.#current, {
      type,
      permission,
      reason,
      at: now.wall,
    });
  }
  #end(type) {
    const old = this.#grant;
    this.#grant = this.#pending = undefined;
    this.#change();
    if (old) old.peer.ended = { reason: type, id: old.id };
    return old;
  }
  #finish(type, reason) {
    const old = this.#end(type);
    if (old) this.#record(old.id, type, reason);
  }
  tick() {
    this.#owned(() => {
      const preview = this.#store.sample(this.#current);
      if (preview.version !== this.#version) {
        this.#finish(preview.preference === null ? "deleted" : "changed");
        this.#version = preview.version;
      }
      if (!this.#grant && !this.#pending) return;
      const now = this.#now();
      if (this.#grant && !valid(now, this.#grant.start, lifetime))
        this.#finish("expired");
      // An older connection can record a denial while a new request waits.
      if (this.#pending && this.#store.remaining(this.#current) < 3)
        this.#finish("capacity");
      if (this.#pending && !valid(now, this.#pending.start, 60_000))
        this.#finish("timeout");
    });
  }
  get revision() {
    return this.#revision;
  }
  view() {
    return this.#owned(() => {
      this.tick();
      const sample = this.#store.sample(this.#current);
      return {
        profiles: structuredClone(this.#store.profiles),
        id: this.#current,
        preference: sample.preference,
        work: sample.work,
        policy: sample.policy,
        preview: sample.preview,
        allowed: sample.allowed,
        full: this.#store.remaining(this.#current) < 3,
        lastClose: this.#lastClose,
        pendingUntil: this.#pending ? this.#pending.start.wall + 60000 : null,
        revision: this.#revision,
        state: this.#grant ? "active" : this.#pending ? "pending" : "locked",
        expires: this.#grant ? this.#grant.start.wall + lifetime : null,
        history: this.#store.history(this.#current),
      };
    });
  }
  manage(input, checkApproval) {
    return this.#owned(() => {
      this.tick();
      if (!input || input.revision !== this.#revision) return false;
      const { action, id, code } = input;
      const keys = Object.keys(input).sort().join();
      if (
        action === "select" &&
        keys === "action,id,revision" &&
        id !== this.#current &&
        this.#store.profiles.some((p) => p.id === id)
      ) {
        this.#store.check(id);
        this.#finish("switched");
        this.#drop();
        this.#current = id;
        this.#lastClose = undefined;
        this.#version = this.#store.sample(id).version;
        return true;
      }
      if (action === "save" || action === "delete") {
        const before = this.#store.sample(this.#current);
        const remove = action === "delete";
        if (
          remove
            ? keys !== "action,revision" || before.preference === null
            : keys !== "action,policy,preference,revision" ||
              !validText(input.preference) ||
              !policies.includes(input.policy)
        )
          return false;
        // End authority first. Commit the change and its ending together.
        const type = remove ? "deleted" : "changed";
        const old = this.#end(type);
        this.#version = this.#store.save(
          this.#current,
          before.version,
          remove ? null : input.preference,
          remove ? before.policy : input.policy,
          old ? { permission: old.id, type, at: this.#now().wall } : null,
        ).version;
        return true;
      }
      if (
        keys === "action,revision" &&
        ((action === "revoke" && this.#grant) ||
          (action === "decline" && this.#pending))
      ) {
        this.#finish(action === "revoke" ? "revoked" : "declined");
        return true;
      }
      if (
        action !== "allow" ||
        !this.#pending ||
        keys !== "action,code,revision"
      )
        return false;
      const request = this.#pending;
      this.#finish("consumed");
      if (code !== request.code || !this.#peers.has(request.peer)) return false;
      const start = this.#now();
      const sample = this.#store.sample(this.#current);
      if (
        !valid(start, request.start, 60000) ||
        !sample.allowed ||
        sample.version !== request.version ||
        this.#store.remaining(this.#current) < 3
      )
        return false;
      const permission = randomUUID();
      // A supervised exercise may veto an otherwise valid approval at
      // its exact audit timestamp. Denial and revocation remain available.
      this.#record(permission, "approved", null, checkApproval);
      this.#grant = {
        id: permission,
        profile: this.#current,
        version: sample.version,
        peer: request.peer,
        start,
      };
      return true;
    });
  }
  join(disconnect) {
    if (this.#stopped || this.#peers.size >= 8)
      throw Error("Connection unavailable");
    const peer = { disconnect };
    this.#peers.add(peer);
    return {
      call: (kind) => {
        if (!this.#peers.has(peer)) return locked();
        return this.#owned(() => this.#call(peer, kind));
      },
      detach: (reason = "transport") => {
        if (!this.#peers.delete(peer)) return;
        this.#lastClose = reason;
        if (this.#pending?.peer === peer || this.#grant?.peer === peer)
          this.#owned(() => this.#finish("disconnected", reason));
      },
    };
  }
  #call(peer, kind) {
    this.tick();
    if (kind === "connect") {
      // Only describe this peer's own ending, even during a later approval.
      if (peer.ended) return deny(peer.ended.reason);
      if (this.#grant || this.#pending) return locked();
      const sample = this.#store.sample(this.#current);
      if (!sample.allowed || this.#store.remaining(this.#current) < 3)
        return locked();
      const code = randomBytes(4).toString("hex").toUpperCase();
      this.#pending = {
        peer,
        start: this.#now(),
        code,
        version: sample.version,
      };
      this.#change();
      return { text: code };
    }
    if (kind !== "preference" && kind !== "work") return locked();
    if (peer.ended) {
      if (
        ["revoked", "changed", "deleted"].includes(peer.ended.reason) &&
        this.#store.remaining(this.#current) > 1
      )
        this.#record(peer.ended.id, kind + "-" + peer.ended.reason);
      return deny(peer.ended.reason);
    }
    const grant = this.#grant;
    if (!grant || grant.profile !== this.#current || grant.peer !== peer)
      return locked();
    if (this.#store.remaining(this.#current) < 2) {
      this.#finish("capacity");
      return deny("capacity");
    }
    if (kind !== "preference") {
      this.#record(grant.id, "scope");
      return deny("scope");
    }
    const sample = this.#store.sample(this.#current);
    if (!sample.allowed || sample.version !== grant.version) {
      this.#finish("changed");
      return deny("changed");
    }
    // This records admission, not receipt. The final check and the socket
    // write in the caller are synchronous, with no event-loop turn between.
    this.#record(grant.id, "read");
    this.tick();
    if (this.#grant !== grant || !this.#peers.has(peer))
      return deny(peer.ended?.reason ?? "expired");
    return { text: sample.preference };
  }
  // The host stops admission synchronously, then drains the socket before
  // releasing ownership. No permission is reconstructed from the log.
  retire() {
    if (this.#stopped) return;
    this.#owned(() => {
      this.#finish("closed");
      this.#drop();
      this.#stopped = true;
    });
  }
  close() {
    try {
      this.retire();
    } finally {
      this.#store.close();
    }
  }
}
