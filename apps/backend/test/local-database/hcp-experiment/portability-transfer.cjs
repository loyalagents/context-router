const { randomUUID } = require("node:crypto");

async function transfer(f) {
  const bundle = (await f.management("/v2/export")).json,
    entry = bundle.entries.find((e) => e.record.status === "active");
  bundle.subject.id = entry.subject.id = "urn:foreign:synthetic-person";
  entry.id = `urn:uuid:${randomUUID()}`;
  entry.record.version = 1;
  entry.record.relationships = [];
  bundle.entries = [entry];
  const r = (
    await f.management("/experiment/import/review", {
      method: "POST",
      json: { export: JSON.stringify(bundle) },
    })
  ).json;
  return {
    entry,
    decision: { reviewId: r.reviewId, csrf: r.csrf, subjects: r.subjects },
  };
}

module.exports = { transfer };
