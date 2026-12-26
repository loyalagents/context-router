// Use only the disposable snapshot and deployed production dependencies.
import {
  copyFile,
  mkdir,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
export async function stageHcp(workspace, resources, { offline = false } = {}) {
  const root = path.join(resources, "desktop/hcp");
  const files = [
    "apps/web/hcp-source-browser.mjs",
    "scripts/local-migration/local-ui-browser.mjs",
    ...[
      "trial-protocol",
      "authorize-host",
      "model-relay",
      "host-boundary",
      "mcp-observer",
    ].map((name) => "scripts/hcp/" + name + ".mjs"),
    ...[
      "instance",
      "controller",
      "conversation",
      "discovery",
      "host",
      "frames",
    ].map((name) => "apps/desktop/runtime/hcp/" + name + ".mjs"),
  ];
  if (offline) files.push("apps/desktop/test/fixtures/hcp-rehearsal.mjs");
  for (const file of files) {
    const dest = path.join(root, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(path.join(workspace, file), dest);
  }
  await symlink(
    "../../../app/node_modules/backend",
    path.join(root, "apps/backend"),
  );
  await writeFile(path.join(root, "profile.json"), JSON.stringify({ offline }));
  const resolve = createRequire(
    path.join(root, "apps/web/hcp-source-browser.mjs"),
  ).resolve;
  for (const file of [
    "playwright",
    "../backend/dist/infrastructure/hcp-experiment/source.js",
    "../backend/dist/infrastructure/hcp-experiment/mcp-core-schemas.json",
  ]) {
    assert.ok((await realpath(resolve(file))).startsWith(resources + path.sep));
  }
  const provider = createRequire(
    resolve("../backend/dist/infrastructure/hcp-experiment/source.js"),
  );
  assert.ok(
    (await realpath(provider.resolve("oidc-provider"))).startsWith(
      resources + path.sep,
    ),
  );
}
