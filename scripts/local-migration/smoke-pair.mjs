import { mkdir } from "node:fs/promises";
import path from "node:path";
import { combineFailures } from "./gate-runner.mjs";

// Never snapshot or remove inputs until both tasks have settled, including
// command process groups and any in-flight workspace copies.
export async function runPairedTasks(signal, label, first, second) {
  const failure = new AbortController();
  const additional = [];
  const stop = signal ? AbortSignal.any([signal, failure.signal]) : failure.signal;
  async function launch(run) {
    try {
      stop.throwIfAborted();
      return await run(stop);
    } catch (error) {
      if (!stop.aborted) {
        failure.abort(error);
      } else {
        // Drop only the repeated abort reason. runCommand reports secondary
        // failures as a list, while the database client reports a close error.
        if (error === stop.reason) return;
        const primary = error?.primaryError ?? error;
        if (primary === stop.reason || primary?.cause === stop.reason) {
          additional.push(...(error?.secondaryErrors ?? []));
          if (error?.cleanupError) additional.push(error.cleanupError);
        } else {
          additional.push(error);
        }
      }
    }
  }
  const results = await Promise.all([launch(first), launch(second)]);
  if (additional.length) throw combineFailures(stop.reason, additional, label);
  stop.throwIfAborted();
  return results;
}

// Each smoke owns its root. The web build and both deployments must run
// without database credentials, even when the backend build needs them.
export function runSmokePair(root, env, signal, phase, backend, web) {
  const launch = (name, run) => async stop => {
    const home = path.join(root, name + "-" + phase);
    const tmp = path.join(home, "tmp");
    await mkdir(tmp, { recursive: true, mode: 0o700 });
    const child = {
      ...env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"),
      XDG_CACHE_HOME: path.join(home, ".cache"), TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    };
    if (phase === "deploy" || name === "web") delete child.DATABASE_URL;
    stop.throwIfAborted();
    return run(child, stop);
  };
  return runPairedTasks(signal, "parallel " + phase + "s", launch("backend", backend), launch("web", web));
}
