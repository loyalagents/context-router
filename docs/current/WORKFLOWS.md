# Workflows

- Status: current
- Read when: changing AI-backed workflows or adding a new workflow-backed MCP tool
- Source of truth: `apps/backend/src/modules/workflows/**`,
  `apps/backend/src/domains/shared/ports/ai-structured-output.port.ts`,
  `apps/backend/src/mcp/tools/smart-search.tool.ts`,
  `apps/backend/test/e2e/workflows.e2e-spec.ts`, and
  `apps/backend/test/e2e/smart-search-graphql.e2e-spec.ts`
- Last reviewed: 2026-09-22 (smart search updated 2026-12-28)

## What Exists

The backend has a first-class workflow layer for AI-assisted, structured operations.

Current workflows:

- `PreferenceSearchWorkflow`, surfaced through `smartSearchPreferences`
- `SchemaConsolidationWorkflow`, surfaced through `consolidateSchema`

Supporting pieces:

- `AiStructuredOutputPort` for Zod-validated structured AI responses
- `VertexAiStructuredService` as the hosted implementation
- `PreferenceSchemaSnapshotService` for prompt-ready schema snapshots
- `WorkflowStepRecorder` for per-step timing and summaries
- `WorkflowsModule` for wiring workflows into the backend

These workflows are shared; the hosted composition supplies Vertex AI. The local
identity preview binds both AI ports to a fixed unavailable adapter that makes
no model call, and it has no listener. That preview proves composition only.
Separately selected model/MCP/UI and installed compositions now bind the
[qualified local adapter](../useful/LOCAL_MODEL.md); do not confuse the no-model
preview with the local product's AI capabilities or assume hosted fallback.

## Execution Pattern

The workflow pattern is:

1. Load typed data from the backend
2. Build a prompt from a stable snapshot
3. Call the structured AI port with a Zod schema
4. Validate or filter hallucinated output
5. Return typed results to the caller

When a caller supplies permission-grant filtering, as the MCP surfaces do, it
happens before prompt construction. The workflow layer itself does not impose
MCP grants on every caller.

## Surfaces and Authorization

The MCP `smartSearchPreferences` tool and authenticated GraphQL
`smartSearchPreferences` query share [`PreferenceSearchWorkflow`](../../apps/backend/src/modules/workflows/preferences/preference-search/preference-search.workflow.ts).
Both start with the definitions visible to the caller. The model adapter
determines [what enters the prompt](../../apps/backend/src/modules/workflows/preferences/preference-search/preference-search.prompt.ts).

| Adapter | Model input | How matches are selected |
| --- | --- | --- |
| Hosted (Vertex AI) | The query and filtered definitions. Stored preference values stay out of the prompt. | The model ranks slugs. The workflow loads preference rows after validating those slugs. |
| Local (`localSearchData`) | The query, compact definitions, readable active values and, when requested, readable suggestions. | The model ranks temporary numeric references. The workflow maps valid references back to the snapshot's slugs and reuses the loaded rows. |

The local workflow checks that a value belongs to a visible slug and applies
the caller's `filterReadableValues` before building the prompt. Without that
filter, the prompt receives no stored values, but the workflow still returns
matching rows to its caller. Both paths discard unknown and duplicate
matches, preserve model order and cap active and suggested rows separately.
The cap leaves matched definitions intact.

Without a location, search uses only global rows. With a location, an active
value for that location overrides the global value for the same definition.
Requested suggestions include both global and location-specific rows.

- **MCP** uses the [client's permissions](MCP_AUTHORIZATION.md). The
  [tool](../../apps/backend/src/mcp/tools/smart-search.tool.ts) filters slugs
  by target access and supplies a separate value filter for local inference.
  Before returning results it checks slug access again and reapplies any
  sensitive-value restrictions. MCP authentication and access logging apply.
- **GraphQL** uses the [dashboard user's identity](../../apps/backend/src/modules/workflows/preferences/preference-search/preference-search.resolver.ts)
  and a synthetic `__dashboard__` key. Both filters pass through that user's
  data. Dashboard search neither applies MCP client grants nor records MCP
  access events.

`/dashboard/search-lab` uses both exact and smart search. Exact search filters
the already-loaded GraphQL catalog/preferences in the browser by slug prefix,
category, or description. Smart search calls the GraphQL workflow surface and
can include suggestions and an optional location. `Run Both` compares these
paths and displays the model's query interpretation.

## Adding a New Workflow

Use the existing workflows as the template:

1. Define typed workflow input and output.
2. Define the Zod schema for the AI response.
3. Write a pure prompt-builder function.
4. Write workflow unit tests before implementation.
5. Implement the workflow class using `WorkflowStepRecorder`.
6. Register it in `WorkflowsModule`.
7. Add a thin MCP tool or other caller if the workflow needs an external surface.
8. Add e2e coverage for the exposed surface.

## Current Constraints

- Workflow outputs still use some repository-flavored shapes, especially for matched preference rows.
- The current prompt-building path depends on the schema snapshot service rather than a more generic request-object abstraction.
- Vertex AI is the only usable hosted structured-AI provider today. The local
  identity preview deliberately binds both AI ports to a fixed unavailable
  adapter and performs no model I/O.
