// Validate candidate transport payloads against an independent copy of the adopted schemas.
const assert = require("node:assert/strict");
const Ajv2020 = require("ajv/dist/2020").default;
const addFormats = require("ajv-formats");
const { schemas } = require("./fixtures/spec-93-schemas.json");
const validator = new Ajv2020({ strict: false, allErrors: true });
addFormats(validator);
for (const schema of Object.values(schemas)) validator.addSchema(schema);
function validCandidate(name, value) {
  const check = validator.getSchema(
    "https://hcp.example/schemas/2.0-draft-4/" + name,
  );
  assert.ok(check, name);
  assert.ok(check(value), JSON.stringify(check.errors));
}
module.exports = { validCandidate };
