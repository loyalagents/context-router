# C8a — Draft 4 specification adoption

**Approved direction, 2026-12-25.** Lucas authorized the reviewed changes and
local C8a implementation, then approved committing and pushing the branch
and opening one draft PR against `main`. Merge, live client and model use,
installed builds, personal data and configuration changes remain outside scope.
One writer works on an isolated Context Router branch from the recorded base.
The original orchestrator retains C8 sequencing. Preserve existing worktrees,
stores, receipts and trials. Read upstream by committed object only.

**Local implementation.** Branch `codex/hcp-c8a-draft4` is isolated from
the main checkout. Checkpoints 1–5 passed locally. The [checkpoint 6
record](#local-validation-and-review) covers the controlled journey, both
reviews and the remaining landing gates. Exact-candidate Product CI and
human merge review remain pending. The installed demo and live Claude
Code have not been switched. The [correction round](#checkpoint-7--return-oauth-failures-to-verified-clients)
for PR #229 passed its [local checks and re-review](#correction-round-evidence).
The [OAuth follow-up](#checkpoint-11--distinguish-invalid-authorization-details)
addresses both Claude Code reviews of `edf03e9e` and passed its
[local validation and independent review](#oauth-follow-up-evidence).

See the [C8 brief](c8-resolution-brief.md), [gap analysis](gap-analysis.md),
[Q7/Q8 plan](q7q8-implementation-plan.md), [HCP integration reference](../../../useful/HCP_INTEGRATION.md),
[synthetic source runbook](../../../useful/HCP_SOURCE.md) and
[validation policy](../../../useful/AGENT_WORKFLOW.md#validation-and-context-discipline).

## 1. Objective

Bring Context Router's existing synthetic HCP implementation up to the selected Draft 4 revision, establishing a reliable protocol foundation for the remaining demo work.

At the end of C8a, we should be able to run the existing synthetic provider and demonstrate that its selected HTTP, MCP and OAuth contracts behave according to the updated specification.

```text
                  HCP specification
                   2.0-draft-4
                     3b35be43
                         |
                         v
             +-----------------------+
             |   Updated schemas     |
             |   Protocol contracts  |
             |   Validation rules    |
             +-----------+-----------+
                         |
                         v
       +-----------------------------------+
       |      Context Router HCP source    |
       |                                   |
       |   HTTP API    MCP       OAuth     |
       |      |         |          |       |
       |      +---------+----------+       |
       |                |                  |
       |       Shared application logic    |
       |                |                  |
       |         Synthetic SQLite          |
       +-----------------------------------+
                         |
                         v
               Contract tests pass
                         |
                         v
                 Ready for C8b
```

The fundamental principle is to retain the existing implementation wherever it already satisfies the selected requirements.

---

## 2. Baseline

Both GitHub main branches were checked during planning. The target is a working revision of Draft 4. The specification is still a draft.

| Item | Revision |
|---|---|
| Context Router starting point | [`a9168aed`](https://github.com/loyalagents/context-router/commit/a9168aed4f1a8faf39388bdce86a1a39dbbc49cc) |
| Starting HCP requirements pin | [`ae20d35c`](https://github.com/loyalagents/hcp-spec/commit/ae20d35c95ebbd53c5b29956b11cdebcf80475c5) |
| Starting HCP adoption materials pin | `ae20d35c` |
| Selected target for both | [`3b35be43`](https://github.com/loyalagents/hcp-spec/commit/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad) |
| HCP wire version | `2.0-draft-4` |
| MCP protocol version | `2026-07-28` |
| Category registry | Version 2 |

The [upstream comparison](https://github.com/loyalagents/hcp-spec/compare/ae20d35c95ebbd53c5b29956b11cdebcf80475c5...3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad) contains 39 commits.

### Handling further specification changes

Freeze the selected revision for C8a through C8d.

```text
HCP main ----+----------+----------+----------->

         3b35be43    Later PRs   More PRs
             |
             v
            C8a ------ C8b ------ C8c ------ C8d
                                               |
                                         Check drift
```

Monitor relevant developments in [spec #82](https://github.com/loyalagents/hcp-spec/issues/82), particularly upcoming grant decisions, without continually changing our implementation target.

Recheck upstream before C8d. [PR #98](https://github.com/loyalagents/hcp-spec/pull/98)
would change the grant ceiling. It is outside the selected revision. Keep the
current query default of five and cap of twenty. Reassess any change to the
journey explicitly. Both snapshots share a wire version and schema IDs, so
verify document values and source commit independently.

---

## 3. Scope

### Included

| Area | C8a responsibility |
|---|---|
| Specification | Adopt the selected requirements and supporting materials |
| JSON schemas | Refresh runtime and independent test bundles |
| Query | Update category validation and applicable optional-field semantics |
| Get | Verify input validation, disclosure and role-specific behavior |
| Grants | Update the own-grant response contract and affected consumers |
| OAuth | Align demonstrated authorization request and error contracts |
| HTTP | Verify version headers, media types, status codes and errors |
| MCP | Align tool descriptors, validation and result envelopes |
| Discovery | Expose accurate experimental protocol metadata |
| Tests | Renew affected contract, integration, recovery and browser coverage |
| Documentation | Record adoption, limitations and remaining obligations |

### Explicitly outside C8a

| Area | Owner |
|---|---|
| Grant issuance restrictions specific to the demo | C8b |
| Grant expiry and revocation lifecycle corrections | C8b |
| Permission administration and Activity integration | C8b |
| Existing demo memory integration | C8c |
| Installed Mac application and Claude Code connection | C8c |
| Actual Claude Code rehearsal | C8d |
| Formal HCP conformance and package qualification | C9 |
| Personal-data expansion, erasure and sensitive-data requirements | Separate prerequisites |
| Changes to `hcp-spec` | Separate upstream work |

The distinction between grant work in C8a and C8b is particularly important.

```text
C8a                                  C8b
-----------------------------        -----------------------------

What does a grant look like?         How is a grant issued?

How does a client read it?           What does it authorize?

What does the API return?            When does it expire?

What does the schema require?        How is it revoked?

What errors are returned?            How is it enforced and audited?
```

---

### Review decisions and December 18–25 comparison

Two independent reviewers checked the original draft (SHA-256
`33f43b00692156ef19694097991f3fdf30f5bef69cd5ddaa91c5a22ffe0acfad`).
The protocol reviewer covered schemas, bindings, audit and scope. The grant
reviewer traced authorization, consumers, failure states and recovery. Both
recommended amendments. The sensitive-work profile reflects the credential
and disclosure risks. The coordinator is the sole writer. The coordinator
thread reported GPT-6.3 Astra at extra high during review. Both reviewers
requested the inherited model at extra high. Their actual settings were
unobserved. Recheck changed decisions before runtime work and independently
review the frozen complete diff before final handoff.

Both reviews are accepted. Steps 2–5 own the tests-first sequence, explicit
optional semantics, private category snapshot, token/grant equality, release
guard, failure ordering, trusted names, discovery and wire assertions. Step 6
uses the existing controlled fixture. C8b owns the filter, pagination and
lifecycle changes below before the rehearsal. These decisions supersede the
starting draft's open questions. Carry forward unchanged Q7 safety controls.
Final authorization at handoff predates this revision. The December 18
own-grant schema referenced a bare grant, while CR emitted a plural wrapper.

The numbers below follow the supplied spec comparison. A spec difference
does not by itself establish a runtime gap.

| Items | Disposition and evidence |
|---|---|
| 1–2 | Step 5 protects explicit choice and names from trusted registration. Exercise the existing chooser and reject spoofed names. |
| 3–5 | Step 5 checks both resource parameters, actual grant types and precise OAuth errors. |
| 6–9 | Keep distinct persistence election, bearer credentials and registered Code + PKCE. Defer new channels, management keys, DPoP and request IDs. |
| 10 | Step 6 requires fresh reads to fail immediately after active revocation and after reopen. C8b owns expiry and repeated revocation semantics. |
| 11–12 | Step 3 rejects empty categories. Context results always include directives. Management query/get expansion is outside this slice. |
| 13–14 | Step 4 changes the client response only. Validate both shapes and forbid mixed results even where schemas allow extras. |
| 15 | Keep withdrawal regression coverage. D3 hard deletion remains separate and required before personal data. |
| 16–17 | Resolve optional read inputs in step 3. Track unrelated revision and credential error cases separately. |
| 18–19 | Steps 3 and 6 record categories at read time and verify grant IDs on issuance, reads and revocation. Check existing write results for regressions. C8b verifies expiry and notice correlation. |
| 20–21 | C8b separates protocol filters from richer Activity associations. Test inclusive bounds, oldest-first stable traversal, empty, unknown or expired cursor and missing/changed filters (422), other caller (403), changed limit, restart and current access per page. Define caller identity independently of session rotation. |
| 22 | C8b owns per-grant notification status and copy deadlines. Test that ending one grant cannot shorten another grant's copies. No full disclosure-summary claim here. |
| 23 | No sharing tool or permission. Track recipient reporting and [hosted model question](https://github.com/loyalagents/hcp-spec/issues/56) separately before expanding the host boundary. |
| 24 | Registry string `"2"`. Current source fixtures use preferences and work only. Refuse the retired name on new requests. No changes to retained data or trial roots. Assess migration before any affected dataset is adopted. |
| 25–28 | Defer document size advertising, import/export migration, conflict standing and import outcome codes. Preserve the existing portability assertions. Free-text duplicate reasons remain a known #104 gap. |
| 29–30 | Defer delegation and new transports. Keep management off MCP. |
| 31–32 | Informative guides and editorial material supply context only. |

Keep [#75](https://github.com/loyalagents/hcp-spec/issues/75), CR-Q9 before
sensitive real data, Provider Interop and formal qualification separate.
Experimental metadata cannot satisfy formal HTTP discovery or establish
independent-client conformance under §18.3.

## 4. Implementation checkpoints

### Checkpoint 1 — Establish the adoption baseline

**30–60 minutes** · Low risk

#### Objective

Establish the exact specification and implementation inputs before changing behavior.

#### Work

1. Confirm the CR starting commit and selected upstream commit.
2. Verify the selected upstream commit contains the merged changes from #95, #100, #102, #103 and #104.
3. Record the existing and proposed pins.
4. Establish the scoped requirements and acceptance-test matrix.
5. Inventory every affected runtime schema, fixture and consumer.
6. Resolve the independent plan findings above and confirm the amended boundaries.
7. Prepare an isolated CR implementation checkout, preserving existing worktrees, experimental stores and evidence.

#### Proposed documentation

```text
docs/plans/active/hcp-alignment/
    README.md
    c8-resolution-brief.md
    c8a-draft4-adoption.md       <-- This plan
    gap-analysis.md
    spec-questions.md
```

This plan owns execution details. At adoption, link the existing documents to it and preserve their historical decisions.

#### Validation

- Confirm Node `24.21.0` and pnpm `10.25.0`.
- Verify the existing schema bundles against the currently adopted revision.
- Establish a focused baseline for the affected HCP suites.
- Identify existing failures independently of the proposed changes.

#### Exit criteria

- [x] Exact source and specification revisions recorded.
- [x] Scope and deferred requirements agreed.
- [x] Both independent reviews received and amendments incorporated.
- [x] Baseline evidence recorded.
- [x] No existing personal or demo state modified.

**Checkpoint report**

The amended plan at SHA-256
`8124c07b4eaf74f30ba2b9f784895ad7a987dfe5293adc91dec5e366c7e03e46`
passed a separate read-only recheck before runtime edits. The reviewer
requested the inherited model at extra high, with actual settings unverified.
Toolchain, frozen offline install, Prisma generation and backend build passed
on Node 24.21.0 and pnpm 10.25.0. Four baseline tests passed using isolated
loopback TLS after sandbox socket denial. The old nine runtime and nineteen
test schemas matched the December 18 source by JSON value.

---

### Checkpoint 2 — Update schemas and establish the new contracts

**1.5–2 hours** · Medium risk

#### Objective

Make the selected specification independently testable inside Context Router.

```text
           hcp-spec @ 3b35be43
                    |
          +---------+---------+
          |                   |
          v                   v
    Runtime schemas     Independent test
                         schema fixtures
          |                   |
          v                   v
    CR implementation   Contract validator
          |                   |
          +---------+---------+
                    |
                    v
             Compare actual
             wire responses
```

#### Work

##### 2.1 Add contract tests first

Write and run the new tests against the built baseline before touching the
runtime bundle. The shared URI definition is executable validation. Repeat
the red/green sequence on each subsequent behavioral change. Verify malformed
`urn:` and valid but unsupported `urn:custom:category` separately. Protect
the nonempty client name and the restrictive local descriptor overlays.

Add tests that establish the new requirements before changing the corresponding runtime behavior.

- Empty category arrays fail validation.
- Own-grant responses contain `grant` and `directives`.
- Management lists retain `grants`.
- Query and get return the correct disclosure shapes.
- The updated common schema rejects malformed category identifiers.
- Schema references resolve entirely within the bundled documents.

Capture expected failures before correcting the implementation.

##### 2.2 Refresh runtime schemas

The current runtime bundle contains nine documents. Two have changed upstream.

| Schema | Change |
|---|---|
| `common.json` | Stricter category URI syntax and nonempty client names |
| `operations/query-request.json` | Minimum one category when an array is supplied |

Refresh all nine documents from the selected revision and verify that the other seven remain equivalent.

##### 2.3 Expand independent schema coverage

Refresh the existing nineteen test documents against the selected revision.

Add the following nine documents to support independent verification of the demonstrated routes.

```text
operations/query-request.json
operations/query-result.json
operations/get-entry-request.json
operations/get-entry-result.json
operations/read-own-grant-result.json
operations/grants-list-result.json
operations/audit-read-result.json
grant.json
directive.json
```

The test bundle now contains **28 independent test documents**.

The runtime bundle can remain small. The independent test bundle should verify the actual protocol objects returned by CR.

#### Primary files

```text
apps/backend/src/infrastructure/hcp-experiment/
    mcp-core-schemas.json
    core-contract.ts

apps/backend/test/local-database/hcp-experiment/
    fixtures/draft4-schemas.json
    candidate-contract.cjs
    read-contract.test.cjs
    mcp.test.cjs
```

Rename the independent fixture to a revision-neutral name and retain its explicit source revision inside the document.

#### Validation

- Compare every bundled schema against its upstream JSON value.
- Compile all schema references using the existing JSON Schema validator.
- Check actual descriptor provenance and local references.
- Run affected existing write, policy and portability schema checks.

If a refreshed schema reveals an unrelated implementation gap, record it and assess it before proceeding. Do not weaken the existing test to make the upgrade pass.

#### Exit criteria

- [x] Runtime schemas sourced from the selected revision.
- [x] Independent fixtures sourced from the same revision.
- [x] No runtime dependency on a sibling repository or network.
- [x] New behavioral requirements reproduced by failing tests.
- [x] Unrelated schema regressions identified and dispositioned.

**Checkpoint report**

The first nine focused cases reproduced eight expected failures, covering
descriptor provenance, category bounds, optional descriptions, the private
audit snapshot and the client grant. Malformed category syntax already
failed safely. All 9 runtime and 28 test documents match the selected upstream
commit by JSON value. The independent fixture compiles every document.
Existing portability checks still pass within their scope. See items 25–28.

---

### Checkpoint 3 — Align query and get

**2–3 hours** · Medium risk

#### Objective

Make the existing HTTP and MCP read operations agree with the updated Core requirements.

#### 3.1 Fix empty-category handling

This is the clearest behavioral change.

```text
                 Query request
                       |
                       v
              Valid credentials?
                /            \
              No              Yes
              |                |
             401               v
                       Categories field
                     /        |         \
                 Omitted      []       Nonempty
                    |          |           |
                    v          v           v
               Expand to    Invalid     Validate
               approved     request     categories
               categories                  |
                    |                      |
                    +----------+-----------+
                               |
                               v
                     Authorization checks
                               |
                               v
                       Relevant entries
                               |
                      +--------+--------+
                      |                 |
                   Matches          No matches
                      |                 |
                      v                 v
                   Results          entries: []
                      |                 |
                      +--------+--------+
                               |
                         Durable audit
```

Change the shared read validation, static diagnostic message and MCP descriptor together.

The existing `core-contract.ts` reconstructs the categories property. Preserve the upstream `minItems` constraint when applying CR-specific limits.

#### 3.2 Reconcile optional fields

Review the updated [§4.1.1](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/source/s4.md#411-processing-requirements) rules for absence and null.

| Field | Proposed treatment |
|---|---|
| `query` | Required, nonblank |
| `purpose` | Required, exact absolute URI |
| `purposeDescription` | Apply the new optional-member semantics |
| `categories` | Preserve explicit omission semantics and reject empty lists |
| `maxEntries` | Preserve default five and effective ceiling twenty |
| `ref` | Required for Context Client get |
| `version` | Preserve current-version default and explicit positive-integer validation |

For JSON inputs, normalize only `purposeDescription: null` to omission and
advertise it on the local MCP inputs. The upstream schema has a string-only
property. Keep its exact bytes by JSON value and document this local application
of §4.1.1. Reject explicit null for categories, maxEntries and version because
omission selects a search scope, limit or current version. A URL parameter
containing the text `null` remains text. Test both bindings and required fields.

Record all categories held at disclosure in the private read event, separately
from the visible categories on the client projection. Keep withheld memberships
out of `entry.classification.categories` and use opaque refs for entry IDs.
Applicable directives still appear in full under §6.4 and can name a withheld
category. CR-Q9 remains open before sensitive real data.
Check a two-category entry with one
authorized category through query/get, then recategorize and restart. The old
event must remain unchanged. Check full stored events against the stored-event
definition and semantics, including actual categories, grant ID, purpose,
retrieval ID, directives and searched categories. A legitimate zero-match result
gets exactly one read event with an empty disclosure list. Invalid input gets none.

#### 3.3 Preserve existing authorization behavior

Preserve the following behavior.

- Purpose-specific grant selection.
- Entry-specific grant restrictions.
- Whole-query denial when standing rules block a requested category.
- Withholding of multi-category entries containing a blocked category.
- Historical and current version eligibility checks.
- Grant-scoped reference isolation.
- Relevance ordering and minimization.
- Durable audit and final disclosure authorization.

#### 3.4 Update the regression matrix

| Scenario | HTTP | MCP |
|---|---|---|
| Valid query, matching entry | 200 | Successful tool result |
| Valid query, no matching entry | 200 | Successful empty result |
| Omitted categories | Authorized search | Same |
| Empty category array | 422 | `malformed-request` |
| Malformed category URI | 422 | `malformed-request` |
| Unauthorized explicit category | 403 | 403 challenge |
| Unapproved purpose | 403 | 403 challenge |
| Standing-rule denial | 403 | Opaque tool denial |
| Invalid credential | 401 | 401 challenge |
| Revoked credential | 401 | 401 challenge |
| Valid get using the returned ref | 200 | Successful tool result |
| Foreign-grant ref | 403 | Opaque tool denial |
| Unknown ref | 403 | Opaque tool denial |
| Invalid version | 422 | `malformed-request` |

Assert raw HTTP status, problem media type and code, bearer challenge where
required and no submitted or stored values in diagnostics. On MCP separate
protocol errors from HTTP 401/403 and HTTP 200 tool errors. Check minimal
`insufficient_scope` hints only for advertised request scopes, no challenge
for a stored denial, and JSON equality of structured and text blocks. A retired
or unknown category must never be advertised as an obtainable scope.

#### Primary files

```text
disclosure.ts
core-contract.ts
mcp-contract.ts
mcp.ts
http.ts

read.test.cjs
read-contract.test.cjs
read-wire.test.cjs
mcp.test.cjs
mcp-parity.test.cjs
mcp-release.test.cjs
```

#### Validation

Run the focused read and MCP suites, including the existing parity and recovery wrappers.

Replace existing uses of `categories: []` as a successful empty-query fixture with legitimate zero-match requests where those tests are checking unrelated behavior.

That preserves the original regression coverage.

#### Exit criteria

- [x] Empty lists are rejected through both bindings.
- [x] Legitimate zero matches retain the complete result contract.
- [x] HTTP and MCP agree on authorization outcomes.
- [x] Invalid requests produce no successful retrieval audit.
- [x] No additional MCP tools are exposed.
- [x] Existing release, recovery and disclosure protections pass.

**Checkpoint report**

132 focused Node cases passed across HTTP, MCP, read recovery, wire
contracts and portability. They distinguish omitted, empty and no-match
queries, check structured and text results, and retain the private category
snapshot through historical get, recategorization and restart. The local
description overlay and URL string behavior are deliberate under §4.1.1.

---

### Checkpoint 4 — Align grant responses and consumers

**3–4 hours** · High risk

#### Objective

Implement the new role-specific grant response contract throughout CR.

This is the most consequential C8a checkpoint because the existing response is consumed internally during OAuth operations.

#### 4.1 Change the own-grant response

The Context Client currently receives a list. The examples below show envelope keys only. They are deliberately incomplete and must never serve as schema fixtures.

```json
{
  "grants": [
    {
      "grantId": "...",
      "access": []
    }
  ],
  "directives": []
}
```

The client will receive one grant with applicable directives.

```json
{
  "grant": {
    "grantId": "...",
    "access": []
  },
  "directives": []
}
```

Management keeps its list.

```json
{
  "grants": []
}
```

#### 4.2 Update the producer and consumers together

```text
             AuthorizationRepository
                    ownGrant()
                        |
                 {grant, directives}
                        |
          +-------------+-------------+
          |             |             |
          v             v             v
     HTTP response   OAuth logic   Claude helper
          |             |             |
          v             v             v
     API consumers   Token issue   Validate scope
                     and refresh   before launch
```

| Component | Required work |
|---|---|
| `authority.ts` | Return the singular projected grant |
| `http.ts` | Update grant access consumption during approval |
| `oauth.ts` | Update grant projection used during token issuance and refresh |
| `trial-protocol.mjs` | Validate the singular response and exact permitted grant |
| `authorize-host.mjs` | Exercise updated own-grant verification |
| `claude-offline-probe.mjs` | Preserve correct separation of management and context operations |
| Backend and browser tests | Update role-specific assertions |

Introduce a small explicit TypeScript result type for the two response shapes where practical. This should make accidental interchange harder without introducing a new abstraction layer.

#### 4.3 Protect grant confidentiality

Retain every applicable field in the client projection.

- Only the grant associated with the presented credential.
- The appropriate client-specific subject identifier.
- Approved actions, categories and purposes.
- Applicable directives, including an empty list when none apply.
- Grant-relative references for any entry narrowing.

It must never disclose another grant, management-only entry identifiers or unrelated credentials.

#### 4.4 Test multiple independent grants

```text
                Synthetic subject
                       |
           +-----------+-----------+
           |                       |
        Client A                Client B
           |                       |
       +---+---+                   |
       |       |                   |
      A1      A2                  B1

 Token A1  -> ownGrant() -> A1 only
 Token A2  -> ownGrant() -> A2 only
 Token B1  -> ownGrant() -> B1 only

 Management credential -> [A1, A2, B1]
```

Revoke A1 and check all three credentials again.

```text
 Token A1  -> 401
 Token A2  -> Still authorized
 Token B1  -> Still authorized
```

#### Validation

Run the affected tests in each area.

- Authority and consent.
- OAuth issuance and exchange.
- Persistent refresh and rotation.
- Grant isolation.
- Read and write consumers.
- Governance and notification consumers.
- Crash recovery and restart.
- Claude helper and source-host integration.
- OAuth browser interaction.

After serialization and immediately before sending the client grant response,
revalidate the same token and grant using the existing JSON handoff callback.
Inject token-only and grant expiry during serialization. Require 401 with no
singular or plural grant, directives, refs, private IDs or credential values.

Require a UUID URN grant ID and exact agreement among approved access, token
`authorization_details`, projected grant access and the helper's expected
temporary read-only permission. Reject mixed/old envelopes, malformed, widened,
persistent, refreshed or expired credentials. Keep management callers plural.
Independently test narrowed persistent token rotation and reopen, including
stable grant-local refs and no private IDs in token or client result.

This checkpoint exercises the existing lifecycle. C8b owns changes to that lifecycle.

#### Exit criteria

- [x] Own-grant response matches the new schema.
- [x] Management list remains correct.
- [x] All actual consumers use the appropriate shape.
- [x] OAuth issuance and refresh still function.
- [x] Narrowed entry references remain protected.
- [x] Revocation of one grant leaves independent grants unaffected.
- [x] No compatibility response is introduced.

**Checkpoint report**

Four initial failures included two releases that incorrectly returned 200
when the grant or token expired during serialization. After the singular
projection and final credential check, 13 targeted cases passed. These cover
the real helper with controlled clients, A1/A2/B isolation, refresh, opaque
narrowing, restart, expiry and revocation. The management-only list stays
plural. The helper refuses mixed forms or a broader token or grant.

---

### Checkpoint 5 — OAuth, HTTP and discovery alignment

**2–3 hours** · Medium to high risk

#### Objective

Make the selected protocol version and authorization requirements explicit and verifiable by the connecting client.

#### 5.1 Verify OAuth behavior

The updated specification confirms that Authorization Code + PKCE is sufficient for our selected flow.

```text
 Claude integration                  CR provider
        |                                 |
        |  Authorization request          |
        |  + resource                     |
        |  + PKCE challenge               |
        |  + requested access             |
        |-------------------------------->|
        |                                 |
        |                    Human consent|
        |                                 |
        |       Authorization code        |
        |<--------------------------------|
        |                                 |
        |  Code + verifier + resource     |
        |-------------------------------->|
        |                                 |
        |  Access token                   |
        |  + authorization_details        |
        |<--------------------------------|
        |                                 |
        |  GET /v2/grants                 |
        |-------------------------------->|
        |                                 |
        |  {grant, directives}            |
        |<--------------------------------|
```

Preserve the existing Code + PKCE implementation and correct specific error mappings.

| Scenario | Required outcome |
|---|---|
| Correct provider resource | Accepted |
| Missing resource | `invalid_target` |
| Foreign resource | `invalid_target` |
| Unsupported category scope | `invalid_scope` |
| Retired category scope | `invalid_scope` |
| Invalid `authorization_details`, including a retired category | `invalid_authorization_details` |
| Both request forms, neither form or invalid PKCE challenge | `invalid_request` |
| Person declines consent | `access_denied` |
| Unsupported grant type | `unsupported_grant_type` |
| Invalid PKCE verifier | Exchange rejected |
| Replayed authorization code | Exchange rejected |
| Scope-only request without purposes | Explicit selection or refusal |
| Unauthorized widening | Rejected |

Test both request forms at authorization and fresh real credentials for code
exchange and refresh. Use the configured provider resource at each step.
Missing or foreign resource gives `invalid_target`. Retired
`purchase_history_preferences` gives `invalid_scope` as a scope and
`invalid_authorization_details` in authorization details. Validate the exact callback and
state before any redirect. Use safe local errors for untrusted requests.
Post authorization failures for verified clients as specified in checkpoint 7.
Never echo unsafe input or leak tokens. Check persisted state and replay after
failure, including unaffected A2/B grants. Avoid consuming a code or rotating
a refresh credential on a bad target. Preserve existing reuse defenses.

A scope-only request must require an actual purpose selection. Try omission
and a second choice and check the exact authorization, token, grant and issue
event. Client and operator names come only from registration. Reject spoofed
name fields and check names on consent and in the grant list.

Do not weaken redirect validation, credential binding, consent separation or safe error handling to produce more specific errors.

#### 5.2 Verify HTTP contracts

Verify each demonstrated HCP HTTP operation.

- Send and verify `HCP-Version: 2.0-draft-4`.
- Reject explicitly unsupported versions.
- Return successful JSON-LD responses.
- Return structured problem details on errors.
- Preserve version headers on 204 and error responses.
- Keep management credentials and Context Client credentials separate.

We should retain the specification's allowance for headerless legacy requests without building a compatibility mechanism.

#### 5.3 Establish bounded discovery metadata

MCP discovery currently directs the client here.

```text
/experiment/capabilities
```

Formal HCP discovery uses a different location.

```text
/.well-known/hcp-configuration
```

There is a complication. Formal discovery requires conformance declarations that CR cannot yet truthfully make.

Improve the existing experimental discovery surface for this milestone.

Expose accurate values for the following fields.

- HCP version.
- Provider identity.
- Supported categories and registry version.
- OAuth resource metadata.
- HTTP endpoints used by the demonstration.
- MCP endpoint.
- Retrieval minimization method.
- Experimental status.

```text
             MCP server/discover
                      |
                      v
             Experimental metadata
                      |
          +-----------+-----------+
          |           |           |
      HCP version   Endpoints   Categories
          |           |           |
          +-----------+-----------+
                      |
               Client verifies
               expected contract
```

Follow the experimental pointer in the controlled test client. Verify provider,
version, exact protected resource, actual endpoints, category names and
sensitivity, registry string `"2"`, lexical retrieval and empty claims. Refuse
mismatches in the fixture. C8c owns launch-helper verification before authorization.
Keep the well-known HCP endpoint unpublished.

Leave formal discovery publication and conformance claims to C9 unless the C8c investigation establishes a concrete need for the well-known endpoint.

This is a deliberate, documented limitation of the synthetic demonstration.

#### Primary files

```text
oauth.ts
http.ts
mcp.ts
policy.ts
mcp-contract.ts

oauth.test.cjs
persistent.test.cjs
source-host.test.cjs
mcp.test.cjs
```

#### Exit criteria

- [x] OAuth grant types and metadata are accurate.
- [x] Resource and scope errors follow the selected contract.
- [x] HTTP version and media-type behavior is verified.
- [x] MCP discovery identifies the intended provider and version.
- [x] No unsupported conformance claim is introduced.
- [x] No additional authorization flow is required.

**Checkpoint report**

Three initial OAuth failures reproduced generic errors and consumption of
valid credentials on bad targets. All 24 OAuth and persistence cases passed
after validation moved ahead of code and refresh lookup using the provider's
parsed request. Recheck this ordering on library upgrades. The old discovery
response lacked a version. All 8 source-host tests now pass with the
experimental pointer. C8c must use the provider base URL as the resource
and the separate MCP URL for tool calls. Check the host's actual behavior
before a live rehearsal.

---

### Checkpoint 6 — Integrated verification and handoff

**1–2 hours of active work, plus review and CI time** · Medium risk

#### Objective

Verify the complete C8a change against a frozen candidate and establish the boundary for C8b.

#### 6.1 Run a controlled end-to-end scenario

Use the existing synthetic source and controlled test clients.

```text
 Initialize isolated synthetic provider
                  |
                  v
       Discover supported protocol
                  |
                  v
       OAuth Code + PKCE exchange
                  |
                  v
         Read client's own grant
                  |
                  v
          Query allowed memory
                  |
                  v
        Get memory by returned ref
                  |
                  v
       Attempt out-of-scope query
                  |
                  v
         Inspect management audit
                  |
                  v
          Revoke active grant
                  |
                  v
         Confirm fresh read fails
                  |
                  v
           Restart and recheck
```

Extend the existing source-host fixture, with isolated HTTPS, SQLite and
a controlled Code + PKCE client. Verify approved preferences, denied work
scope, opaque unknown ref, audit correlation and one revocation. Use the
provider resource on both requests and the separate MCP URL on tool calls.
The existing helper uses structured details, a maximum 900-second grant and
no refresh token. C8b constrains the demo before issuance. A fresh read with
the revoked credential and a read without credentials must both fail. Verify
persistent refresh refusal separately. C8c checks actual operator attribution,
host resource, purpose and reconnect behavior before C8d. No live Claude or
installed application is needed in C8a.

The controlled fixture passed the sequence above. Its one-use initializer
has a different grant ID. The test identifies it explicitly, then checks
exactly one client issuance, three successful reads (including one after
reopen) and one revocation under the same client grant. Denied reads add
no successful disclosures. The pinned browser passed all 15 OAuth and
source cases with isolated profiles.

#### 6.2 Final validation matrix

| Validation | Required |
|---|---|
| Independent schema comparison | Yes |
| Shared authorization tests | Yes |
| HTTP and MCP contract tests | Yes |
| OAuth and credential isolation | Yes |
| Grant-consumer regressions | Yes |
| SQLite restart and recovery | Yes |
| Affected browser integration tests | Yes |
| Controlled Claude helper tests | Yes |
| Documentation links and affected readers | Yes |
| Independent complete-diff review | Yes |
| Applicable exact-candidate Product CI | Yes, following publication authorization |
| Full local migration gate | Only if a specific evidence gap requires it |
| Installed application qualification | C8c/C8d |
| Live Claude/model execution | C8d |

Use the exact toolchain and frozen dependencies, generate Prisma and rebuild
the backend before tests that load dist. Run the affected local-database HCP
Jest wrappers and direct Node cases during iteration, including the controlled
source-host and recovery fixtures. Run the OAuth and source browser suites
with the pinned browser. Record results and pending final checks at each
checkpoint. Check affected document readers, links and whitespace. No full
local migration gate is selected absent an additional evidence gap.

#### 6.3 Record adoption

Record the adoption in the existing references.

- Previous and new requirements pins.
- Previous and new adoption materials pins.
- Merged upstream changes assessed.
- Implemented requirements.
- Remaining requirements assigned to C8b, C8c and C9.
- Test results and exact candidate identity.
- Any remaining specification ambiguities.

Keep historical trial evidence intact.

#### 6.4 Review and freeze

Use one implementation writer and two independent review stages.

```text
       Proposed implementation plan
                    |
             Independent review
                    |
             Checkpoints 1-5
                    |
             Integrated tests
                    |
              Freeze candidate
                    |
        +-----------+-----------+
        |                       |
 Complete-diff review      Applicable CI
        |                       |
        +-----------+-----------+
                    |
               Human review
                    |
                C8b handoff
```

The finalization milestone is reached when known implementation corrections are resolved, the scoped tests pass and the documentation is ready.

Any subsequent correction renews affected evidence.

#### Local validation and review

The first frozen candidate from `a9168aed` passed all 27 HCP local-database
Jest suites (364 tests, including wrappers around the compiled Node cases)
and all 15 OAuth and source browser cases. Two fresh independent reviewers
checked the complete 39-path change, including untracked files, at SHA-256
`af0779942fe2c4fab0dce047d3235f87a7b83e509d6b69474ea40a6e35d3cdbe`.
Both requested the inherited model at extra high. Actual settings were
unverified. The coordinator remained the sole writer.

| Finding | Disposition |
|---|---|
| P1 · Clock crosses the deadline while resolving token bindings | Reproduced two stale 200 responses on the final lookup. Recheck persisted expiry after resolving grant references. Both short-grant and access-token cases now return a generic 401. |
| P2 · Malformed synthetic client grant accepted by the helper | Reproduced acceptance. Check the registered client and operator, subject and principal, UUID URNs, date strings and each directive before launch. The positive fixtures pass the independent schema. |
| P3 · Category confidentiality and omission wording | Limit the projection promise to entry classification and stable entry IDs. Preserve applicable directives and the CR-Q9 gate. Omission denies the whole request if a standing rule blocks any purpose-approved category. |

Both reviewers rechecked the affected changes and found no remaining
blockers. The corrected 40-path candidate before this evidence update was
`9a91c9f944118567aee00e82f6324d82c4c5be66c337bd5eed21de5aca01b08c`.
The 31 non-document paths are unchanged since review at
`e39fb7804935cce26206f00a9657ee0b66f1301344f8c2dec411115f83187ff9`.
Each digest hashes the sorted modified and untracked paths. Each record
uses the repo-relative path, a NUL byte, the file's lowercase SHA-256 hex
or `deleted`, then LF.

After rebuilding, 10 focused helper and expiry checks passed. The OAuth,
MCP, read and source Jest suites passed again (9 Jest tests). The follow-up
runs also passed 13 persistent-grant and 15 pinned-browser cases, plus 11
checks of write deadlines, governance, notifications and revocation. Counts
overlap across layers. Prior evidence carries forward for unchanged schema
values, data formats, non-token authority paths and unaffected UI behavior.
No migration, native code, installed artifact or CI routing changed.

Toolchain, changed-code formatting, whitespace, all 9 affected Markdown
files and the contract reference map passed local checks. Both schema
inventories matched the selected GitHub revision independently. The TLS
fixture still emits Node's IP server-name deprecation warning during its
loopback callback test. No live host, model or personal profile was used.

After the correction round, C8b should preserve the selected resource, separate client
and management responses, short-lived access and grant-specific audit IDs.
C8b must enforce the demo limits before issuance and align Activity and
revocation with current authority. C8c checks the real host and endpoints.
C8d requires fresh evidence. C9 retains formal discovery and qualification.

#### Exit criteria

- [x] Controlled end-to-end scenario passes.
- [x] All relevant focused checks pass.
- [x] Both specification pins updated consistently.
- [x] Independent review findings resolved.
- [ ] Applicable exact-candidate CI passes.
- [x] C8b dependencies explicitly documented.
- [x] No installed-app or live-host qualification claimed.

---

### Checkpoint 7 — Return OAuth failures to verified clients

Lucas approved checkpoints 7–10 after two independent Claude Code reviews
of [draft PR #229](https://github.com/loyalagents/context-router/pull/229)
at `27fb5af02f9608d56c8a9aa4b729a1b94147f4cf`. Both identified the
authorization error delivery gap. These checkpoints supersede the local-only
authorization error tests at that revision. They keep the same pin, source
profile, one writer and separate installed-app and live-run gates.

```text
/auth
  |
  +-- Unsafe callback, state or ambiguous envelope --> local refusal
  |
  +-- Verified registered client and form_post callback
        |
        +-- Invalid request, scope or resource --> error + state + iss
        |                                            |
        |                                      helper stops once
        |
        +-- Valid request --> consent --> code + state + iss --> /token
```

Write negative cases first. Preserve the registered HTTPS target, state,
issuer, origin, PKCE and exact form checks. For verified requests, return
only a fixed OAuth error code and correlation fields by form POST. Do not
reflect descriptions, scope, resource, credentials or untrusted destinations.
Malformed or duplicate callback fields, mixed success and error, wrong
origin, issuer or state must never permit exchange. The helper must stop
promptly on a valid error. Keep token-endpoint errors local and protect
retry and replay behavior. Exercise both request forms, real callback TLS,
browser auto-submit and the absence of grants or successful reads on error.
Include a signed-in localhost browser with the trial's pinned IP callback.
Check the issuer origin, exact error fields, cookie isolation and absence of
browser token requests when the resource is missing.
See [RFC 6749 §4.1.2.1](https://www.rfc-editor.org/rfc/rfc6749.html#section-4.1.2.1),
[form post](https://openid.net/specs/oauth-v2-form-post-response-mode-1_0.html)
and [issuer identification](https://www.rfc-editor.org/rfc/rfc9207.html#section-2).

**Local evidence.** The new browser test timed out on the previous build
waiting for a trusted error callback. The refusal and success cases passed in
nine focused tests after the fix, including the pinned browser and the real
helper against a synthetic source.

### Checkpoint 8 — Project the client grant and open the intended controls

- Add a stored-field sentinel test and verify the exact grant keys. Build
  the response from explicit public fields including the principal and
  requesting party. Preserve approved scope, legal retention, matching
  directives, opaque narrowed refs and the singular response. Keep delivery
  endpoints internal to the provider and management. Verify issuance,
  refresh, A1/A2/B isolation, recovery and revocation remain intact.
- Check outgoing matching directives against the pinned schema on the
  client grant route. If a retained directive is malformed, return a generic
  503 without leaking it or silently dropping a restriction. Keep management
  and revocation usable. Confirm recovery after removal of the bad directive.
- Replace the trial's obsolete grants path with the existing management
  view for the approved grant ID. Check the route opens the right grant
  and its revoke control in an authenticated synthetic session. Keep the
  manual decision and the provider's post-revocation check.

**Local evidence.** The initial sentinel escaped into the client grant.
Three focused authority cases and five HTTPS cases passed after projection,
including the private fields, notification setup, grant isolation, persistence,
narrowed references and trial controls. No live Claude process was started.

### Checkpoint 9 — Correct coverage claims and assign gaps

| Owner | Acceptance or limitation |
|---|---|
| C8a | The source exposes experimental discovery. The controlled test client verifies the document. The launch helper does not yet do this. Existing compatible version 4 stores may reopen and old events keep their original category snapshots. |
| C8b | Enforce the 900-second, read-only, single-purpose demo grant before issuance. Reject expansion or persistence without leaving a usable grant. Revoking an expired grant must preserve its status and emit no new revocation or notice. Record `expiredAt` at the original deadline. |
| C8b | Bind cursors to callers and all original filters, including omissions. Permit a changed limit. Keep Activity, copy deadlines and notice outcomes per grant. Sign each retry with a fresh `iat`, preserving event and `jti`. |
| C8c | Start with helper-provided bearer credentials. Validate discovery before opening authorization. Check actual resource spelling, registration and response mode before considering native OAuth. Keep strict matching until there is evidence for a change. |
| C8d | Use a fresh isolated source for rehearsal evidence. Preserve previous stores and trial roots. |
| Sharing-report owner before sharing or C9 qualification | The older report parser rejects `recipient.identifiedBy` and `statement`. A well-formed current report can fail with 422 before audit. Validate both identification methods, record prohibited reports exactly once with `permitted: false` and return 403. Reject malformed reports without an event. Track remaining report semantics in the gap analysis. |

### Checkpoint 10 — Validate, review and update the draft

Rebuild the backend. Run focused OAuth, grant and helper cases, the affected
HCP Jest wrappers and pinned browser tests. Check the edited Markdown,
contract references, formatting and whitespace. Freeze the candidate and
obtain two independent reviews covering the complete PR with emphasis on
these changes. Resolve findings and recheck affected evidence before the
single follow-up commit and push to #229. Preserve draft status. Product CI
on the new head and human merge review remain separate.

#### Correction round evidence

Two fresh reviewers examined the full diff from `a9168aed`, emphasizing
the changes since `27fb5af0`. Both were requested on the inherited model
at extra high effort. Actual settings were unverified. The coordinator
was the sole writer. Both reviewers verified the initial 16-path follow-up
at `821365a8ace62aee45a0e014717689ee9c70e7291d9cbc309ec7e042b67f76c1`.

| Review | Finding and resolution |
|---|---|
| OAuth and callback handling | The original error test used a fresh browser. Added a signed-in localhost case with the trial's pinned callback. A missing resource produces one error POST with the correct origin, state and issuer, no provider cookie and no browser token request. |
| Grants and contracts | Reproduced a 200 response containing a malformed retained directive. The client grant route now validates matching directives before disclosure and returns a generic 503 on failure. Management and revocation remain available. The other grant works again after removal of the invalid directive. |

Both reviewers rechecked the affected changes and reported no blockers.
The revised 18-path follow-up before this evidence note was
`a8fcbe836cdaabbf2a0f5100a96cef19ba05e7bb6e07e8eaf0bca917ef25f6e3`.
All 14 non-document paths remain at
`c4bbc8e05fc30245ccc0eee14319aba4f950b68aa9e3c2437df69996127cd7a2`.
These follow-up digests use the checkpoint 6 method relative to `27fb5af0`.

The backend build passed. Before the review follow-ups, eight affected
Jest suites passed (61 tests) and 42 persistence, notification and pinned
browser cases passed. After the directive guard and signed-in test, a
fresh build, 24 affected backend and helper cases and both OAuth browser
cases passed. Counts overlap. Earlier evidence carries forward for the
unchanged storage, MCP, query/get, issuance and browser lifecycle paths.
All nine runtime and 28 test schemas match the pin by JSON value. Checks
of formatting, whitespace, all nine affected Markdown files and contract
references passed. The loopback TLS fixture still emits Node's IP
server-name deprecation warning. Exact-candidate CI and human review
remain open. No installed app, live Claude Code session or model was used.

### Checkpoint 11 — Distinguish invalid authorization details

The [pinned draft §4.5](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md#45-category-vocabulary)
classifies a retired category in an authorization detail as a Core invalid
request (§5.5). The [OAuth profile §13.3](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/spec/2.0-draft-4/specification.md#133-grant-request)
uses [RFC 9396 §5](https://www.rfc-editor.org/rfc/rfc9396.html#section-5)
for the OAuth error code. This corrects the earlier mapping at `edf03e9e`.

- First exercise the provider and helper against unknown types, extra
  fields, missing required fields, wrong types and invalid values. Use
  `invalid_authorization_details` for these errors and for unparseable JSON.
  Accept that exact code in the verified callback. Keep the strict field
  set, origin, issuer, state and single-use checks.
- Require a nonempty `purposes` list on every [structured detail](https://github.com/loyalagents/hcp-spec/blob/3b35be43f98a4cd9c1e3f221ac4ff9c92732b2ad/schemas/2.0-draft-4/common.json#L520-L526),
  including a mixed request. Only scope strings proceed to purpose selection.
  Verify that direct review cannot supply a missing list for a client.
- At the token endpoint, map malformed details to a direct JSON 400
  with the same error code under [RFC 9396 §8](https://www.rfc-editor.org/rfc/rfc9396.html#section-8).
  Preserve the original code for a valid retry. Keep the existing limits
  on accepted token parameters.
- Test both request forms and neither form as envelope errors. Verify the
  exact form POST for missing or invalid PKCE, and local refusal for wrong,
  missing or duplicated `response_type`. Preserve resource and scope errors.
  No grant, code exchange or context read may result from a refusal.

### Checkpoint 12 — Exercise a person declining access

Use a fresh synthetic source, owned browser and real loopback authorization
helper. Sign in and press **Decline**. Exercise the provider's consent path
through [RFC 6749 §4.1.2.1](https://www.rfc-editor.org/rfc/rfc6749.html#section-4.1.2.1).
Require exactly one callback with `error=access_denied`, matching state and
issuer only. Confirm prompt helper refusal and no token request at the server.
Compare all grant history before and after decline. Only the existing revoked
fixture initializer grant may appear. No live Claude or model is needed.

### Checkpoint 13 — Review and publish the follow-up

Run the affected backend and browser tests plus the document, contract,
formatting and whitespace checks. Have two fresh reviewers check the
complete PR and the follow-up since `edf03e9e`. Resolve findings, repeat
affected checks and re-review any corrections before committing to the
existing draft. Leave exact-candidate CI and human merge review open.

| Follow-up owner | Decision |
|---|---|
| C8b | New policy writes and imports reject empty selectors. Retained directives are validated after matching. Corrupt `categories: []` or `operators: []` can bypass that check by matching nothing. Decide how to fail safely across grant, query and get without unnecessarily blocking unrelated clients. Test both selectors and preserve management and revocation. |
| C8c | Show only a fixed, allowlisted refusal reason in the terminal. Check the launcher's navigation timing on an immediate form POST and verify cleanup. The possible navigation race is unconfirmed. |
| Future client claims support | This synthetic profile rejects nonempty registered claims. Cover their projection when introducing support. |
| Sharing and C9 | Resolving the sharing-report incompatibility in checkpoint 9 is an entry condition for sharing or C9 qualification. |

#### OAuth follow-up evidence

The original provider returned `invalid_request` and the helper refused the
new code. Both regressions were reproduced before the fix. The first eight
focused cases and three browser cases then passed. Two fresh reviewers
examined the complete PR from `a9168aed`, including the six-path follow-up
to `edf03e9e` at `3923559da11d2f593cde14f69ae0fe3184422bcf2477d093b236c4fd9c8c65f0`.
Both were requested on the inherited model at extra high effort. Actual
settings were unverified. The coordinator remained the sole writer.

| Review finding | Resolution and evidence |
|---|---|
| Structured requests missing purposes reached consent | Reproduced a 303 for a mixed request and acceptance at direct review. Explicit details now require purposes at every stage. The scope-only chooser still works. |
| Invalid details at token exchange produced a 500 | Reproduced the error. The OAuth hook maps expected detail validation failures to a 400 JSON error. Retrying with the original code and correct parameters succeeds. |
| The decline test bounded navigation only | Added a five-second deadline for helper refusal and clear the timer during cleanup. The signed-in browser delivered one verified refusal. The server received no token request and the complete grant history stayed unchanged. |

Both reviewers rechecked the revised nine-path follow-up at
`7dea5642160d1a2b2ce977a600b6a40bdc734d8bd5b5a3bf0941cc31eccc1f38`
and reported no blockers. This evidence note is the only subsequent change.
The eight non-document paths remain at
`34d299b77eaab932d4cf6439dcd71533edc09b728b9f1a9edbb724910f432973`.
Digests use the checkpoint 6 method relative to `edf03e9e`.

The rebuild and 13 focused checks passed. Final local runs passed six
affected Jest suites (71 tests), 17 pinned browser cases, 13 persistence
cases and four additional read and write checks. Counts overlap across
layers. Toolchain, formatting, whitespace, links in all nine PR documents
and contract references passed. Unchanged schema and MCP evidence carries
forward. The loopback TLS fixture still reports Node's IP server-name
deprecation warning. No live host, model or installed app was exercised.
Exact-candidate CI and human merge review remain outstanding.

## 5. Implementation schedule

| Checkpoint | Effort | Risk |
|---|---:|---|
| 1. Baseline and plan review | 30–60 min | Low |
| 2. Schema adoption and contract tests | 1.5–2 hrs | Medium |
| 3. Query/get alignment | 2–3 hrs | Medium |
| 4. Grant response and consumers | 3–4 hrs | High |
| 5. OAuth, HTTP and discovery | 2–3 hrs | Medium–high |
| 6. Integrated validation and handoff | 1–2 hrs | Medium |
| **Total** | **10–15 hrs** | |

The grant-consumer checkpoint is the most likely source of unexpected work. The schema update itself should be straightforward.

Keep the checkpoints together in one PR so the protocol revision lands as a unit.

---

## 6. Selected scope decisions

| Decision | Decision for this plan |
|---|---|
| Which revision should we adopt? | Freeze `3b35be43` for C8a–C8d. |
| How much specification coverage should we implement? | Everything required by the demonstrated routes, with remaining capabilities explicitly tracked. |
| Should we publish formal discovery immediately? | Keep truthful experimental discovery until formal claims are justified. |
| Should we support the previous contracts? | No. Update producers and consumers together. |

### Definition of done

**C8a is complete when Context Router's synthetic HCP provider and its affected consumers implement the selected Draft 4 contracts, with verified behavior and clearly documented remaining obligations.**

C8b can then focus on exactly which permissions a person grants, how those permissions are enforced, how they change over time and how the person can inspect and revoke them.
