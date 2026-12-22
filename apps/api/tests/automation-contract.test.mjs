import assert from "node:assert/strict";
import { test } from "node:test";
import { automationLimits, checkRuleCondition, checkSteps, checkTrigger, entityOf, fillNote, ruleActions, ruleTriggers } from "@folio/contracts/automation";

const id = "0f0e7c1a-1111-4222-8333-444455556666";
const problemsOf = (result) => {
  assert.ok("problems" in result, JSON.stringify(result));
  return Object.keys(result.problems);
};

// TC-AUT-001 Unit (AC-AUT-001): the closed catalogue, every parameter's schema and the step limits.
test("TC-AUT-001 every trigger of the catalogue is accepted with its settings, and nothing else", () => {
  const sample = ({ type, options }) => ({ choice: options?.[0].value, integer: 3, time: "09:00", dateField: "custom.renewal" })[type] ?? id;
  for (const spec of ruleTriggers) {
    const required = Object.fromEntries(spec.parameters.filter((one) => one.required).map((one) => [one.key, sample(one)]));
    const full = Object.fromEntries(spec.parameters.map((one) => [one.key, sample(one)]));
    const bare = checkTrigger({ kind: spec.kind, ...required });
    assert.deepEqual(bare.trigger, { kind: spec.kind, ...required });
    assert.equal(bare.entity, entityOf(bare.trigger));
    assert.deepEqual(checkTrigger({ kind: spec.kind, ...full }).trigger, { kind: spec.kind, ...full });
    assert.deepEqual(problemsOf(checkTrigger({ kind: spec.kind, ...full, sql: "drop table leads" })), ["trigger.sql"]);
    for (const parameter of spec.parameters) {
      for (const bad of [null, "", "x", 366, {}, [id]]) assert.deepEqual(problemsOf(checkTrigger({ kind: spec.kind, ...full, [parameter.key]: bad })), [`trigger.${parameter.key}`]);
    }
    if (Object.keys(required).length) assert.deepEqual(problemsOf(checkTrigger({ kind: spec.kind })), Object.keys(required).map((key) => `trigger.${key}`));
  }
  for (const raw of [undefined, null, "lead.created", [], {}, { kind: "lead.deleted" }, { kind: "toString" }, { kind: 3 }]) assert.deepEqual(problemsOf(checkTrigger(raw)), ["trigger.kind"]);
  // A conversion has a trigger of its own.
  assert.deepEqual(problemsOf(checkTrigger({ kind: "lead.status-changed", to: "CONVERTED" })), ["trigger.to"]);
  assert.deepEqual(problemsOf(checkTrigger({ kind: "conversation.message-received", record: "DEAL" })), ["trigger.record"]);
  const relative = { kind: "relative-date", record: "DEAL", field: "expectedCloseDate", days: 0, when: "BEFORE", time: "23:59" };
  assert.ok("trigger" in checkTrigger(relative));
  assert.ok("trigger" in checkTrigger({ ...relative, field: "taskDue", days: 365 }));
  for (const time of ["24:00", "9:00", "09:60", "09:00:00", "09:00 "]) assert.deepEqual(problemsOf(checkTrigger({ ...relative, time })), ["trigger.time"]);
  for (const days of [-1, 1.5, "3"]) assert.deepEqual(problemsOf(checkTrigger({ ...relative, days })), ["trigger.days"]);
  for (const field of ["createdAt", "custom.Renewal", "custom.", "constructor"]) assert.deepEqual(problemsOf(checkTrigger({ ...relative, field })), ["trigger.field"]);
  assert.deepEqual(problemsOf(checkTrigger({ ...relative, record: "COMPANY" })), ["trigger.record"]);
});

const valid = {
  "create-task": { title: " Call them ", dueInDays: 0, assignee: { type: "owner" }, priority: "HIGH" },
  "assign-owner": { membershipId: id },
  "add-tag": { tagId: id.toUpperCase() },
  "remove-tag": { tagId: id },
  "set-field": { field: "custom.region", value: "North" },
  "add-note": { subject: "{{record.name}} by {{ rule.name }}", text: "On {{date}}\nthanks" },
  notify: { recipients: { type: "members", members: [id, id] }, message: "Look at this" },
};

test("TC-AUT-001 every action is accepted with its parameters and refuses values outside its schema", () => {
  assert.deepEqual(Object.keys(valid), ruleActions.map((action) => action.kind), "every action is covered");
  for (const [action, parameters] of Object.entries(valid)) assert.ok("steps" in checkSteps([{ action, ...parameters }], "LEAD"), action);
  const { steps } = checkSteps([{ action: "create-task", ...valid["create-task"] }, { action: "add-tag", ...valid["add-tag"] }, { action: "notify", ...valid.notify }], "LEAD");
  assert.equal(steps[0].title, "Call them");
  assert.equal(steps[1].tagId, id);
  assert.deepEqual(steps[2].recipients.members, [id], "each member once");

  const bad = [
    ["create-task", { title: "" }], ["create-task", { title: "x".repeat(201) }], ["create-task", { title: "two\nlines" }], ["create-task", { title: undefined }],
    ["create-task", { dueInDays: -1 }], ["create-task", { dueInDays: 366 }], ["create-task", { dueInDays: 1.5 }], ["create-task", { dueInDays: "1" }],
    ["create-task", { assignee: { type: "nobody" } }], ["create-task", { assignee: { type: "member" } }], ["create-task", { assignee: { type: "owner", membershipId: id } }],
    ["create-task", { priority: "URGENT" }], ["assign-owner", { membershipId: null }], ["add-tag", { tagId: "red" }],
    ["set-field", { field: "ownerMembershipId" }], ["set-field", { field: "custom.Region" }], ["set-field", { field: "custom.__proto__" }], ["set-field", { value: { a: 1 } }], ["set-field", { value: undefined }], ["set-field", { value: Number.NaN }],
    ["add-note", { subject: "{{record.email}}" }], ["add-note", { text: "{{constructor}}" }], ["add-note", { text: "x".repeat(2001) }],
    ["notify", { recipients: { type: "members", members: [] } }], ["notify", { message: "x".repeat(201) }],
    ["notify", { recipients: { type: "members", members: Array.from({ length: 21 }, (_, i) => `0f0e7c1a-1111-4222-8333-4444555566${String(i).padStart(2, "0")}`) } }],
  ];
  for (const [action, change] of bad) {
    const [key] = Object.keys(change);
    assert.deepEqual(problemsOf(checkSteps([{ action: "remove-tag", tagId: id }, { action, ...valid[action], ...change }], "LEAD")), [`steps[1].${key}`], `${action} ${JSON.stringify(change)}`);
  }
  for (const step of [null, "notify", {}, { action: "send-email", to: "a@example.com" }, { action: "delete-record" }]) assert.deepEqual(problemsOf(checkSteps([step], "LEAD")), ["steps[0].action"]);
  assert.deepEqual(problemsOf(checkSteps([{ action: "remove-tag", tagId: id, url: "http://example.com" }], "LEAD")), ["steps[0].url"]);
});

test("TC-AUT-001 limits: 1 to 10 steps, sizes, and what each record allows", () => {
  const tag = { action: "add-tag", tagId: id };
  for (const none of [undefined, null, [], {}, "x"]) assert.deepEqual(problemsOf(checkSteps(none, "DEAL")), ["steps"]);
  assert.equal(checkSteps(Array(automationLimits.steps).fill(tag), "DEAL").steps.length, 10);
  assert.deepEqual(problemsOf(checkSteps(Array(automationLimits.steps + 1).fill(tag), "DEAL")), ["steps"]);
  assert.deepEqual(problemsOf(checkSteps(Array(10).fill({ action: "set-field", field: "custom.notes", value: "x".repeat(4_000) }), "DEAL")), ["steps"]);
  // Only a lead's owner is a rule's to change, and only customers have a lifecycle stage.
  for (const entity of ["CONTACT", "COMPANY", "DEAL"]) assert.deepEqual(problemsOf(checkSteps([{ action: "assign-owner", membershipId: id }], entity)), ["steps[0].action"]);
  for (const [entity, allowed] of [["LEAD", false], ["DEAL", false], ["CONTACT", true], ["COMPANY", true]]) {
    assert.equal("steps" in checkSteps([{ action: "set-field", field: "lifecycleStage", value: "CUSTOMER" }], entity), allowed, entity);
  }
});

test("TC-AUT-001 conditions are filter trees or nothing; notes fill their fields once", () => {
  const fields = [{ key: "name", label: "Name", type: "text", operators: ["eq", "contains"], sortable: false }];
  assert.deepEqual(checkRuleCondition(null, fields), { condition: null });
  assert.deepEqual(checkRuleCondition(undefined, fields), { condition: null });
  assert.deepEqual(problemsOf(checkRuleCondition({ op: "and", children: [] }, fields)), ["condition.children"]);
  assert.deepEqual(problemsOf(checkRuleCondition({ op: "and", children: [{ field: "nope", operator: "eq", value: "x" }] }, fields)), ["condition.children[0].field"]);
  const values = { "record.name": "{{rule.name}}\u0000 $& Ada", "rule.name": "Follow-up", date: "23 Dec 2026" };
  assert.equal(fillNote("{{record.name}} / {{ rule.name }} / {{date}}", values), "{{rule.name}} $& Ada / Follow-up / 23 Dec 2026");
});
