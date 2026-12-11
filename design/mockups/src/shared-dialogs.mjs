// Dialogs used on more than one record page: reassign owner and archive.
import { dialog, field, select, ic } from "./kit.mjs";

export const assignDialog = (name = "Cold-chain packaging pilot", current = "Tomás Lindqvist") => dialog({
  id: "dlg-assign", title: "Reassign owner", desc: `${name} is owned by ${current}.`,
  body: `${field({ id: "as-owner", label: "New owner", req: true, control: select("as-owner", ["Tomás Lindqvist (current)", "Priya Nair", "Hana Kobayashi", "Daniel Reyes", "Amara Okafor (you)", "Unassigned"], "Priya Nair"), hint: "Only active members you may assign to are listed. Unassigned is for Owners and Admins." })}
  <p>The new owner can see and edit it. Its activities and tasks stay where they are.</p>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Reassigning…" data-toast="Owner changed to Priya Nair">Reassign</button>`,
});

export const archiveDialog = ({ what, name, effect }) => dialog({
  id: "dlg-archive", title: `Archive ${name}?`,
  body: `<p>${effect}</p><p>Archived ${what}s leave lists and reports. You can restore it from the list’s Archived filter.</p>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Archiving…" data-toast="${what[0].toUpperCase() + what.slice(1)} archived" data-undo>${ic("archive")}Archive ${what}</button>`,
});
