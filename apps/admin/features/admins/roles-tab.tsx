"use client";
import { Check, Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Callout, ErrorState, Icon, Loading, Panel, Skeleton } from "../../components/ui";
import { number } from "../../lib/format";
import { type Role, useRoles } from "./data";
import { permissionAreas } from "./permissions";

export const Sensitive = () => (
  <span className="sensitive" title="Sensitive">
    <Icon of={ShieldAlert} />
    <span className="sr-only">Sensitive</span>
  </span>
);
export const RoleKind = ({ role }: { role: Role }) =>
  role.builtIn ? (
    <Badge icon={Lock}>Built in</Badge>
  ) : (
    <Badge tone="info">Custom</Badge>
  );

export function RolesTab() {
  const query = useRoles();
  const roles = query.data?.data;
  if (!roles) {
    return (
      <div className="panel">
        {query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        ) : (
          <div className="panel-body">
            <Loading>
              {[46, 58, 40, 52, 44, 55].map((width) => (
                <Skeleton key={width} width={`${width}%`} height={14} />
              ))}
            </Loading>
          </div>
        )}
      </div>
    );
  }
  return (
    <>
      <Callout tone="neutral">These roles are for the people who run the service. Businesses have CRM roles of their own, which open nothing here, and no role here opens customer records.</Callout>
      <Panel title="Roles" flush>
        <RoleTable roles={roles} />
      </Panel>
      <Panel title="Permission matrix" description="Which role can do what. A shield marks a sensitive permission." flush>
        <Matrix roles={roles} />
      </Panel>
    </>
  );
}

function RoleTable({ roles }: { roles: readonly Role[] }) {
  const router = useRouter();
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to.
    <section className="table-wrap" tabIndex={0} aria-label="Roles table">
      <table className="table stack-table">
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col" className="col-num">
              Administrators
            </th>
            <th scope="col" className="col-num">
              Permissions
            </th>
            <th scope="col">Type</th>
          </tr>
        </thead>
        <tbody>
          {roles.map((role) => (
            // The name is the real link; the row is a larger target for the mouse.
            <tr key={role.id} data-href={`/admins/roles/${role.id}`} onClick={(event) => !(event.target as Element).closest("a") && router.push(`/admins/roles/${role.id}`)}>
              <td className="cell-primary wrap" data-label="Role">
                <span>
                  <Link className="medium" href={`/admins/roles/${role.id}`}>
                    {role.name}
                  </Link>
                  <br />
                  <span className="xsmall muted">{role.description}</span>
                </span>
              </td>
              <td className="col-num" data-label="Administrators">
                {number(role.holders)}
              </td>
              <td className="col-num" data-label="Permissions">
                {number(role.permissions.length)}
              </td>
              <td data-label="Type">
                <RoleKind role={role} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Matrix({ roles }: { roles: readonly Role[] }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to.
    <section className="table-wrap" tabIndex={0} aria-label="Permission matrix table">
      <table className="table matrix">
        <thead>
          <tr>
            <th scope="col">Permission</th>
            {roles.map((role) => (
              <th key={role.id} scope="col">
                <Link href={`/admins/roles/${role.id}`}>{role.name}</Link>
              </th>
            ))}
          </tr>
        </thead>
        {permissionAreas.map(({ area, items }) => (
          <tbody key={area}>
            <tr className="matrix-section">
              <th scope="rowgroup" colSpan={roles.length + 1}>
                {area}
              </th>
            </tr>
            {items.map(({ key, label, sensitive }) => (
              <tr key={key}>
                <th scope="row">
                  {label} {sensitive && <Sensitive />}
                </th>
                {roles.map((role) => (
                  <td key={role.id}>
                    {role.permissions.includes(key) ? (
                      <span className="tick">
                        <Icon of={Check} />
                        <span className="sr-only">Allowed</span>
                      </span>
                    ) : (
                      <span className="muted">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">Not allowed</span>
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}
