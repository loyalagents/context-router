import { mkdir } from "node:fs/promises";
import path from "node:path";
import { combineFailures } from "./gate-runner.mjs";

// Each smoke owns its root. The web build and both deployments must run
// without database credentials, even when the backend build needs them.
export async function runSmokePair(root, env, signal, phase, backend, web) {
  const failure = new AbortController();
  const additional = [];
  const stop = signal ? AbortSignal.any([signal, failure.signal]) : failure.signal;
  async function launch(name, run) {
    try {
      stop.throwIfAborted();
      const home = path.join(root, name + "-" + phase);
      const tmp = path.join(home, "tmp");
      await mkdir(tmp, { recursive: true, mode: 0o700 });
      const child = {
        ...env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_CACHE_HOME: path.join(home, ".cache"), TMPDIR: tmp, TMP: tmp, TEMP: tmp,
      };
      if (phase === "deploy" || name === "web") delete child.DATABASE_URL;
      stop.throwIfAborted();
      await run(child, stop);
    } catch (error) {
      if (!stop.aborted) {
        failure.abort(error);
      } else {
        // runCommand wraps cancellation and may also report independent
        // process-group or log failures. Drop only the repeated abort reason.
        if (error === stop.reason) return;
        const primary = error?.primaryError ?? error;
        if (primary === stop.reason || primary?.cause === stop.reason) {
          additional.push(...(error?.secondaryErrors ?? []));
        } else {
          additional.push(error);
        }
      }
    }
  }
  // runCommand owns its process group. Do not snapshot or remove its inputs
  // until both commands have settled, even after cancellation or a failed spawn.
  await Promise.all([launch("backend", backend), launch("web", web)]);
  if (additional.length) throw combineFailures(stop.reason, additional, "parallel " + phase + "s");
  stop.throwIfAborted();
}
