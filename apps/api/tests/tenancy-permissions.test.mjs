import assert from "node:assert/strict";
import { test } from "node:test";
import { can, permissionsOf } from "../dist/tenancy/permissions.js";

// TC-TEN-001 Role matrix for Tenancy permissions (Tenancy specification §I).
// Covers AC-TEN-013 (Managers and Reps cannot update settings). AC-TEN-016 and AC-TEN-057 extend this in M03-C03.
test("TC-TEN-001 role matrix grants Tenancy permissions exactly as specified and denies the rest", () => {
  const all = ["OWNER", "ADMIN", "MANAGER", "REP"];
  const expected = {
    "workspace.settings.read": all,
    "workspace.settings.update": ["OWNER", "ADMIN"],
    "workspace.erase": ["OWNER"],
    "members.read": all,
    "members.email.read": ["OWNER", "ADMIN"],
    "members.role.update": ["OWNER", "ADMIN"],
    "members.deactivate": ["OWNER", "ADMIN"],
    "invitations.manage": ["OWNER", "ADMIN"],
    "teams.read": all,
    "teams.manage": ["OWNER", "ADMIN"],
    "audit.read": ["OWNER", "ADMIN"],
  };
  for (const role of all) {
    for (const [permission, roles] of Object.entries(expected)) {
      assert.equal(can(role, permission), roles.includes(role), `${role} ${permission}`);
    }
    assert.deepEqual(
      permissionsOf(role),
      Object.keys(expected).filter((permission) => expected[permission].includes(role)),
      role,
    );
  }
  assert.equal(can("OWNER", "deals.delete-everything"), false, "unknown permissions are denied");
  assert.equal(can("owner", "workspace.settings.read"), false, "roles are exact");
});
