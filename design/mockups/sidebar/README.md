# Dynamic sidebar prototype

A working prototype of a configuration-driven sidebar for Folio CRM, in plain HTML, CSS and JavaScript.
There is no build step and no backend: **open `index.html` in a browser**.

It is a design study. Marketing, Automation, Ads, Websites, AI Agents and the other modules here are sample
navigation data. They do not change the MVP scope in `docs/product/scope.md`.

## Try it

- **Prototype controls** (top right) switch workspace, role, plan, feature flags and sidebar state, and hold the
  twelve test scenarios. Each scenario resets the demo data first. "Why are N entries hidden?" names the pipeline
  stage that removed each one.
- `Ctrl`/`Cmd` + `K` searches pages. `[` collapses the sidebar. Arrow keys move inside it.
- Right-click an item (touch and hold on a phone) to pin, hide or copy its link.
- Sidebar customization: Settings → Customization → Navigation (Owner or Administrator).
- Personal preferences: Settings → My preferences.

## How it fits together

```
config/navigation.registry.js   what exists (flat rows; parentId makes the tree)
config/navigation.groups.js     groups and which region they render in
mocks/                          what a server would know: roles, plans, workspaces, flags
core/navigation.resolver.js     context + overrides + preferences → what this person sees
core/navigation.tree.js         builds the tree, drops orphans and empty submenus
core/navigation.validator.js    checks the registry; sanitizes everything read from storage
core/navigation.search.js       palette matching over the resolved model
store/state.js                  localStorage, keyed by workspace and by workspace + user
ui/sidebar.js                   model + view state → markup (no roles, plans or flags)
ui/manage.js                    workspace customization with a live preview
ui/palette.js, overlays.js      command palette, menus, flyouts, tooltips, dialogs
app.js                          composition root: state, routing and events
```

The pipeline, in order:

```
registry → modules and plan → permissions → feature flags → workspace customization
         → user preferences → tree → render
```

The first three stages decide **access**. The last two only rename, reorder or hide what survived them.
An override can express a label, an order, a group and "hidden", and nothing else, so it cannot widen access,
move a route or hide an essential page.

`core/`, `config/` and `ui/sidebar.js` use no globals beyond the `FolioNav` namespace, so porting to TypeScript
and React is mostly adding types: `sidebar.js` becomes components and `resolve()` stays as it is.

### Adding things

| To add | Do |
|---|---|
| A page or module | Add rows to the registry, with `permissions`, `requiredModules`, `featureFlag` |
| A group | Add it to `navigation.groups.js` |
| A permission or role | Add it to the role's list (roles are only named bundles of permissions) |
| A plan or module | `PLANS` / `MODULES` in the mocks |
| An icon | Add it to the allowlist in `ui/icons.js`; configuration can name an icon but never supply markup |

The renderer does not change for any of these.

## Visibility is not authorization

Everything here runs in the browser, so anyone can edit it. A hidden link is a convenience, never a control.
In the product, **the API must check the session, active membership, permission, tenant scope and ownership on
every request** (`docs/security.md`), whether or not a link was ever shown. The route guard in this prototype only
illustrates what the person would see when the server refuses.

## Replacing the mocks with production APIs

| Prototype | Production |
|---|---|
| `mocks/context.mock.js` roles, people, plan | The session and membership response: the user's **permissions**, never a role name for decisions |
| `PLANS`, workspace `modules`, `flags` | An entitlements and flags response for the workspace, computed on the server |
| `store.loadOverrides` / `saveOverrides` | `GET` and `PUT` on a workspace navigation resource; the server requires `navigation.manage`, validates the same shape as `sanitizeOverrides`, uses a version for conflicts and writes an audit entry |
| `store.loadPrefs` / `savePrefs` | A per-user, per-workspace preferences resource; `localStorage` can remain as a cache for collapse and density |
| Badge values in the registry | A counts endpoint keyed by item id; the registry keeps only the badge type |
| `#/…` hash routes | The app router (Next.js App Router in `apps/web`) |

Load order for a signed-in page: session → entitlements and flags → overrides and preferences → `resolve()`.
Show the skeleton until all have answered. On a workspace switch, discard the previous model before the first
request of the next one, as `switchWorkspace` does, so no stale menu can appear.

The real app already configures its navigation in `apps/web/features/tenancy/app-shell.tsx`. Moving to this
design would be a change to that file and to the API, and needs its own decision and chore.

## Tests

```powershell
node --test design/mockups/sidebar/tests/navigation.test.mjs
```

They cover the registry validation, each pipeline stage, tree pruning, override and preference sanitizing and
search. They are not part of `pnpm test`, and `design/` is excluded from lint.

## Choices made here, open to change

- Plans and their modules, the role permission lists and the flag-to-page mapping are invented sample data.
- Favorites is hidden until something is pinned, like any other empty group.
- A submenu is not a page. Its first child is the page ("All campaigns").
- Footer submenus open beside the sidebar, so the fixed footer never grows.
- Hiding a page from the sidebar does not block its address; only permissions, plan, module and flag do.

## Not covered

- No real backend, concurrency or multi-tab sync.
- Drag and drop uses the browser's native API, which does not work by touch; the arrow buttons do the same job.
- Not tested with a screen reader, in Safari or Firefox, or on a physical phone.
- The font loads from Google Fonts and falls back to the system font offline.
- At 100+ items every row is in the DOM. That is fine at this size; virtualization was left out on purpose.
