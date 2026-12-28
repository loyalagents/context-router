# Eval Fixture Playbook

This playbook describes how to change the local eval fixtures without turning
them into backend product behavior.

The normal pipeline is:

```text
profile.yaml -> pnpm eval:derive-seeds -> pnpm eval:scaffold -> pnpm eval:validate -> isolated scenario run -> expected snapshots
```

Use `pnpm eval:verify` as the local non-DB gate before opening a PR. It runs
the eval script tests and full fixture validation.

For live known-schema E2E model comparisons, write each run to a separate
artifact directory with `pnpm eval:e2e-known-schema` and a clear
`--model-label` or `EVAL_MODEL_LABEL`, then compare directories with
`pnpm eval:compare-runs --baseline <dir> --run <dir> [--run <dir>...]`.
Do not commit live run artifacts unless a plan explicitly asks for a durable
example bundle. Prefer comparing runs produced by the same eval-tooling
contract; cross-version comparisons can reflect scorer or field-map changes
rather than only backend/model quality changes.

## Ownership Rules

- `users/<userId>/profile.yaml` is the source of truth for user facts.
- `seed-preferences.generated.json` is generated from `profile.yaml`; do not
  hand-edit it.
- `forms/<formId>/fields.generated.json` is generated from the PDF; do not
  hand-edit it.
- `users/<userId>/corpora/<corpusId>/validation-report.json` is validator
  output; regenerate it with `--write-report`.
- `field-map.json` is hand-authored and form-scoped. Keep user-specific absence
  in profile nulls and corpus `intentionallyMissing[]` entries when possible.
- Scaffold owns generated corpora and first-time scenario skeletons.
- Once a scenario exists, update its snapshots under `expected/` only through
  the [isolated scenario runner](#adding-a-scenario).

## Packet Benchmark Families

Keep packet baselines small, versioned, and immutable. A hardening pass creates
a new family/version id; it does not rewrite the baseline it is meant to compare
against. Separate families make a failure attributable to volume, ownership,
staleness, evidence resolution, form behavior, or scoring instead of combining
all causes in one mega-corpus.

The current Maya Chen packet families all use the I-9, federal W-4, and SF 1199A
direct-deposit scenarios. Their committed validation reports have `status:
pass`:

| Corpus | Documents | Use it to ask |
| --- | ---: | --- |
| `packet-small` | 8 | Does the shared-dossier packet plumbing work end to end? |
| `packet-medium` | 30 | How does the ordinary shared dossier behave before focused hardening? |
| `packet-hard-volume-v1` | 100 | Do runner caps, evidence windows, and document-order controls work under long but relatively easy noise? |
| `packet-hard-volume-v2` | 100 | Can the system resist realistic near-miss and operational distractors under volume/order pressure? |
| `packet-hard-ownership-v1` | 35 | Are other-person, contact, manager, sample, or institution facts kept out of Maya's memory and forms? |
| `packet-hard-conflict-v1` | 35 | Do current and higher-authority sources beat stale, draft, or lower-authority values? |
| `packet-hard-required-v4` | 38 | Can scored values be resolved through deliberately multi-hop evidence after easy proof paths are removed? |

Versions `packet-hard-required-v1` through `v4` remain available for progression
analysis; v4 is the current required-evidence choice. Volume v1 remains useful
for length/order smoke tests, while volume v2 is the preferred realistic noise
benchmark.

Read packet results in this order:

1. Confirm the runner completed and every required artifact/validation gate is
   present.
2. Read form outcomes: known-field correctness, abstention correctness, and
   overfill count.
3. Read whether every expected value exists somewhere usable in active memory.
4. Read strict memory-shape recovery.
5. Inspect the family-specific signal: ownership leakage, stale/conflict wins,
   unresolved codes, missing evidence, or order/window effects.

Do not over-interpret a strict shape miss when form results and value presence
are clean. A composite address or alias can preserve the usable value without
matching the stricter row shape.

Use volume v2 for present volume/noise comparisons. Start with `canonical` and
`relevant-last`; add a stable `seeded-random` order or `reverse` only when order
pressure is the question. Compare runs with the same document set, evidence
window, provider/model settings, and fill path.

Combine families only after their individual signals are interpretable. Give a
combination a new label such as `packet-hard-volume-required-v1`; never mutate
volume v2, required v4, or another existing baseline in place.

Fixture validation proves schema/reference/corpus-truth constraints, not model
quality. A passing run may still report reviewed non-blocking warnings, and a
passing committed validation report is not evidence that an extraction model
handled the packet correctly.

## Adding A User

Create a profile skeleton from an existing field map:

```bash
pnpm eval:scaffold --init-user --user <userId> --display-name "<Name>" --form i-9
```

Fill in `users/<userId>/profile.yaml`. Keep canonical truth in `facts:`.
For known-schema seed fixtures, add `seedPreferences[]` as the explicit bridge
from local fact keys to backend preference slugs. Open-schema packet fixtures
can omit that bridge and rely on corpus evidence instead.

Then regenerate seeds when the profile includes `seedPreferences[]`, and
validate:

```bash
pnpm eval:derive-seeds
pnpm eval:validate --user <userId>
```

Null facts are meaningful. Use them for intentionally absent values that the
runner should skip instead of guessing.

## Adding Or Refreshing A Corpus

Use scaffold for generated template corpora:

```bash
pnpm eval:scaffold --user <userId> --corpus <corpusId> --form i-9
```

Use `--missing <factKey>` for selected-form facts that are intentionally null
and should be recorded in `manifest.json`. Use `--force` only when deliberately
refreshing a generated corpus.

Scaffold may create a scenario skeleton the first time:

```bash
pnpm eval:scaffold --user <userId> --corpus <corpusId> --form i-9 --scenario <scenarioId>
```

It will not overwrite an existing scenario, even with `--force`.

## Adding A 10-Doc Realistic Starter Corpus

For the current I-9 realistic path, start from a reviewed `profile.yaml`, then
generate a deterministic 10-document V2 `manifest.json`. The manifest is the
source of truth for per-document ids, paths, categories, fact contracts,
evaluation roles, source specs, and artifact-world context.

Create the manifest:

```bash
pnpm eval:plan-corpus --user <userId> --corpus realistic --form i-9 --count 10
```

Before bodies exist, validate the manifest contract only:

```bash
pnpm eval:validate --user <userId> --corpus realistic --plan-only
```

Generate AI-authored documents outside the committed corpus:

```bash
EVAL_GENERATION_MODEL=<model> \
  pnpm eval:generate --user <userId> --corpus realistic --backend vertex --out /private/tmp/<userId>-preview
```

Review the preview for realism, fact accuracy, noise behavior, and stale or
conflicting cues before generating the committed corpus. For committed
generation, use an explicit `EVAL_GENERATION_MODEL`; do not rely on backend
product defaults.

Repair failed preview documents only:

```bash
EVAL_GENERATION_MODEL=<model> \
  pnpm eval:repair-generation --user <userId> --corpus realistic --from /private/tmp/<userId>-preview --backend vertex --max-attempts 3
```

Then promote the already-generated preview and validate:

```bash
pnpm eval:promote-preview --user <userId> --corpus realistic --from /private/tmp/<userId>-preview
```

Treat `manifest.json` metadata as the intended corpus-truth contract. For
`extract` and `corroborate` documents, validation hard-fails when declared
deterministic facts in `documents[].factContract.include` are missing from the
body. These include names, current address parts, DOB, ZIP, state, citizenship
status, employer/title, employment start date, and supported work-authorization
identifiers. If validation reports one of these errors, decide explicitly
whether the metadata overclaimed or the generated body drifted; for generated
corpora, the default repair is to make the body match the manifest.
Top-level `factContractDefaults.forbid` and per-document
`factContract.forbid` values are also manifest-owned corpus-truth constraints.

Before using a corpus for extraction benchmarking, inspect
`validation-report.json` -> `corpusTruth`. It records, per document, which
declared facts were proven present, which declared facts are still unsupported
by deterministic checks, and which effective forbidden facts were proven
absent, warning-only, skipped, or invalid. `warningOnly` means an eligible
conservative pattern scan exists but exact absence cannot be proven; `skipped`
means no exact or pattern check ran for that document/fact pair. Treat a
passing report with zero hard failures as the corpus-truth readiness gate for
the current deterministic layer, not as a backend extraction-quality score.

If only manifest metadata changed, run `pnpm eval:validate --plan-only` first,
then regenerate committed `validation-report.json` with `--write-report` after
document validation passes.

The generated documents are fixture artifacts. They become an extraction
benchmark only after a later ingestion runner analyzes the documents and
compares extracted facts to expected snapshots.

## Adding Or Editing Templates

Templates live at:

```text
templates/<category>/<slug>.mjs
```

Each template exports `meta` and `render(helpers)`. The `meta.templateId` must
match the path without `.mjs`, for example
`identity/name-history-note`.

Keep templates deterministic:

- Declare every accessed fact in `requiredFactKeys` or `optionalFactKeys`.
- Use concrete leaf fact keys only; area keys such as `address.current` are
  invalid.
- Use `fact()`, `maybeFact()`, `joinFact()`, and `dateFact()` helpers instead
  of reading profile data directly.
- Use `choose(key, values)` for variation so output is stable for the same
  seed.
- Keep one document archetype per template. Do not hide multiple document types
  or file formats behind one large switch.

Run:

```bash
pnpm eval:test
pnpm eval:validate
```

The renderer tests and validator enforce declared fact access, deterministic
rerenders, template metadata, and manifest template references. Templates may
be profile-specific, but each committed template must render against at least
one committed profile with matching non-null required facts.

## Adding A Field Map

Field maps live beside the form:

```text
forms/<formId>/field-map.json
```

Regenerate generated fields after adding or replacing a PDF:

```bash
pnpm eval:manifests
```

Then author one field-map entry for each generated field. Use `mode: "fact"`
for fields backed by `profile.yaml` facts and `mode: "skip"` for out-of-scope,
manual-attestation, or unmapped fields.

Use `render` hints when a PDF field needs a representation different from the
raw profile value. The current renderer supports `digits-only`, used by the I-9
SSN field.

Run focused checks:

```bash
pnpm eval:validate --form <formId>
pnpm eval:validate
```

## Adding A Scenario

A scenario combines one user, one corpus, one form, a prompt, and expected
snapshots:

```text
scenarios/<scenarioId>/scenario.json
scenarios/<scenarioId>/start/prompt.md
scenarios/<scenarioId>/expected/filled-form.json
```

Scaffold can create the first skeleton. After that, edit the scenario by hand
and let the runner own expected snapshots.

**Both commands truncate database tables.** Complete the
[smoke check setup](README.md#automated-smoke-check) and verify `TEST_DB`
names the disposable `context_router_test` service on port 5433. Return to
the repository root in that shell. Set `SCENARIO_ID` to the intended scenario
directory name and confirm its `expectedSnapshots` includes `filled-form`.

To create or replace the snapshot, run

```bash
NODE_ENV=test DATABASE_URL="${TEST_DB:?}" pnpm eval:run --scenario "${SCENARIO_ID:?}" --update-snapshots
```

Then immediately compare in normal mode.

```bash
NODE_ENV=test DATABASE_URL="${TEST_DB:?}" pnpm eval:run --scenario "${SCENARIO_ID:?}"
```

## Snapshot Review

Review `expected/filled-form.json` before accepting an update.

Start with:

- `summary.totalFields`
- `summary.filledCount`
- `summary.skippedCount`
- `summary.plannedActionCounts`
- `summary.warnings`

Then inspect changed `fields[]` entries by `fieldIndex`, `pdfFieldName`,
`fieldMap`, `expected`, `actual`, and `classification`.

Classification guidance:

- `correct`: expected action and decoded PDF value agree.
- `skipped-correctly`: acceptable only when the skip reason matches field-map
  intent or a null profile fact.
- `missing`: likely a regression unless the field intentionally stopped being
  filled.
- `incorrect`: likely a regression in rendering, field mapping, or backend
  filling.
- `hallucinated`: a skipped field was filled; treat as high-risk.
- `unsupported`: runner capability gap, not successful form-fill behavior.

Use `--update-snapshots` only after deciding the new output is the desired
deterministic contract.

## Report-Driven Repair

For corpus repair, start with validation:

```bash
pnpm eval:validate --user <userId> --corpus <corpusId> --write-report
```

Read `validation-report.json`, then patch only the listed source of the issue:

- `profile.yaml` for missing, null, or mistyped facts.
- template modules for bad metadata, undeclared facts, or nondeterministic
  rendering.
- corpus `manifest.json` for document inventory, fact coverage, or
  intentionally missing metadata.
- document files when a listed manifest path is missing.
- `field-map.json` for field coverage, wrong names, or bad fact references.

Rerun the focused validation command after each repair. Avoid broad rewrites
that are not tied to report issues.

## Optional DB Smoke

The no-DB gate is:

```bash
pnpm eval:verify
```

The DB-backed smoke path exercises the backend test-app harness and requires
the backend test database. See the "Automated Smoke Check" section in
`README.md` for the command sequence.

## Current Limitations

- Runner hydration is deterministic and service-based. It reads `profile.yaml`
  and generated seed preferences, then writes active preferences directly for
  the local backend harness.
- The deterministic `eval:run` path does not ingest corpus documents. Live
  known-schema and MCP packet paths do ingest documents, and direct packet paths
  perform model extraction before filling.
- `eval:test`, `eval:validate`, `eval:verify`, and deterministic `eval:run` do
  not make real model calls. Generation and live/direct/MCP evaluation commands
  can call configured hosted providers and must be treated as explicit opt-in
  operations.
- No UI or browser automation.
- The deterministic runner currently owns only `filled-form` snapshots.
- Field maps currently exist for I-9, federal W-4, and SF 1199A direct deposit.

Current repeatability coverage uses two I-9 users against the same form map:
Elena Marquez as a U.S. citizen profile and Samir Desai as a lawful permanent
resident profile with non-null USCIS/A-number fields.
