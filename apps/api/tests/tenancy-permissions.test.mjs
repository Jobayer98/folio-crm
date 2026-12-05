import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_METADATA } from "@nestjs/common/constants.js";
import { AuditRejected, validateEntry } from "../dist/audit/append.js";
import { TenancyController } from "../dist/tenancy/controller.js";
import { can, permissions, permissionsOf } from "../dist/tenancy/permissions.js";
import { declaredPermissions } from "../dist/tenancy/pipeline.js";

const all = ["OWNER", "ADMIN", "MANAGER", "REP"];
const ownerAdmin = ["OWNER", "ADMIN"];
const notRep = ["OWNER", "ADMIN", "MANAGER"];
// Independent transcription of the role matrices in Tenancy §I, Customers §I, Leads §I and Sales §I.
const expected = {
  "workspace.settings.read": all,
  "workspace.settings.update": ownerAdmin,
  "workspace.erase": ["OWNER"],
  "members.read": all,
  "members.email.read": ownerAdmin,
  "members.role.update": ownerAdmin,
  "members.deactivate": ownerAdmin,
  "invitations.manage": ownerAdmin,
  "teams.read": all,
  "teams.manage": ownerAdmin,
  "audit.read": ownerAdmin,
  "companies.read": all,
  "companies.create": all,
  "companies.update": all,
  "companies.reassign": notRep,
  "companies.archive": notRep,
  "contacts.read": all,
  "contacts.create": all,
  "contacts.update": all,
  "contacts.reassign": notRep,
  "contacts.archive": notRep,
  "leads.read": all,
  "leads.update": all,
  "leads.create": all,
  "leads.assign": notRep,
  "leads.archive": notRep,
  "leads.convert": all,
  "pipelines.read": all,
  "pipelines.manage": ownerAdmin,
  "deals.read": all,
  "deals.update": all,
  "deals.create": all,
  "deals.reassign": notRep,
  "deals.archive": notRep,
};

// TC-TEN-001 Role matrix. Covers AC-TEN-013, AC-TEN-016 (each role's permission list equals its column) and the
// unit side of AC-TEN-019 (every unticked pair is denied).
test("TC-TEN-001 role matrix grants exactly the specified permissions and denies the rest", () => {
  assert.deepEqual([...permissions].sort(), Object.keys(expected).sort(), "catalogue matches the specifications");
  for (const role of all) {
    for (const [permission, roles] of Object.entries(expected)) {
      assert.equal(can(role, permission), roles.includes(role), `${role} ${permission}`);
    }
    assert.deepEqual(
      [...permissionsOf(role)].sort(),
      Object.keys(expected).filter((permission) => expected[permission].includes(role)).sort(),
      role,
    );
  }
  assert.equal(can("OWNER", "deals.delete-everything"), false, "unknown permissions are denied");
  assert.equal(can("owner", "workspace.settings.read"), false, "roles are exact");
});

// TC-TEN-001 AC-TEN-057: every permission a controller declares exists in the table, and every workspace route
// declares one, so no workspace handler can run without the pipeline.
test("TC-TEN-001 every workspace route declares permissions that exist in the table", () => {
  const prototype = TenancyController.prototype;
  let workspaceRoutes = 0;
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const handler = prototype[name];
    if (name === "constructor" || typeof handler !== "function") continue;
    const path = Reflect.getMetadata(PATH_METADATA, handler);
    if (typeof path !== "string") continue;
    const declared = declaredPermissions(handler);
    for (const permission of declared) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
    if (path.includes(":workspaceId")) {
      workspaceRoutes += 1;
      assert.ok(declared.length > 0, `${name} runs the workspace pipeline`);
    }
  }
  assert.equal(workspaceRoutes, 5);
});

// TC-AUD-003 Audit entry validation. Covers AC-AUD-006, AC-AUD-007 and BR-AUD-005.
test("TC-AUD-003 audit entries reject secret-like keys, oversized change sets and malformed names", () => {
  const entry = (changes, action = "membership.role-changed", entityType = "membership") => ({
    action,
    entityType,
    entityId: "00000000-0000-4000-8000-000000000001",
    changes,
  });
  for (const changes of [{ passwordHash: "x" }, { resetToken: "x" }, { nested: { clientSecret: "x" } }, { list: [{ hash: 1 }] }]) {
    assert.throws(() => validateEntry(entry(changes)), AuditRejected, JSON.stringify(changes));
  }
  // {"v":"…"} is 8 bytes of JSON around the value: 8184 characters make exactly 8 KiB.
  assert.doesNotThrow(() => validateEntry(entry({ v: "x".repeat(8184) })));
  assert.throws(() => validateEntry(entry({ v: "x".repeat(8185) })), AuditRejected);
  assert.throws(() => validateEntry(entry({ v: "é".repeat(4093) })), AuditRejected, "bytes, not characters");
  for (const action of ["Membership.created", "membership", "membership.role_changed", "membership.", `a.${"b".repeat(99)}`]) {
    assert.throws(() => validateEntry(entry({}, action)), AuditRejected, action);
  }
  assert.throws(() => validateEntry(entry({}, "workspace.created", "Workspace")), AuditRejected);
  assert.throws(() => validateEntry(entry([])), AuditRejected);
  assert.doesNotThrow(() => validateEntry(entry({ role: { old: "REP", new: "MANAGER" } })));
});
