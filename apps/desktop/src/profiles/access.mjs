import { randomBytes, randomUUID } from "node:crypto";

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
  constructor(store, now) {
    this.#store = store;
    this.#now = now;
    this.#current = store.profiles[0].id;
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
  #record(permission, type) {
    this.#store.append(this.#current, {
      type,
      permission,
      at: this.#now().wall,
    });
  }
  #finish(type) {
    const old = this.#grant;
    this.#grant = this.#pending = undefined;
    this.#change();
    if (old) {
      old.peer.ended = { reason: type, id: old.id };
      this.#record(old.id, type);
    }
  }
  tick() {
    this.#owned(() => {
      if (!this.#grant && !this.#pending) return;
      const now = this.#now();
      if (this.#grant && !valid(now, this.#grant.start, lifetime))
        this.#finish("expired");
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
      return {
        profiles: structuredClone(this.#store.profiles),
        id: this.#current,
        preference: this.#store.sample(this.#current).preference,
        work: this.#store.sample(this.#current).work,
        pendingUntil: this.#pending ? this.#pending.start.wall + 60000 : null,
        revision: this.#revision,
        state: this.#grant ? "active" : this.#pending ? "pending" : "locked",
        expires: this.#grant ? this.#grant.start.wall + lifetime : null,
        history: this.#store.history(this.#current),
      };
    });
  }
  manage(input) {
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
      if (!valid(start, request.start, 60000)) return false;
      const permission = randomUUID();
      this.#record(permission, "approved");
      this.#grant = {
        id: permission,
        profile: this.#current,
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
      detach: () => {
        if (!this.#peers.delete(peer)) return;
        if (this.#pending?.peer === peer || this.#grant?.peer === peer)
          this.#owned(() => this.#finish("disconnected"));
      },
    };
  }
  #call(peer, kind) {
    this.tick();
    if (kind === "connect") {
      if (this.#grant || this.#pending || peer.ended) return locked();
      this.#store.check(this.#current);
      const code = randomBytes(4).toString("hex").toUpperCase();
      this.#pending = { peer, start: this.#now(), code };
      this.#change();
      return { text: code };
    }
    if (kind !== "preference" && kind !== "work") return locked();
    if (peer.ended) {
      if (peer.ended.reason === "revoked")
        this.#record(peer.ended.id, kind + "-revoked");
      return deny(peer.ended.reason);
    }
    const grant = this.#grant;
    if (!grant || grant.profile !== this.#current || grant.peer !== peer)
      return locked();
    if (kind !== "preference") {
      this.#record(grant.id, "scope");
      return deny("scope");
    }
    const sample = this.#store.sample(this.#current);
    // This records admission, not receipt. The final check and the socket
    // write in the caller are synchronous, with no event-loop turn between.
    this.#record(grant.id, "read");
    this.tick();
    if (this.#grant !== grant || !this.#peers.has(peer)) return deny("expired");
    return { text: sample.preference };
  }
  close() {
    if (this.#stopped) return;
    this.#owned(() => {
      this.#finish("closed");
      this.#drop();
      this.#store.close();
      this.#stopped = true;
    });
  }
}
