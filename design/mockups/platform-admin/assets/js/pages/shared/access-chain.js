/** The four separate gates between a feature existing and a person using it. */
import { icon } from "../../components/ui.js";
import { html } from "../../utils/html.js";

const STEPS = [
  ["blocks", "Module availability", "Whether the platform offers the module at all.", "#/modules"],
  ["flag", "Feature flag", "Whether this release is rolled out to the business yet.", "#/flags"],
  ["package", "Plan entitlement", "Whether the business’s plan includes it, and how much.", "#/plans/compare"],
  ["user-check", "CRM role permission", "Whether this member may use it inside their workspace. Set by the business, not here.", null],
];

export const accessChain = (details = []) => html`<ol class="chain" aria-label="What must all be true before a member can use a feature">
  ${STEPS.map(([iconName, title, text, href], i) => html`<li>${icon(iconName)}<div><div class="medium small">${href ? html`<a href="${href}">${title}</a>` : title}</div><div class="xsmall muted">${details[i] ?? text}</div></div></li>`)}
</ol>`;
