/** Explicit, isolated C2 HTTPS composition. Only the isolated demo may opt in from the installed app. */
import { createServer } from "node:https";
import type { ServerOptions } from "node:https";
import {
  SyntheticExperiment,
  type ExperimentOptions,
} from "../infrastructure/hcp-experiment/store";
import type { ExperimentPaths } from "../infrastructure/hcp-experiment/ownership";
import type { ClientRegistration } from "../infrastructure/hcp-experiment/authority";
import { authorizationHandler } from "../infrastructure/hcp-experiment/http";
import { startNotifications } from "../infrastructure/hcp-experiment/notifications";
export interface AuthorizationExperimentOptions extends ExperimentOptions {
  tls: Pick<ServerOptions, "key" | "cert">;
  humanCredential: string;
  clients: ClientRegistration[];
  port?: number;
  hostname?: "as.hcp.test" | "localhost";
  reopen?: boolean;
  copyLifetimeMs?: number;
  notificationCa?: Buffer;
  installed?: import("../infrastructure/hcp-experiment/installed").InstalledSession;
  initialize?: (
    bootstrap: Readonly<{
      review(credential: string): any;
      approve(credential: string, reviewId: string, digest: string): void;
    }>,
  ) => void | Promise<void>;
}
export async function createSyntheticAuthorization(
  paths: ExperimentPaths,
  options: AuthorizationExperimentOptions,
) {
  if (
    options.hostname !== undefined &&
    !["as.hcp.test", "localhost"].includes(options.hostname)
  )
    throw new Error("Unsupported synthetic profile hostname");
  // TLS construction may throw synchronously; acquire no store/lease before it succeeds.
  const server = createServer({
    key: options.tls.key,
    cert: options.tls.cert,
    minVersion: "TLSv1.2",
  });
  if (
    options.clients.some((c) => c.notificationEndpoint) &&
    !Buffer.isBuffer(options.notificationCa)
  )
    throw new Error("Owned notification CA required");
  const store = options.reopen
    ? SyntheticExperiment.open(paths, options)
    : SyntheticExperiment.create(paths, options);
  let sweep: NodeJS.Timeout | undefined;
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port ?? 0, "127.0.0.1", resolve);
    });
    const port = (server.address() as { port: number }).port,
      issuer = `https://${options.hostname ?? "as.hcp.test"}:${port}`;
    const authority = store.authorization(
      {
        issuer,
        resource: issuer,
        clients: options.clients,
        ...(options.copyLifetimeMs === undefined
          ? {}
          : { copyLifetimeMs: options.copyLifetimeMs }),
      },
      options.humanCredential,
    );
    if (authority.bootstrapPending()) {
      if (!options.initialize)
        throw new Error("Synthetic fixture approval required");
      await options.initialize(
        Object.freeze({
          review: (credential: string) => authority.reviewBootstrap(credential),
          approve: (credential: string, reviewId: string, digest: string) =>
            authority.approveBootstrap(credential, reviewId, digest),
        }),
      );
      if (!authority.entryReadEnabled())
        throw new Error("Synthetic fixture approval incomplete");
    }
    options.installed?.attach(authority, options.humanCredential);
    server.on(
      "request",
      authorizationHandler(
        authority,
        () =>
          store.inspectEntries().map((e) => ({
            id: e.id,
            categories: e.classification.categories,
            content: e.content,
          })),
        options.installed,
      ),
    );
    const notifications = options.notificationCa
      ? startNotifications(authority, options.notificationCa)
      : undefined;
    // Access reconciles synchronously. Bound the delay while idle as well.
    sweep = setInterval(() => {
      try {
        store.sweepExpiry();
      } catch {
        // Reconciliation already closed admission until a successful reopen.
        clearInterval(sweep);
      }
    }, 3600_000);
    sweep.unref();
    let closed = false;
    return Object.freeze({
      issuer,
      async close() {
        if (closed) return;
        closed = true;
        clearInterval(sweep);
        await notifications?.close();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        store.close();
      },
    });
  } catch (error) {
    clearInterval(sweep);
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    throw error;
  }
}
