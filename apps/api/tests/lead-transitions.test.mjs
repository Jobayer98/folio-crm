import assert from "node:assert/strict";
import { test } from "node:test";
import { canTransition, isCorrection, isFinalLead, leadStatuses, transitionLeadInput } from "@folio/contracts/leads";

// TC-LEA-001 Unit: the BR-LEA-013 transition table, including every forbidden pair (the HTTP side is AC-LEA-008).
test("TC-LEA-001 exactly the BR-LEA-013 status changes are allowed", () => {
  const allowed = new Set([
    "NEW>CONTACTED",
    "NEW>QUALIFIED",
    "CONTACTED>QUALIFIED",
    "CONTACTED>NEW",
    "QUALIFIED>CONTACTED",
    "NEW>DISQUALIFIED",
    "CONTACTED>DISQUALIFIED",
    "QUALIFIED>DISQUALIFIED",
  ]);
  for (const from of leadStatuses) {
    for (const to of leadStatuses) {
      assert.equal(canTransition(from, to), allowed.has(`${from}>${to}`), `${from} -> ${to}`);
    }
  }
  // CONVERTED is reached only through conversion (M05), never through the table.
  for (const from of leadStatuses) assert.equal(canTransition(from, "CONVERTED"), false);
  assert.deepEqual(leadStatuses.filter(isFinalLead), ["CONVERTED", "DISQUALIFIED"]);
  assert.ok(isCorrection("CONTACTED", "NEW") && isCorrection("QUALIFIED", "CONTACTED"));
  assert.ok(!isCorrection("NEW", "CONTACTED") && !isCorrection("QUALIFIED", "DISQUALIFIED"));
});

test("TC-LEA-001 the reason belongs to DISQUALIFIED only, 1–500 code points with line breaks kept", () => {
  const parse = (body) => transitionLeadInput.safeParse({ expectedVersion: 1, ...body });
  assert.equal(parse({ toStatus: "DISQUALIFIED" }).success, false, "reason required");
  assert.equal(parse({ toStatus: "DISQUALIFIED", reason: "   " }).success, false, "blank");
  assert.equal(parse({ toStatus: "DISQUALIFIED", reason: "😀".repeat(501) }).success, false, "501 code points");
  assert.equal(parse({ toStatus: "DISQUALIFIED", reason: "😀".repeat(500) }).success, true, "500 code points");
  assert.equal(parse({ toStatus: "DISQUALIFIED", reason: "Line one\r\nLine two" }).data.reason, "Line one\nLine two");
  assert.equal(parse({ toStatus: "DISQUALIFIED", reason: "bad\u0007" }).success, false, "control characters");
  assert.equal(parse({ toStatus: "CONTACTED", reason: "why" }).success, false, "no reason for other statuses");
  assert.equal(parse({ toStatus: "CONTACTED" }).success, true);
  assert.equal(parse({ toStatus: "WON" }).success, false);
});
