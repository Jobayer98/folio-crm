import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { MODULE_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { AuditRejected, validateEntry } from "../dist/audit/append.js";
import { TenancyModule } from "../dist/tenancy/module.js";
import { can, isAdministrator, permissions, permissionsOf } from "../dist/tenancy/permissions.js";
import { decodeCursor, encodeCursor } from "../dist/tenancy/cursor.js";
import { maskEmail } from "../dist/tenancy/invitations.js";
import { declaredCommandQuery, declaredPermissions } from "../dist/tenancy/pipeline.js";

const all = ["OWNER", "ADMIN", "MANAGER", "REP"];
const ownerAdmin = ["OWNER", "ADMIN"];
const notRep = ["OWNER", "ADMIN", "MANAGER"];
// Independent transcription of the role matrices in Tenancy §I (with BR-TEN-039), Customers §I, Leads §I, Sales §I Integrations §I and Calendar BR-CAL-009, and of the activity
// permissions in Engagement §G (every role logs and reads; the author edits; Owner and Admin archive).
const expected = {
  "workspace.settings.read": all,
  "workspace.settings.update": ownerAdmin,
  "workspace.erase": ["OWNER"],
  "workspace.mfa.manage": ["OWNER"],
  "support.access.decide": ["OWNER"],
  "members.read": all,
  "members.email.read": ownerAdmin,
  "members.role.update": ownerAdmin,
  "members.deactivate": ownerAdmin,
  "members.reassign": notRep,
  "invitations.manage": ownerAdmin,
  "teams.read": all,
  "teams.manage": ownerAdmin,
  "departments.manage": ownerAdmin,
  "roles.manage": ownerAdmin,
  "audit.read": ownerAdmin,
  "companies.read": all,
  "companies.create": all,
  "companies.update": all,
  "companies.reassign": notRep,
  "companies.archive": notRep,
  "companies.merge": notRep,
  "contacts.read": all,
  "contacts.create": all,
  "contacts.update": all,
  "contacts.reassign": notRep,
  "contacts.archive": notRep,
  "contacts.merge": notRep,
  "leads.read": all,
  "leads.update": all,
  "leads.create": all,
  "leads.assign": notRep,
  "leads.archive": notRep,
  "leads.convert": all,
  "scoring.manage": ownerAdmin,
  "pipelines.read": all,
  "pipelines.manage": ownerAdmin,
  "deals.read": all,
  "deals.update": all,
  "deals.create": all,
  "deals.reassign": notRep,
  "deals.archive": notRep,
  "activities.read": all,
  "activities.log": all,
  "activities.update": all,
  "activities.archive": ownerAdmin,
  "tasks.read": all,
  "tasks.create": all,
  "tasks.update": all,
  "integrations.read": ownerAdmin,
  "integrations.manage": ownerAdmin,
  "customization.manage": ownerAdmin,
  "tags.manage": notRep,
  "views.share": notRep,
  "data.import": notRep,
  "data.export": notRep,
  "records.share": notRep,
  "tickets.read": all,
  "tickets.write": all,
  "sla.manage": ownerAdmin,
  "conversations.read": all,
  "conversations.reply": all,
  "mailbox.connect": all,
  "automation.read": notRep,
  "automation.manage": ownerAdmin,
  "routing.manage": ownerAdmin,
  "inboxes.manage": ownerAdmin,
  "templates.manage": notRep,
  "consent.write": all,
  "segments.read": notRep,
  "segments.manage": notRep,
  "billing.read": ownerAdmin,
  "billing.manage": ["OWNER"],
  "products.manage": ownerAdmin,
  "targets.manage": notRep,
  "meetings.read": all,
  "meetings.write": all,
  "booking-pages.manage": all,
};

// TC-TEN-001 Role matrix. Covers AC-TEN-013, AC-TEN-016 (each role's permission list equals its column) and the
// unit side of AC-TEN-019 (every unticked pair is denied).
test("TC-TEN-001 role matrix grants exactly the specified permissions and denies the rest", () => {
  assert.deepEqual([...permissions].sort(), Object.keys(expected).sort(), "catalogue matches the specifications");
  for (const role of all) {
    for (const [permission, roles] of Object.entries(expected)) {
      assert.equal(can({ role }, permission), roles.includes(role), `${role} ${permission}`);
    }
    assert.deepEqual(
      [...permissionsOf({ role })].sort(),
      Object.keys(expected).filter((permission) => expected[permission].includes(role)).sort(),
      role,
    );
  }
  assert.equal(can({ role: "OWNER" }, "deals.delete-everything"), false, "unknown permissions are denied");
  assert.equal(can({ role: "owner" }, "workspace.settings.read"), false, "roles are exact");
});

// TC-TEN-013 BR-TEN-035: a custom role holds exactly its grants, nothing by its name, and nothing without its grants.
test("TC-TEN-013 a custom role holds exactly its grants", () => {
  for (const permission of Object.keys(expected)) {
    assert.equal(can({ role: "CUSTOM" }, permission), false, `no grants: ${permission}`);
  }
  const grants = new Map([["leads.read", "TEAM"], ["members.read", null], ["not.a.permission", null]]);
  const holder = { role: "CUSTOM", grants };
  assert.deepEqual(permissionsOf(holder).sort(), ["leads.read", "members.read"]);
  assert.equal(can(holder, "not.a.permission"), false, "a stored grant outside the catalogue is ignored");
  assert.equal(can(holder, "leads.update"), false);
  assert.equal(can({ role: "REP", grants }, "members.email.read"), false, "grants never widen a built-in role");
  assert.equal(isAdministrator(holder), false);
});

// TC-TEN-001 AC-TEN-057: every permission a controller declares exists in the table, and every workspace route in
// every Tenancy controller declares one, so no workspace handler can run without the pipeline. Routes outside a
// workspace are the known pre-membership operations only.
test("TC-TEN-001 every workspace route declares permissions that exist in the table", () => {
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, TenancyModule);
  let workspaceRoutes = 0;
  const outside = [];
  const ownResolution = [];
  for (const controller of controllers) {
    const base = Reflect.getMetadata(PATH_METADATA, controller);
    const prototype = controller.prototype;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      const handler = prototype[name];
      if (name === "constructor" || typeof handler !== "function") continue;
      const path = Reflect.getMetadata(PATH_METADATA, handler);
      if (typeof path !== "string") continue;
      const declared = declaredPermissions(handler);
      for (const permission of declared) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      assert.deepEqual(declaredCommandQuery(handler), [], `${name}: Tenancy commands accept no query parameters`);
      if (`${base}/${path}`.includes(":workspaceId") && declared.length === 0) {
        // BR-TEN-023: the pipeline hides a workspace awaiting erasure, so cancelling resolves its caller itself.
        ownResolution.push(`${controller.name}.${name}`);
      } else if (`${base}/${path}`.includes(":workspaceId")) {
        workspaceRoutes += 1;
      } else {
        outside.push(`${controller.name}.${name}`);
      }
    }
  }
  assert.equal(workspaceRoutes, 39);
  assert.deepEqual(ownResolution, ["TenancyController.cancelErasure"]);
  assert.deepEqual(outside.sort(), [
    "InvitationAcceptanceController.accept", "InvitationAcceptanceController.join", "InvitationAcceptanceController.preview",
    "TenancyController.create", "TenancyController.list",
  ]);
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

// TC-TEN-006 unit: the partly hidden address of INVITATION_EMAIL_MISMATCH (Tenancy §J) reveals one code point and the
// domain only, whatever the local part looks like.
test("TC-TEN-006 maskEmail shows the first character and the domain only", () => {
  assert.equal(maskEmail("sam.lee@example.test"), "s***@example.test");
  assert.equal(maskEmail("s@example.test"), "s***@example.test");
  assert.equal(maskEmail("élodie@example.test"), "é***@example.test");
  assert.equal(maskEmail("😀x@example.test"), "😀***@example.test", "one code point, not half a surrogate pair");
  assert.equal(maskEmail('"a@b"@example.test'), '"***@example.test', "the domain is after the last @");
});

// Cursor binding shared by member and invitation lists (review CR-1, BR-ANL-005 rule): a cursor decodes only for its
// own workspace and filter, and any malformed value is a 400, never an exception of another kind.
test("TC-TEN-008 cursors are bound to their workspace and filter", () => {
  const ws = "7f0c8a2e-3b1d-4c5e-9a6f-0d1e2f3a4b5c";
  const position = { at: "2026-12-05T09:30:00.123456Z", id: "2b4d6f80-1a3c-4e5f-8a9b-0c1d2e3f4a5b" };
  const cursor = encodeCursor(ws, "PENDING", position);
  assert.deepEqual(decodeCursor(cursor, ws, "PENDING"), position);
  const refused = (value, workspaceId = ws, filter = "PENDING") =>
    assert.throws(() => decodeCursor(value, workspaceId, filter), (error) => error.getStatus() === 400);
  refused(cursor, ws, "");
  refused(cursor, "00000000-0000-4000-8000-000000000000");
  for (const tampered of [
    { ...position, at: "2026-02-30T09:30:00.123456Z" },
    { ...position, at: "2026-12-05T09:30:00Z" },
    { ...position, id: "not-a-uuid" },
  ]) {
    refused(encodeCursor(ws, "PENDING", tampered));
  }
  for (const garbage of ["", "%%%", Buffer.from("[]").toString("base64url"), Buffer.from("null").toString("base64url")]) {
    refused(garbage);
  }
});

// AC-TEN-057 for Customers: every Customers route runs the workspace pipeline with a permission from the
// table, so no company or contact handler can run without authentication, membership and the role check.
test("TC-CUS-006 every Customers route declares permissions that exist in the table", async () => {
  const { CustomersModule } = await import("../dist/customers/module.js");
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, CustomersModule);
  const declared = [];
  for (const controller of controllers) {
    const base = Reflect.getMetadata(PATH_METADATA, controller);
    assert.match(base, /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const permissionsOfRoute = declaredPermissions(handler);
      assert.ok(permissionsOfRoute.length > 0, `${controller.name}.${name} runs the workspace pipeline`);
      for (const permission of permissionsOfRoute) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      const query = declaredCommandQuery(handler);
      declared.push(`${name}:${permissionsOfRoute.join("|")}${query.length ? `?${query.join("&")}` : ""}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "archive:companies.archive?expectedVersion", "archive:contacts.archive?expectedVersion", "create:companies.create",
    "create:contacts.create", "duplicates:companies.read", "duplicates:contacts.read", "get:companies.read",
    "get:contacts.merge|companies.merge", "get:contacts.read", "list:companies.read", "list:contacts.read",
    "merge:companies.merge", "merge:contacts.merge", "preview:companies.merge", "preview:contacts.merge",
    "restore:companies.archive", "restore:contacts.archive", "undo:contacts.merge|companies.merge", "update:companies.update", "update:contacts.update",
  ]);
});

// AC-TEN-057 for Leads: every Leads route runs the workspace pipeline with a permission from the table;
// only archive opts in to a command query (expectedVersion, D54).
test("TC-LEA-007 every Leads route declares permissions that exist in the table", async () => {
  const { LeadsModule } = await import("../dist/leads/module.js");
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, LeadsModule);
  const declared = [];
  for (const controller of controllers) {
    assert.match(Reflect.getMetadata(PATH_METADATA, controller), /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const permissionsOfRoute = declaredPermissions(handler);
      for (const permission of permissionsOfRoute) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      const query = declaredCommandQuery(handler);
      declared.push(`${name}:${permissionsOfRoute.join("|")}${query.length ? `?${query.join("&")}` : ""}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "activate:scoring.manage", "archive:leads.archive?expectedVersion", "assign:leads.assign", "convert:leads.convert", "create:leads.create", "duplicates:leads.read",
    "get:leads.read", "get:leads.read",
    "list:leads.read", "restore:leads.archive", "save:scoring.manage", "test:scoring.manage", "transition:leads.update", "update:leads.update", "versions:leads.read",
  ]);
});

// AC-TEN-057 for Sales: every pipeline and deal route runs the workspace pipeline with a permission from the table;
// only the archives and the contact removal opt in to a command query (expectedVersion, D54). No route deletes a
// pipeline, stage or deal (BR-SAL-026): those DELETE methods archive.
test("TC-SAL-007 every Sales route declares permissions that exist in the table", async () => {
  const { SalesModule } = await import("../dist/sales/module.js");
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, SalesModule);
  const declared = [];
  for (const controller of controllers) {
    assert.match(Reflect.getMetadata(PATH_METADATA, controller), /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const permissionsOfRoute = declaredPermissions(handler);
      assert.ok(permissionsOfRoute.length > 0, `${controller.name}.${name} runs the workspace pipeline`);
      for (const permission of permissionsOfRoute) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      const query = declaredCommandQuery(handler);
      declared.push(`${name}:${permissionsOfRoute.join("|")}${query.length ? `?${query.join("&")}` : ""}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "archive:deals.archive?expectedVersion", "archive:pipelines.manage?expectedVersion", "archiveStage:pipelines.manage?expectedVersion",
    "board:deals.read", "create:deals.create", "create:pipelines.manage", "createStage:pipelines.manage", "get:deals.read", "history:deals.read",
    "list:deals.read", "list:pipelines.read", "move:deals.update", "putContact:deals.update", "removeContact:deals.update?expectedVersion",
    "reopen:deals.update", "reorder:deals.update", "restore:deals.archive", "restore:pipelines.manage", "restoreStage:pipelines.manage", "update:deals.update",
    "update:pipelines.manage", "updateStage:pipelines.manage",
  ]);
});

// AC-TEN-057 for Engagement (TC-ENG-007): every activity and task route runs the workspace pipeline with a permission
// from the table; only the archive opts in to a command query (expectedVersion). No route deletes an activity
// (BR-ENG-012) or a task.
test("TC-ENG-007 every Engagement route declares permissions that exist in the table", async () => {
  const { EngagementModule } = await import("../dist/engagement/module.js");
  const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, EngagementModule);
  const declared = [];
  for (const controller of controllers) {
    assert.match(Reflect.getMetadata(PATH_METADATA, controller), /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const permissionsOfRoute = declaredPermissions(handler);
      assert.ok(permissionsOfRoute.length > 0, `${controller.name}.${name} runs the workspace pipeline`);
      for (const permission of permissionsOfRoute) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      const query = declaredCommandQuery(handler);
      declared.push(`${name}:${permissionsOfRoute.join("|")}${query.length ? `?${query.join("&")}` : ""}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "addReminder:tasks.update", "archive:activities.archive?expectedVersion", "cancelReminder:tasks.update?expectedVersion", "cancelTask:tasks.update", "completeTask:tasks.update", "createTask:tasks.create",
    "getTask:tasks.read", "listTasks:tasks.read", "log:activities.log", "reopenTask:tasks.update", "rescheduleReminder:tasks.update", "timeline:activities.read",
    "update:activities.update", "updateTask:tasks.update",
  ]);
});

// AC-TEN-057 for Automation: every route runs the workspace pipeline; a Manager reads, an Owner or Admin writes.
test("TC-AUT-002 every Automation route declares permissions that exist in the table", async () => {
  const { AutomationModule } = await import("../dist/automation/module.js");
  const declared = [];
  for (const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AutomationModule)) {
    assert.match(Reflect.getMetadata(PATH_METADATA, controller), /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const permissionsOfRoute = declaredPermissions(handler);
      for (const permission of permissionsOfRoute) assert.ok(permissions.includes(permission), `${name}: ${permission}`);
      assert.deepEqual(declaredCommandQuery(handler), []);
      declared.push(`${name}:${permissionsOfRoute.join("|")}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "activate:automation.manage", "create:automation.manage", "disable:automation.manage", "dryRun:automation.manage", "get:automation.read", "get:automation.read",
    "list:automation.read", "list:automation.read", "list:automation.read", "pause:automation.manage", "read:automation.read", "replace:routing.manage", "retry:automation.manage", "save:automation.manage",
    "test:routing.manage",
  ]);
});
