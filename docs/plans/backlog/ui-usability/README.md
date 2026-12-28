# Local UI usability

**Backlog.** The product owner and pilot coordinator prioritize blocked
tasks, misleading outcomes and privacy issues ahead of polish. The items
below require separate activation. See the [original usability exercise](https://github.com/loyalagents/context-router/blob/7e8f1c5a90084ba6a5623bf48f3c1186fb64422f/docs/plans/active/local-migration/08-local-ui/implementation.md#2026-10-04-user-run-browser-and-native-client-acceptance).

## Remaining options

- Show concise before/after values in collapsed history rows with full
  snapshots on expansion. Keep sensitive and unknown-sensitivity values masked.
- A dashboard action to restart the local runtime was explicitly deferred.
  Require authenticated confirmation, reuse the guardian, explain interruptions
  and fresh unlock, and retain menu guidance if the runtime is unreachable.
  Never restart or replay work automatically.
- The native menu could reflect verified model availability instead of offering
  a redundant download. Preserve explicit consent. Distinguish retryable checks
  from states requiring Restart and avoid a sleep warning for a missing model.
- Discovery of retained assistant executables is a separate option. Preserve
  version checks, executable validation and explicit selection.
- Review the [deferred demo editor proposals](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/active/demo-sidebar-redesign/activity-session.md#follow-up-review-corrections-2026-11-22)
  for effective field counts in Activity, per-category controls and automatic
  previews. Account for specific denials even when the maximum expands.
  Keep explicit confirmation for writes. Visible Activity already refreshes.
- Coordinate waiting feedback with [AI scheduling](../local-ai-scheduling/README.md)
  and destination or consent controls with [provider choice](../model-provider-selection/README.md).

## Shipped work and evidence limits

| Change | What remains relevant |
| --- | --- |
| [Rejected grants #170](https://github.com/loyalagents/context-router/pull/170) and [refresh after document apply #173](https://github.com/loyalagents/context-router/pull/173) | [Artifact D](../../active/colleague-pilot/plan.md#d-results-and-review-follow-up-2026-10-12) covered rejection and two response-injected refresh journeys. The latter do not establish real import or persistence. Preserve partial and uncertain results and refresh without replaying mutations. [Earlier review record](https://github.com/loyalagents/context-router/blob/9dc2cb9f902b302ec5a5b3218a75d64c7e516bd8/docs/plans/backlog/ui-usability/README.md#activated-slice-refresh-after-document-apply). |
| [Client names #181](../../active/mcp-client-names/README.md) and [permissions #187](../../../current/LOCAL_APPLICATION.md#current-user-flows) | History uses current names while stable IDs distinguish instances. Name changes confer no authority. |
| [Dashboard AI guidance #195](https://github.com/loyalagents/context-router/pull/195) and [native setup guidance #198](https://github.com/loyalagents/context-router/pull/198) | The [October demo and November personal rehearsal](../../active/colleague-pilot/assisted-alpha.md#current-delivery-and-demo-acceptance-2026-10-29) apply to `674750a`. The later native guidance merged at `a5d6a4d5`. The demo owner still needs installed and human evidence for its model-location and version-refusal messages. See the [manual paths](../../../useful/INSTALLED_MAC_APP.md#historical-demo-mode). |
