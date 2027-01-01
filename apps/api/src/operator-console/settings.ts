import { randomUUID } from "node:crypto";
import { type SettingsSection, type SettingsValues, inNetworks, isSensitive, settingsChange, settingsPermission, settingsSchemas, settingsSections } from "@folio/contracts/platform-settings";
import { operatorRoles, operators } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { chooseDefaultPlan, plansOnSale } from "../billing/public.js";
import {
  EventHandlers, MailFailed, MailSender, OperatorDatabase, apiError, lockCandidate, lockSettings, mailBody, outbox, proposeSettings, refuseCandidate, settingsRow, storeSettings,
  type MailSettingsChosen, type SettingsRow, type StoredEvent, type Transaction,
} from "../platform/public.js";
import type { Source } from "./http.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import { parse } from "./requests.js";
import { keptDefaultPlan, loggedChange, sectionNames, testIsOver, testMeaning, testRuns } from "./settings-rules.js";
import type { OperatorEmailTest, OperatorSettings } from "./settings-types.js";
import type { OperatorContext } from "./sign-in.js";

export const emailSettingsTestDue = { type: "operator-console.email-settings-test-requested", version: 1 } as const;
const about = (section: SettingsSection) => ({ type: "settings" as const, id: section, label: `Platform settings: ${sectionNames[section]}` });
const nothingChanged = () => apiError(409, "NOTHING_CHANGED", "These settings are already like this.");

/** The settings of the whole platform (BR-OPS-042). One section is saved at a time, and a wrong field saves nothing. */
@Injectable()
export class Settings implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(MailSender) private readonly mail: MailSender,
  ) {}

  onModuleInit() {
    this.handlers.register({ name: "operator.email-settings-test", ...emailSettingsTestDue, sendsMail: true, run: (event) => this.test(event) });
  }

  get(source: Source): Promise<{ data: OperatorSettings }> {
    return this.console.run((tx) => this.read(tx, source));
  }

  /**
   * Saves one section, whole or not at all. New email settings are only noted here: they count once a test email went
   * out with them, and until then the old ones stay in use.
   */
  async update(section: SettingsSection, body: unknown, actor: OperatorContext, source: Source): Promise<{ data: OperatorSettings }> {
    const permission = settingsPermission(section);
    if (!actor.permissions.has(permission)) {
      await this.log.refused({ actor, source, action: "access.deny", resource: about(section), details: { permission, operation: "updatePlatformSettings" } });
      throw apiError(403, "OPERATOR_FORBIDDEN", "Your role does not allow this.", { permission });
    }
    const change = isSensitive(section) ? parse(settingsChange.sensitive, body) : { ...parse(settingsChange.ordinary, body), reason: undefined };
    const values = parse<SettingsValues[typeof section]>(settingsSchemas[section], change.values);
    if ("allowedNetworks" in values && !inNetworks(values.allowedNetworks, source.ip)) {
      const own = `Your own address${source.ip ? `, ${source.ip},` : ""} is not in this list. Add it, or you could not come back.`;
      throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { allowedNetworks: own });
    }
    const entry: LogEntry = { actor, source, action: section === "email" ? "settings.test-email" : "settings.update", resource: about(section), ...(change.reason !== undefined && { reason: change.reason }) };
    await this.log.attempt(entry, () =>
      this.console.run(async (tx) => {
        const row = await lockSettings(tx, section, change.version);
        await this.apply(tx, row, values, entry, actor.id);
      }),
    );
    return this.get(source);
  }

  private async apply(tx: Transaction, row: SettingsRow, values: SettingsValues[SettingsSection], entry: LogEntry, operatorId: string) {
    const { section } = row;
    if (section === "email") {
      // The version moves only once the test is accepted, so a second editor is told here.
      if (testRuns(row.candidate, new Date())) throw apiError(409, "VERSION_CONFLICT", "A test of other email settings is running. Load the latest and try again.");
      const changed = loggedChange(row.values, values);
      if (!changed) throw nothingChanged();
      const id = randomUUID();
      await proposeSettings(tx, section, { id, values: values as SettingsValues["email"], by: operatorId });
      await outbox.add(tx, { ...emailSettingsTestDue, payload: { testId: id }, actorMembershipId: null });
      await writeLog(tx, "SUCCESS", { ...entry, details: { asked: changed.after } });
      return;
    }
    if (section === "subscriptions") {
      const wanted = values as SettingsValues["subscriptions"];
      const stored = row.values as SettingsValues["subscriptions"];
      const current = await currentDefault(tx);
      const changed = loggedChange({ ...stored, defaultPlan: current }, { ...wanted });
      if (!changed) throw nothingChanged();
      if (wanted.defaultPlan !== current && (wanted.defaultPlan === null || !(await chooseDefaultPlan(tx, wanted.defaultPlan)))) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { defaultPlan: "Choose a plan that is on sale." });
      }
      await storeSettings(tx, section, { ...wanted, defaultPlan: keptDefaultPlan(wanted, stored.defaultPlan, current) }, operatorId);
      await writeLog(tx, "SUCCESS", { ...entry, ...changed });
      return;
    }
    const changed = loggedChange(row.values, values);
    if (!changed) throw nothingChanged();
    await storeSettings(tx, section, values as never, operatorId);
    await writeLog(tx, "SUCCESS", { ...entry, ...changed });
  }

  private async read(tx: Transaction, source: Source): Promise<{ data: OperatorSettings }> {
    const rows = new Map<SettingsSection, SettingsRow>();
    for (const section of settingsSections) rows.set(section, await settingsRow(tx, section));
    const plans = await plansOnSale(tx);
    const ids = [...new Set([...rows.values()].flatMap(({ updatedBy }) => updatedBy ?? []))];
    const names = new Map(ids.length === 0 ? [] : (await tx.select({ id: operators.id, name: operators.name }).from(operators).where(inArray(operators.id, ids))).map(({ id, name }) => [id, name]));
    const sections = Object.fromEntries(
      [...rows].map(([section, { values, version, updatedAt, updatedBy }]) => [section, { version, updatedAt: updatedAt?.toISOString() ?? null, updatedBy: (updatedBy && names.get(updatedBy)) ?? null, values }]),
    ) as unknown as Omit<OperatorSettings, "plans" | "yourAddress">;
    return {
      data: {
        ...sections,
        subscriptions: { ...sections.subscriptions, values: { ...sections.subscriptions.values, defaultPlan: plans.find(({ isDefault }) => isDefault)?.code ?? null } },
        email: { ...sections.email, test: shownTest(rows.get("email"), new Date()) },
        plans: plans.map(({ code, name }) => ({ code, name })),
        yourAddress: source.ip,
      },
    };
  }

  /**
   * In the worker, which alone holds the login of the mail service: one email with the new sender, to the operator who
   * asked. What is in use changes only after the service took it.
   */
  private async test(event: StoredEvent): Promise<void> {
    const testId = (event.payload as { testId?: unknown } | null)?.testId;
    if (typeof testId !== "string" || !this.console.configured) return;
    const asked = await this.console.run(async (tx) => {
      const row = await lockCandidate(tx, "email", testId);
      if (!row?.candidate) return undefined;
      const [operator] = await tx.select({ id: operators.id, name: operators.name, email: operators.email, role: operatorRoles.name }).from(operators).innerJoin(operatorRoles, eq(operatorRoles.id, operators.roleId)).where(and(eq(operators.id, row.candidate.by), eq(operators.status, "ACTIVE")));
      const values = settingsSchemas.email.safeParse(row.candidate.values);
      if (!operator || !values.success || testIsOver(row.candidate.at, new Date())) {
        await refuseCandidate(tx, "email", testId, "TEST_NOT_ANSWERED");
        return undefined;
      }
      return { operator, values: values.data };
    });
    if (!asked) return;
    const { operator, values } = asked;
    const failed = await this.sent(operator.email, values, `${event.id}.operator.email-settings-test`);
    await this.console.run(async (tx) => {
      const row = await lockCandidate(tx, "email", testId);
      // Somebody saved others meanwhile, or the time for an answer was over.
      if (!row?.candidate) return;
      const code = failed ?? (testIsOver(row.candidate.at, new Date()) ? "TEST_NOT_ANSWERED" : null);
      const entry: LogEntry = { actor: operator, source: { ip: null, device: null }, action: "settings.update", resource: about("email"), ...loggedChange(row.values, values) };
      if (code) await refuseCandidate(tx, "email", testId, code);
      else await storeSettings(tx, "email", values, operator.id);
      await writeLog(tx, code ? "FAILURE" : "SUCCESS", code ? { ...entry, details: { test: code } } : entry);
    });
  }

  /** The code of the failure, or null once the service took the email. */
  private async sent(to: string, values: MailSettingsChosen, idempotencyKey: string): Promise<string | null> {
    try {
      await this.mail.send(
        {
          to,
          subject: "Test of the new email settings",
          ...mailBody(["This email was sent with the new email settings of Folio Admin. It was accepted, so they are in use from now on.", "If you did not change them, tell a Super Admin."]),
          purpose: "operator.email-settings-test",
          idempotencyKey,
        },
        values,
      );
      return null;
    } catch (error) {
      if (error instanceof MailFailed) return error.code;
      throw error;
    }
  }
}

const currentDefault = async (tx: Transaction) => (await plansOnSale(tx)).find(({ isDefault }) => isDefault)?.code ?? null;

function shownTest(row: SettingsRow | undefined, now: Date): OperatorEmailTest | null {
  if (!row?.candidate) return null;
  const { state, code, at, values } = row.candidate;
  const over = state === "TESTING" && testIsOver(at, now);
  const why = over ? "TEST_NOT_ANSWERED" : code;
  return { state: over ? "FAILED" : state, message: state === "FAILED" || over ? testMeaning(why ?? "") : null, askedAt: at.toISOString(), values: values as unknown as OperatorEmailTest["values"] };
}
