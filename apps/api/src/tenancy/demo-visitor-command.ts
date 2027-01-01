import "reflect-metadata";
import { randomBytes } from "node:crypto";
import { readDemoVisitor, readRuntimeEnv } from "@folio/config/env";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { registration } from "@folio/contracts/auth";
import type { CreateRoleInput } from "@folio/contracts/tenancy";
import { and, eq } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory, InvitedAccounts, hashPassword } from "../auth/public.js";
import { Database, PlatformSettings } from "../platform/public.js";
import type { ActorContext } from "./pipeline.js";
import { Roles } from "./roles.js";

/**
 * Run on the server, after the demo workspace was loaded:
 *   node apps/api/dist/tenancy/demo-visitor-command.js
 * Makes the account that "Try the demo" signs visitors in to (DEMO_VISITOR_EMAIL) and lets it read the records of the
 * one workspace that DEMO_EMAIL owns. The account's password is random and never shown: nobody signs in with it.
 * Running it again brings the role's rights up to date and changes nothing else.
 * Exit 0 when the visitor can enter afterwards, 1 when refused or failed.
 */
const role: CreateRoleInput = {
  name: "Demo visitor",
  description: "Looks at every record and changes nothing.",
  grants: [
    ...(["companies.read", "contacts.read", "leads.read", "deals.read", "activities.read", "tasks.read"] as const).map((permission) => ({ permission, scope: "ALL" as const })),
    ...(["pipelines.read", "members.read", "teams.read", "workspace.settings.read", "meetings.read", "tickets.read", "segments.read"] as const).map((permission) => ({ permission, scope: null })),
  ],
};

class Refused extends Error {}

async function setUp(database: Database): Promise<string> {
  const email = readDemoVisitor(process.env);
  if (!email) throw new Refused("Set DEMO_VISITOR_EMAIL first.");
  const visitor = registration.pick({ name: true, email: true }).safeParse({ name: process.env.DEMO_VISITOR_NAME || "Demo Visitor", email });
  if (!visitor.success) throw new Refused("DEMO_VISITOR_EMAIL or DEMO_VISITOR_NAME is not valid.");
  const directory = new IdentityDirectory(database);
  const ownerId = await directory.findUserByEmail((process.env.DEMO_EMAIL ?? "").trim().toLowerCase());
  if (!ownerId) throw new Refused("DEMO_EMAIL has no account. Load the demo workspace first.");
  const owned = await database.run({ userId: ownerId }, (tx) =>
    tx
      .select({ workspaceId: memberships.workspaceId, membershipId: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, ownerId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE"))),
  );
  const [target] = owned;
  if (!target || owned.length > 1) throw new Refused(`The account of DEMO_EMAIL must own exactly one workspace; it owns ${owned.length}.`);
  const { workspaceId } = target;
  const [policy] = await database.run({ workspaceId }, (tx) => tx.select({ requireMfa: workspaces.requireMfa }).from(workspaces).where(eq(workspaces.id, workspaceId)));
  if (policy?.requireMfa) throw new Refused("The workspace requires two-step sign-in, which the shared demo account can't use. Turn that off first.");
  const owner: ActorContext = { ...target, userId: ownerId, role: "OWNER" };

  const known = await directory.findUserByEmail(visitor.data.email);
  const joined = known
    ? await database.run({ workspaceId }, async (tx) => {
        const [row] = await tx.select().from(memberships).where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, known)));
        return row;
      })
    : undefined;
  const roles = new Roles(database);
  const existing = (await roles.list(owner)).data.find((one) => one.name === role.name);
  // Never hand an account that somebody uses to every visitor of the site.
  if (known && !(existing && joined?.status === "ACTIVE" && joined.customRoleId === existing.roleId)) {
    throw new Refused("DEMO_VISITOR_EMAIL belongs to another account; nothing was changed. Choose an address of its own.");
  }
  const roleId = existing
    ? (await roles.update(owner, existing.roleId, { expectedVersion: existing.version, grants: role.grants })).data.roleId
    : (await roles.create(owner, role)).data.roleId;
  if (known) return "The demo visitor is set up already; its role is current.";

  const accounts = new InvitedAccounts(database, new PlatformSettings(database));
  // Nobody ever types it, so how long staff want passwords to be does not matter here.
  const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));
  await database.run({ workspaceId }, async (tx) => {
    const userId = await accounts.claim(tx, visitor.data.email, visitor.data.name, passwordHash);
    const [membership] = await tx.insert(memberships).values({ workspaceId, userId, role: "CUSTOM", customRoleId: roleId }).returning({ id: memberships.id });
    if (!membership) throw new Error("Membership insert returned no row.");
    await append(
      tx,
      { type: "SYSTEM", workspaceId },
      { action: "membership.created", entityType: "membership", entityId: membership.id, changes: { role: "CUSTOM", customRoleId: roleId } },
    );
  });
  return "The demo visitor is ready.";
}

async function main() {
  readRuntimeEnv(process.env);
  const database = new Database();
  try {
    console.log(await setUp(database));
    return 0;
  } catch (error) {
    console.error(error instanceof Refused ? error.message : "Could not set up the demo visitor; run it again.");
    if (!(error instanceof Refused)) console.error(error);
    return 1;
  } finally {
    await database.onApplicationShutdown();
  }
}

process.exitCode = await main();
