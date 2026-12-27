import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { handleAdminAuditLogs } from "../api/lib/adminConsoleHandlers.js";
import { handleSecurityAudit, readNginxSecurityAudit, securityAuditRange } from "../api/lib/adminSecurityAudit.js";

test("the selected day uses midnight in Brasília", () => {
  const now = Date.parse("2026-12-26T02:00:00Z");
  assert.deepEqual(securityAuditRange("2026-12-25", now), {
    from: Date.parse("2026-12-25T03:00:00Z"),
    to: Date.parse("2026-12-26T03:00:00Z"),
  });
  assert.equal(securityAuditRange("2026-12-26", now), null);
  assert.equal(securityAuditRange("2026-11-31", now), null);
});

test("Nginx audit reads retained denials and excludes ordinary requests and private headers", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "axecloud-security-audit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const blocked = {
    at: "2026-12-25T07:10:00+01:00",
    request_id: "a".repeat(32),
    method: "GET",
    path: "/api/admin-console/overview?private=value",
    status: 401,
    client_ip: "192.0.2.42",
    authorization_present: false,
    user_agent: "do not return",
  };
  await writeFile(join(directory, "axecloud-admin-security.log"), [
    JSON.stringify(blocked),
    JSON.stringify({ ...blocked, request_id: "b".repeat(32), status: 200 }),
    JSON.stringify({ ...blocked, request_id: "c".repeat(32), path: "/api/public-config" }),
    "{",
  ].join("\n"));
  await writeFile(join(directory, "axecloud-admin-security.log.2.gz"), gzipSync([
    JSON.stringify(blocked),
    JSON.stringify({ ...blocked, request_id: "d".repeat(32), status: 403 }),
    JSON.stringify({ ...blocked, request_id: "e".repeat(32), at: "2026-12-25T03:30:00+01:00" }),
  ].join("\n")));

  const { from, to } = securityAuditRange("2026-12-25", Date.parse("2026-12-26T06:00:00Z"))!;
  const result = await readNginxSecurityAudit(from, to, directory);
  assert.equal(result.availability, "ok");
  assert.deepEqual(result.rows.map(({ status }) => status), [401, 403]);
  assert.deepEqual(result.rows[0], {
    id: `nginx:${blocked.request_id}`,
    at: "2026-12-25T06:10:00.000Z",
    source: "nginx",
    action: "nginx.missing_authorization",
    ip: blocked.client_ip,
    route: "/api/admin-console/overview",
    method: "GET",
    status: 401,
  });
});

test("the regular audit excludes the actions selected by the security audit", async () => {
  const queries: URLSearchParams[] = [];
  const sb = createClient("https://example.test", "test", {
    global: { fetch: async (url) => {
      queries.push(new URL(String(url)).searchParams);
      return Response.json([]);
    } },
  });
  await handleAdminAuditLogs(sb, new URLSearchParams({ action: "auth.unauthorized_attempt" }));
  assert.deepEqual(queries[0].getAll("action"), [
    "not.in.(auth.unauthorized_attempt,auth.login_failed,auth.login_success)",
    "not.like.security.%",
    "eq.auth.unauthorized_attempt",
  ]);
  await handleSecurityAudit(sb, { from: 0, to: 86_400_000 }, "app");
  assert.equal(queries.find((q) => q.has("or"))?.get("or"), "(action.in.(auth.unauthorized_attempt,auth.login_failed,auth.login_success),action.like.security.%)");
  assert.match(queries.find((q) => q.has("event_type"))?.get("event_type") || "", /tenant.role-set/);
});
