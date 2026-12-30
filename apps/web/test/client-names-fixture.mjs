import { browserFixture } from "./browser-fixture.mjs";

export function clientNamesFixture(t, { last = false } = {}) {
  return browserFixture(t, { nextManual: last ? "none" : "prepared" });
}

export async function unlock(f, route = "/dashboard/permissions") {
  f.page.setDefaultTimeout(10000);
  await f.page.goto(f.ready.origin + route);
  await f.page.getByLabel("Unlock token").fill(f.bootstrap);
  await f.page.getByRole("button", { name: "Unlock local dashboard" }).click();
  await f.page.getByRole("button", { name: "Lock dashboard", exact: true }).waitFor();
}
export function clients(f) {
  return JSON.parse(f.cli("local-mcp.js", "list").stdout).result;
}
export function seed(f, client, suffix = "first") {
  const c = f.database.connect();
  try {
    c.run(
      "INSERT INTO mcp_access_events(id,user_id,occurred_at,client_key,surface,operation_name,outcome,correlation_id,latency_ms) VALUES(?,?,?,?,?,?,?,?,?)",
      [
        "access-" + suffix,
        f.identity.principalId,
        Date.now(),
        `local:${client.id}`,
        "TOOLS_CALL",
        "syntheticRead" + suffix,
        "SUCCESS",
        suffix,
        1,
      ],
    );
    c.run(
      "INSERT INTO preference_audit_events(id,user_id,subject_slug,occurred_at,target_type,target_id,event_type,actor_type,actor_client_key,origin,correlation_id,before_state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      [
        "audit-" + suffix,
        f.identity.principalId,
        "synthetic." + suffix,
        Date.now(),
        "PREFERENCE",
        suffix,
        "PREFERENCE_SET",
        "MCP_CLIENT",
        `local:${client.id}`,
        "MCP",
        suffix,
        JSON.stringify({ value: "masked-value" }),
      ],
    );
  } finally {
    c.close();
  }
}
