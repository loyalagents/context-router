import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

// Developer checkout, not a standalone distribution. Bind the executable
// outputs, manifests and lockfile. Dependencies come from the frozen install.
export function dashboardInputs(repo) {
  const digest = createHash("sha256");
  function add(name) {
    const file = path.join(repo, name);
    const s = fs.lstatSync(file);
    if (s.isDirectory()) {
      for (const child of fs.readdirSync(file).sort())
        add(path.join(name, child));
      return;
    }
    if (!s.isFile()) throw Error("Unexpected build input");
    digest.update(JSON.stringify([name, s.size])).update(fs.readFileSync(file));
  }
  const web = "apps/web";
  for (const dir of [
    repo,
    path.join(repo, web),
    path.join(repo, "apps/backend"),
  ])
    if (
      fs
        .readdirSync(dir)
        .some((n) => /^\.env($|\.(production|local)(\.|$))/.test(n))
    )
      throw Error("Use a clean build without environment files");
  for (const name of [
    "pnpm-lock.yaml",
    "package.json",
    "apps/backend/package.json",
    "apps/backend/dist",
    web + "/package.json",
    web + "/next.config.mjs",
  ])
    add(name);
  for (const name of fs.readdirSync(path.join(repo, web, ".next")).sort())
    if (
      ["BUILD_ID", "server", "static"].includes(name) ||
      name.endsWith(".json")
    )
      add(web + "/.next/" + name);
  return digest.digest("hex");
}
