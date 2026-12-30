import { GENERAL_PROFILE } from "./fixtures";
import type { AuthorizationRepository } from "./authority";

export const editableStatement = (entry: any) =>
  entry.content.profile === GENERAL_PROFILE &&
  typeof entry.content.value === "string" &&
  ["person-declared", "model-inferred"].includes(
    entry.assertion.declarationType,
  ) &&
  ["active", "conflicted", "expired", "deprecated"].includes(
    entry.record.status,
  );
export function personStatement(
  authority: AuthorizationRepository,
  current: any,
  form: {
    value?: string;
    purpose?: string;
    expectedVersion?: number | string;
    category?: string;
  },
) {
  return {
    purpose: form.purpose,
    ...(current
      ? {
          expectedVersion: Number(form.expectedVersion),
          reason: "Person edited their statement",
        }
      : {
          schema: "https://hcp.example/spec/entry/2.0-draft-4",
          subject: { id: authority.accountId() },
          classification: { categories: [form.category] },
        }),
    content: {
      ...(current?.content ?? {
        profile: GENERAL_PROFILE,
      }),
      value: form.value,
    },
    assertion: { declarationType: "person-declared" },
    record: { provenance: { source: "person-input" } },
  };
}
