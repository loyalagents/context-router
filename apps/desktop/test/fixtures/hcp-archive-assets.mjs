// Offline test artifact only. Never a source for production archive qualification.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, symlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
export async function copyOfflineModelFiles(oldPackage, resources) {
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  const receipt = await readFile(path.join(oldPackage, "sealed-payload.json"));
  assert.equal(
    sha(receipt),
    "93984de0135ca0684ad05240907eafe2e2eb9c865e4b46bac722c1c197801480",
  );
  const prefix = "Contents/Resources/model/";
  const inputs = JSON.parse(receipt).files.filter((x) =>
    x.path.startsWith(prefix),
  );
  assert.equal(inputs.length, 37);
  await mkdir(path.join(resources, "model"));
  for (const input of inputs) {
    const name = input.path.slice(prefix.length);
    assert.equal(name, path.basename(name));
    if (input.kind === "symlink") {
      assert.equal(path.basename(input.target), input.target);
      assert.ok(inputs.some((i) => i.path === prefix + input.target));
      await symlink(input.target, path.join(resources, "model", name));
      continue;
    }
    assert.equal(input.kind, "file");
    const bytes = await readFile(
      path.join(oldPackage, "Context Router.app", input.path),
    );
    assert.equal(sha(bytes), input.sha256);
    await writeFile(path.join(resources, "model", name), bytes, {
      flag: "wx",
      mode: input.executable ? 0o755 : 0o644,
    });
  }
}
