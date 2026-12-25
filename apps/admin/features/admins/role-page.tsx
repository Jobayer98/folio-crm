"use client";
import { type OperatorPermission, viewOf } from "@folio/contracts/operator-console";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, Lock, Trash2, Users } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { TextField } from "../../components/fields";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, Icon, LinkButton, NotFoundState, PageHeader, Panel } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { required } from "../../lib/form";
import { number, plural } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { type Role, isMissing, useRefresh } from "./data";
import { permissionAreas } from "./permissions";
import { RoleKind, Sensitive } from "./roles-tab";

const ROLES = "/admins/roles";
const parent = { label: "Roles", href: ROLES };

export function NewRolePage() {
  return (
    <Page title="Create role" permission="admins.manage" parent={parent}>
      <PageHeader title="Create role" description="A role of your own for the people who run the platform." />
      <RoleForm />
    </Page>
  );
}

export function RolePage() {
  const { roleId } = useParams<{ roleId: string }>();
  const { can } = useSession();
  const query = useQuery({
    queryKey: ["operator-roles", roleId],
    queryFn: ({ signal }) => api<Schema["OperatorRoleResponse"]>("GET", `operator-roles/${encodeURIComponent(roleId)}`, { signal }),
    enabled: can("admins.view"),
  });
  const role = query.data?.data;
  return (
    <Page title={role?.name ?? "Role"} permission="admins.view" parent={parent}>
      {role ? (
        <RoleDetails key={role.id} role={role} />
      ) : query.isError ? (
        <div className="panel">{isMissing(query.error) ? <NotFoundState what="Role" back={ROLES} backLabel="Back to roles" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}</div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function RoleDetails({ role }: { role: Role }) {
  const { can } = useSession();
  const refresh = useRefresh();
  const router = useRouter();
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const editable = !role.builtIn && can("admins.manage");
  return (
    <>
      <PageHeader
        title={role.name}
        description={role.description}
        badges={<RoleKind role={role} />}
        {...(editable && {
          actions: (
            <Button icon={Trash2} variant="danger-soft" disabled={role.holders > 0} onClick={() => setDeleting(true)}>
              Delete role
            </Button>
          ),
        })}
      />
      {role.builtIn && (
        <Callout tone="neutral" icon={Lock}>
          Built-in roles cannot be changed. Create a role of your own for anything else.
        </Callout>
      )}
      {role.holders > 0 && (
        <Callout icon={Users}>
          {plural(role.holders, "administrator has", "administrators have")} this role.{editable && " A change works for them at once, and the role can be deleted only when nobody has it."}
        </Callout>
      )}
      <RoleForm role={role} readOnly={!editable} />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={setDeleting}
          title={`Delete ${role.name}?`}
          confirmLabel="Delete role"
          danger
          impact={["The role is removed for good. Nobody has it now."]}
          onConfirm={async () => {
            await api("DELETE", `operator-roles/${role.id}`);
            toast("Role deleted");
            router.push(ROLES);
            void refresh();
          }}
        />
      )}
    </>
  );
}

interface Draft {
  name: string;
  description: string;
  permissions: OperatorPermission[];
}

/** Makes a role or changes one. It starts from the role as first read, so that a later change by someone else is a conflict and not overwritten. */
function RoleForm({ role: latest, readOnly = false }: { role?: Role; readOnly?: boolean }) {
  const { can } = useSession();
  const refresh = useRefresh();
  const router = useRouter();
  const toast = useToast();
  const form = useRef<HTMLFormElement>(null);
  const [first] = useState(latest);
  // What cannot be edited here has nothing to lose, and follows the server.
  const role = readOnly ? latest : first;
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set(first?.permissions));
  const chosen: ReadonlySet<string> = readOnly ? new Set(role?.permissions) : edited;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Draft>();
  const before: readonly string[] = role?.permissions ?? [];

  const all = permissionAreas.flatMap(({ items }) => items.map(({ key }) => key));
  /** Everything but seeing an area needs seeing it. */
  const needed = (key: OperatorPermission) => all.some((other) => other !== key && chosen.has(other) && viewOf(other) === key && other.split(".")[0] === key.split(".")[0]);
  function toggle(key: OperatorPermission, on: boolean) {
    const next = new Set(chosen);
    if (on) next.add(key).add(viewOf(key));
    else next.delete(key);
    setEdited(next);
    if (next.size) setErrors(({ permissions: _solved, ...others }) => others);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = { name: String(data.get("name")).trim(), description: String(data.get("description")).trim() };
    const permissions = all.filter((key) => chosen.has(key));
    const problems: Record<string, string> = { ...required(values, { name: "Enter a name.", description: "Say what the role is for." }), ...(permissions.length === 0 && { permissions: "Choose at least one permission." }) };
    setErrors(problems);
    const wrong = Object.keys(problems)[0];
    if (wrong) return form.current?.querySelector<HTMLElement>(wrong === "permissions" ? 'input[type="checkbox"]:enabled' : `[name="${wrong}"]`)?.focus();
    setDraft({ ...values, permissions });
  }
  const added = draft?.permissions.filter((key) => !before.includes(key)).length ?? 0;
  const removed = draft ? before.filter((key) => !(draft.permissions as string[]).includes(key)).length : 0;

  return (
    <form method="post" noValidate ref={form} onSubmit={submit} className="form-page">
      {!readOnly && (
        <Panel title="Role">
          <div className="form-grid">
            <TextField label="Name" name="name" required maxLength={40} defaultValue={role?.name} autoComplete="off" error={errors.name} />
            <TextField label="Description" name="description" required maxLength={120} defaultValue={role?.description} autoComplete="off" error={errors.description} />
          </div>
        </Panel>
      )}
      <fieldset aria-describedby={errors.permissions ? "permissions-error" : undefined}>
        <legend className="sr-only">Permissions, at least one</legend>
        <section className="panel">
          <header className="panel-head">
            <div>
              <h2>
                Permissions
                {!readOnly && (
                  <span className="req" aria-hidden="true">
                    *
                  </span>
                )}
              </h2>
              <p>A shield marks a sensitive permission.</p>
              {errors.permissions && (
                <span className="error-text" id="permissions-error" role="alert">
                  <Icon of={CircleAlert} />
                  {errors.permissions}
                </span>
              )}
            </div>
          </header>
          <div className="perm-grid">
            {permissionAreas.map(({ area, items }) => (
              <div key={area} className="perm-area">
                <h3>{area}</h3>
                {items.map(({ key, label, sensitive }) => {
                  // One may take away what one lacks, but not give it.
                  const lacking = !can(key) && !before.includes(key);
                  return (
                    <label key={key} className="check">
                      <input type="checkbox" checked={chosen.has(key)} disabled={readOnly || needed(key) || lacking} onChange={(event) => toggle(key, event.target.checked)} />
                      <span>
                        {label} {sensitive && <Sensitive />}
                        {!readOnly && lacking && <span className="sub">You do not have this yourself</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
          {!readOnly && (
            <footer className="panel-foot">
              <LinkButton href={ROLES}>Cancel</LinkButton>
              <Button type="submit" variant="primary">
                {role ? "Save role" : "Create role"}
              </Button>
            </footer>
          )}
        </section>
      </fieldset>
      {draft && (
        <ConfirmDialog
          open
          onOpenChange={() => setDraft(undefined)}
          title={role ? `Save changes to ${role.name}?` : `Create ${draft.name}?`}
          confirmLabel={role ? "Save role" : "Create role"}
          impact={[`${plural(added, "permission")} added, ${number(removed)} removed.`, `${plural(latest?.holders ?? 0, "administrator")} affected.`]}
          onConfirm={async () => {
            await (role ? api("PUT", `operator-roles/${role.id}`, { body: { version: role.version, ...draft } }) : api("POST", "operator-roles", { body: draft }));
            toast(role ? "Role saved" : "Role created", { detail: draft.name });
            router.push(ROLES);
            void refresh();
          }}
        />
      )}
    </form>
  );
}
