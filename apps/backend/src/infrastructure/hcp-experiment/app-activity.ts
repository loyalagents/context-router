import type { AccessChange, Category, Change } from "./app-contract";
import type { ClientRegistration } from "./authority";
import { scope } from "./app-access";
import { denied } from "./policy";

// Replay one chronological snapshot before reversing for display.
// Enrollment numbers belong to this profile and registration. Never infer the
// actor from today's connection or pass the underlying audit document to React.
export function projectAppActivity(
  clients: readonly ClientRegistration[],
  history: readonly any[],
) {
  const events: (Change | AccessChange)[] = [];
  const numbers = new Map<string, number>();
  const enrollments = new Map<
    string,
    { clientId: string; name: string; enrollment: number }
  >();
  type Request = { enrollmentId: string; category: Category };
  const requests = new Map<string, Request>();
  const grants = new Map<string, Request>();
  function project(event: any) {
    const { eventId, timestamp, eventType: type, data } = event;
    if (
      type === "context.created" ||
      type === "context.revised" ||
      type === "context.withdrawn"
    ) {
      events.push({
        eventId,
        timestamp,
        type,
        id: event.entryId,
        version: data.version,
        category: event.categories[0],
        sample:
          event.participants.initiator.id ===
          "urn:context-router:synthetic-initializer",
      });
      return;
    }
    const { enrollmentId, clientId, requestId } = data;
    if (!enrollmentId) return;
    if (type === "app.enrollment" && data.action === "enroll") {
      const registration = clients.find((c) => c.id === clientId);
      if (!registration || enrollments.has(enrollmentId)) denied();
      const enrollment = (numbers.get(clientId) ?? 0) + 1;
      numbers.set(clientId, enrollment);
      enrollments.set(enrollmentId, {
        clientId,
        name: registration.name,
        enrollment,
      });
    }
    const owner = enrollments.get(enrollmentId);
    if (!owner || (clientId !== undefined && owner.clientId !== clientId))
      denied();
    const { name, enrollment } = owner;
    const add = (
      change: Pick<AccessChange, "action" | "category" | "expiresAt" | "count">,
    ) => {
      events.push({
        eventId,
        timestamp,
        type: "access",
        name,
        enrollment,
        ...change,
      });
    };
    switch (type) {
      case "app.enrollment":
        if (!["enroll", "block", "unblock", "disconnect"].includes(data.action))
          denied();
        return add({ action: data.action });
      case "app.read-denied":
        return add({
          action: "deny",
          ...(data.category === undefined
            ? {}
            : { category: scope(data.category).category }),
        });
      case "app.requested": {
        const category = scope(data.category).category;
        requests.set(requestId, { enrollmentId, category });
        return add({ action: "request", category, expiresAt: data.expiresAt });
      }
      case "app.declined":
      case "app.request-expired":
      case "app.request-ended":
      case "grant.issued": {
        const request = requests.get(requestId);
        if (request?.enrollmentId !== enrollmentId) denied();
        const { category } = request;
        requests.delete(requestId);
        if (type === "app.declined")
          return add({ action: "decline", category });
        if (type === "app.request-ended")
          return add({ action: "request-ended", category });
        if (type === "app.request-expired")
          return add({
            action: "request-expired",
            category,
            expiresAt: data.expiresAt,
          });
        if (
          data.modality !== "provider-app" ||
          data.client.id !== owner.clientId
        )
          denied();
        grants.set(event.grantId, request);
        return add({
          action: "approve",
          category,
          count: data.versions.length,
          expiresAt: data.expiresAt,
        });
      }
      case "context.read":
      case "grant.revoked":
      case "grant.expired": {
        const grant = grants.get(event.grantId);
        if (grant?.enrollmentId !== enrollmentId) denied();
        const { category } = grant;
        if (type === "grant.expired")
          return add({ action: "expire", category, expiresAt: data.expiredAt });
        if (type === "grant.revoked")
          return add({ action: "revoke", category });
        if (
          data.release !== "attempted" ||
          data.receipt !== "unconfirmed" ||
          event.participants.initiator.id !== owner.clientId
        )
          denied();
        return add({
          action: Array.isArray(data.categoriesSearched) ? "query" : "get",
          category,
          count: event.disclosed.length,
        });
      }
    }
  }
  for (const event of history) project(event);
  return { events: events.reverse() };
}
