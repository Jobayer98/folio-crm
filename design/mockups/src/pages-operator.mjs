// What a customer sees of the platform admin (D205, question O10): suspension, maintenance, announcements, Folio's own
// support and the approval of support access. Mockups only.
import { ic, av, person, region, emptyState, errorState, skelTable, skelList, dialog, field, select, authPage } from "./kit.mjs";
import { fullPage, postSettings, th } from "./post-kit.mjs";
import { stateCss, tbCss } from "./e-kit.mjs";

const css = `<style>
.plain{max-width:34rem;margin-inline:auto;width:100%}
.plain h1{font-size:var(--text-xl);margin:var(--s-4) 0 var(--s-2)}
.plain p+p{margin-top:var(--s-3)}
.choices{list-style:none;padding:0;margin:var(--s-5) 0 0;border-top:1px solid var(--line)}
.choices a{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:var(--s-3);align-items:center;padding:var(--s-3) 0;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none}
.choices a:hover strong{color:var(--accent)}
.choices strong{font-weight:500}
.choices .muted{font-size:var(--text-sm)}
.notice-slot{margin-bottom:var(--s-5)}
.msg{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--s-3);padding:var(--s-4);border-top:1px solid var(--line)}
.msg:first-child{border-top:0}

.msg p+p{margin-top:var(--s-2)}
.msg .muted{font-size:var(--text-sm)}
.facts{display:grid;grid-template-columns:9rem minmax(0,1fr);gap:var(--s-2) var(--s-4);margin:0}
.facts dt{color:var(--ink-2)}.facts dd{margin:0}
.can{display:grid;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));gap:var(--s-4) var(--s-6)}
.can ul{list-style:none;margin:var(--s-2) 0 0;padding:0;display:grid;gap:var(--s-2)}
.can li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--s-2);align-items:start}
.can li .ico{margin-top:3px}
@media (max-width:40rem){.facts{grid-template-columns:minmax(0,1fr);gap:0}.facts dd{margin-bottom:var(--s-3)}}
</style>`;
const mark = `<span class="ws-mark" aria-hidden="true" style="width:1.35rem;height:1.35rem;font-size:.7rem">F</span>`;
const help = `<button class="btn btn-ghost btn-icon btn-sm" type="button" data-menu="help-menu" aria-haspopup="menu" aria-expanded="false" aria-label="Help">${ic("help")}</button>
<div class="menu" id="help-menu" role="menu" hidden style="top:3.25rem;right:var(--s-5);left:auto;bottom:auto"><a class="menu-item" role="menuitem" href="support.html">${ic("mail")}Contact support</a><a class="menu-item" role="menuitem" href="settings-support-access.html">${ic("shield")}Support access</a></div>`;
const page = (o) => fullPage({ ...o, headerActions: help });

// ---------------- Suspended ----------------
const choice = (icon, title, text, href) => `<li><a href="${href}">${ic(icon)}<span><strong>${title}</strong><br><span class="muted">${text}</span></span>${ic("chevron-right", "subtle")}</a></li>`;
const suspended = authPage({ title: "Workspace suspended", aside: false, states: ["Member", "Owner"], body: `${stateCss(["Member", "Owner"])}${css}
<div class="plain">
<span class="auth-icon auth-icon-warning" aria-hidden="true">${ic("lock", "ico-lg")}</span>
<h1>Lantern Bay Supply is suspended</h1>
<p>Folio suspended this workspace on 24 Dec 2026. Nobody can open its records, and automations, reminders and emails are paused.</p>
<p><strong>Nothing was deleted.</strong> Everything will be here when the workspace is reactivated.</p>
<div data-when="member"><p class="muted">The Owner, Amara Okafor, can sort this out with Folio.</p>
<ul class="choices">${choice("building", "Harbor Lane Studio", "Open your other workspace", "home.html")}</ul></div>
<div data-when="owner">
<ul class="choices">
${choice("mail", "Contact support", "Ask why, or tell us that it is solved", "support.html")}
${choice("briefcase", "Open billing", "Your subscription continues while the workspace is suspended", "settings-billing.html")}
${choice("archive", "Export your data", "Download contacts, companies, leads and deals", "#")}
${choice("building", "Harbor Lane Studio", "Open your other workspace", "home.html")}
</ul>
<p class="muted" style="font-size:var(--text-sm);margin-top:var(--s-4)">You can also <a href="settings-erase.html">erase this workspace</a>.</p></div>
<p style="margin-top:var(--s-5)"><a class="btn btn-ghost btn-sm" href="sign-in.html">${ic("logout")}Sign out</a></p>
</div>` });

// ---------------- Maintenance page ----------------
const maintenance = authPage({ title: "Maintenance", aside: false, states: ["With an end", "No end yet"], body: `${stateCss(["With an end", "No end yet"])}${css}
<div class="plain">
<span class="auth-icon auth-icon-muted" aria-hidden="true">${ic("clock", "ico-lg")}</span>
<h1>Folio is being updated</h1>
<p>We’re moving to a larger database. Your data is safe, and nothing you saved is lost.</p>
<p data-when="with an end">We expect to be back by <strong>02:45 UTC</strong> (21:45 in your time zone).</p>
<p data-when="no end yet">We don’t have an end time yet.</p>
<p class="muted">This page opens Folio by itself as soon as it’s ready.</p>
<p><button class="btn btn-secondary btn-sm" type="button" data-toast="Still updating">${ic("refresh")}Check now</button></p>
</div>` });

// ---------------- Announcements and read-only maintenance, above any page ----------------
const banner = (when, tone, icon, title, text, extra = "") => `<div class="notice-slot" data-when="${when}"><section class="banner banner-${tone}" aria-label="Message from Folio">${ic(icon)}<div class="banner-body"><span class="banner-title">${title}</span><span class="muted">${text}</span></div>${extra ? `<div class="banner-actions">${extra}</div>` : ""}</section></div>`;
const states = ["Information", "Important", "Critical", "Maintenance"];
const tasks = [["Send revised quote", "Atlas Freight Partners", "Today", "HK"], ["Call about sample box", "Harborline Freight", "Today", "TL"], ["Prepare renewal terms", "Northgate Foods", "Tomorrow", "PN"]];
const announcements = page({ title: "Messages from Folio", nav: "My tasks", crumbs: [["My tasks"]], states, body: `${stateCss(states)}${css}
${banner("information", "info", "info", "The shared inbox is here", "Connect a mailbox and answer customers together. You’ll find it under Inbox.", `<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Close this message" data-toast="Closed. It won’t come back">${ic("x")}</button>`)}
${banner("important", "warning", "clock", "Folio will be read-only on 29 Dec, 02:00 to 02:45 UTC", "You can look things up during that time, but not change them.")}
${banner("critical", "danger", "alert", "Leads from Facebook forms arrive late", "No lead is lost. They appear as soon as delivery recovers, and we’ll take this message down.")}
${banner("maintenance", "warning", "lock", "Folio is read-only until 02:45 UTC", "We’re moving to a larger database. You can view everything; saving works again afterwards.")}
<div class="page-head"><div><h1>My tasks</h1><p>3 open tasks</p></div><div class="page-actions"><span data-when-i="maintenance"><button class="btn btn-primary btn-sm" type="button" disabled>${ic("plus")}New task</button></span><span data-when-i="information"><button class="btn btn-primary btn-sm" type="button">${ic("plus")}New task</button></span><span data-when-i="important"><button class="btn btn-primary btn-sm" type="button">${ic("plus")}New task</button></span><span data-when-i="critical"><button class="btn btn-primary btn-sm" type="button">${ic("plus")}New task</button></span></div></div>
<section class="panel"><div class="table-wrap"><table class="table stackable">${th(["Task", "Company", "Due", "Assignee"])}<tbody>${tasks.map(([t, c, d, p]) => `<tr><td><strong style="font-weight:500">${t}</strong></td><td>${c}</td><td>${d}</td><td>${person(p)}</td></tr>`).join("")}</tbody></table></div></section>` });

// ---------------- Contact support ----------------
const badge = { answered: `<span class="badge badge-accent">Answered</span>`, waiting: `<span class="badge">With Folio</span>`, solved: `<span class="badge badge-success">${ic("check")}Solved</span>` };
const reqs = [["FS-1053", "Quote PDF shows the old address", "answered", "Devon from Folio, 20 minutes ago", "AO"], ["FS-1041", "Import stopped at row 4,210", "waiting", "You, yesterday", "AO"], ["FS-0987", "Add a second Owner", "solved", "Devon from Folio, 2 Dec", "DR"]];
const newRequest = dialog({ id: "dlg-support", title: "Contact support", desc: "Answers come by email to amara@lanternbay.co and appear here.", body: `<div class="stack">
${field({ id: "s-cat", label: "What is it about?", req: true, control: select("s-cat", ["Choose a topic", "Something isn’t working", "How do I…", "Billing", "Account and sign-in", "Other"], "Choose a topic", "required") })}
${field({ id: "s-sub", label: "Subject", req: true, attrs: 'maxlength="120"' })}
${field({ id: "s-msg", label: "Message", req: true, control: `<textarea class="textarea" id="s-msg" rows="6" maxlength="2000" required></textarea>`, hint: "Up to 2,000 characters. What did you do, and what happened? Leave out passwords and card numbers." })}
<p class="muted" style="font-size:var(--text-sm)">Folio gets your name, your role and the name of this workspace. Support can’t see your records.</p></div>`, foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Sending…" data-toast="Sent as FS-1054">Send</button>` });
const support = page({ title: "Contact support", nav: "", crumbs: [["Support"]], body: `${css}
<div class="page-head"><div><h1>Support</h1><p>Your workspace’s questions to Folio. Members see their own; Owners and Admins see all.</p></div><div class="page-actions"><button class="btn btn-primary btn-sm" type="button" data-open="dlg-support">${ic("plus")}New request</button></div></div>
<section class="panel">${region({ label: "Support requests", data: `<div class="table-wrap"><table class="table stackable">${th(["Request", "Status", "Last message", "Asked by"])}<tbody>${reqs.map(([n, s, st, l, p]) => `<tr><td><span class="cell-primary"><a class="link-quiet" href="support-request.html" style="font-weight:500">${s}</a><span class="muted tabular">${n}</span></span></td><td>${badge[st]}</td><td class="muted">${l}</td><td>${person(p)}</td></tr>`).join("")}</tbody></table></div>`, loading: skelTable(["Request", "Status", "Last message", "Asked by"], 3), empty: emptyState({ icon: "mail", title: "No requests yet", body: "If something doesn’t work or you have a question, write to us. The answer appears here and in your email.", action: `<button class="btn btn-primary btn-sm" type="button" data-open="dlg-support">New request</button>` }), error: errorState("Your requests") })}</section>`, dialogs: newRequest });

const msg = (who, name, when, text) => `<article class="msg"><span>${who}</span><div><strong style="font-weight:500">${name}</strong> <span class="muted">${when}</span><div style="margin-top:var(--s-1)">${text}</div></div></article>`;
const request = page({ title: "Support request FS-1053", nav: "", crumbs: [["Support", "support.html"], ["FS-1053"]], wide: "page-form", states: ["Answered", "Solved"], body: `${stateCss(["Answered", "Solved"])}${css}
<div class="page-head"><div><h1>Quote PDF shows the old address</h1><p class="tabular">FS-1053 · asked by Amara Okafor on 23 Dec</p></div><div class="page-actions"><span data-when-i="answered">${badge.answered}</span><span data-when-i="solved">${badge.solved}</span></div></div>
<section class="panel" aria-label="Messages">
${msg(av("AO"), "Amara Okafor", "23 Dec, 16:12", "<p>We moved in November and changed the address in Settings. New quotes still show the old one in the PDF. The quote is <span class='nowrap'>Q-2026-0042</span>.</p>")}
${msg(mark, "Devon, Folio support", "24 Dec, 09:20", "<p>Thanks, Amara. An issued quote keeps the address from the day it was issued. Create a new version of Q-2026-0042 and it will show the new address.</p><p>To check your quote settings I’d like to look at your workspace’s configuration for 4 hours. You’ll find my request under Support access. I can’t see any leads, contacts or deals.</p>")}
</section>
<div data-when="answered" style="margin-top:var(--s-4)"><section class="banner banner-info">${ic("shield")}<div class="banner-body"><span class="banner-title">Devon asks for access to your configuration</span><span class="muted">4 hours, read only. Nothing is shared until an Owner approves.</span></div><div class="banner-actions"><a class="btn btn-secondary btn-sm" href="settings-support-access.html">Review the request</a></div></section>
<section class="panel" style="margin-top:var(--s-4)"><div class="panel-body stack">${field({ id: "r-msg", label: "Your answer", control: `<textarea class="textarea" id="r-msg" rows="4" maxlength="2000"></textarea>` })}<div class="row"><button class="btn btn-primary btn-sm" type="button" data-toast="Sent">Send</button><button class="btn btn-ghost btn-sm" type="button" data-toast="Marked as solved">${ic("check")}It’s solved</button></div></div></section></div>
<div data-when="solved" style="margin-top:var(--s-4)"><p class="muted">Solved on 24 Dec. <button class="btn btn-ghost btn-sm" type="button" data-toast="Opened again">Write again</button></p></div>` });

// ---------------- Settings → Support access ----------------
const yes = (t) => `<li>${ic("check", "success-text")}<span>${t}</span></li>`, no = (t) => `<li>${ic("x", "subtle")}<span>${t}</span></li>`;
const past = [["Integration and sync logs", "Devon Ashby", "2 Dec, 1 hour", "Ended by itself", "3 views"], ["Billing profile", "Lena Hartmann", "18 Nov, 1 hour", "Denied", "—"]];
const st = ["Waiting", "Active", "Nothing"];
const accessBody = `${stateCss(st)}${css}
<div data-when="waiting"><section class="panel"><div class="panel-head"><h2 class="panel-title">Folio asks for access</h2><span class="badge badge-warning">Waiting for you</span></div><div class="panel-body stack" style="gap:var(--s-5)">
<dl class="facts"><dt>Who</dt><dd>Devon Ashby, Folio support</dd><dt>Why</dt><dd>“To check why new quotes print your old address.” Request <a href="support-request.html">FS-1053</a></dd><dt>What</dt><dd>Workspace configuration</dd><dt>How long</dt><dd>4 hours, from the moment you approve</dd></dl>
<div class="can"><div><strong style="font-weight:500">Devon could see</strong><ul>${yes("Settings and pipelines")}${yes("Roles and the member list")}</ul></div><div><strong style="font-weight:500">Devon could never</strong><ul>${no("See leads, contacts, companies or deals")}${no("Read emails, notes or files")}${no("Change anything")}</ul></div></div>
<div class="row"><button class="btn btn-primary btn-sm" type="button" data-open="dlg-approve">Approve for 4 hours</button><button class="btn btn-secondary btn-sm" type="button" data-open="dlg-deny">Deny</button><span class="muted" style="font-size:var(--text-sm)">Without an answer the request ends on 31 Dec.</span></div>
</div></section></div>
<div data-when="active"><section class="panel"><div class="panel-head"><h2 class="panel-title">Devon Ashby has access</h2><span class="badge badge-info">3 h 12 min left</span></div><div class="panel-body stack">
<dl class="facts"><dt>What</dt><dd>Workspace configuration, read only</dd><dt>Approved by</dt><dd>${person("AO")}, today at 09:31</dd><dt>Ends</dt><dd>Today at 13:31, by itself</dd></dl>
<div><strong style="font-weight:500">Opened so far</strong><ul class="choices" style="margin-top:var(--s-2)"><li class="row" style="padding:var(--s-2) 0;border-bottom:1px solid var(--line)"><span class="tabular muted">09:44</span>Settings: Quotes</li><li class="row" style="padding:var(--s-2) 0;border-bottom:1px solid var(--line)"><span class="tabular muted">09:46</span>Settings: General</li></ul></div>
<div><button class="btn btn-danger btn-sm" type="button" data-open="dlg-end">End access now</button></div></div></section></div>
<div data-when="nothing"><section class="panel">${emptyState({ icon: "shield", title: "Nobody at Folio has access", body: "If support needs to look at your settings to help you, they ask here first. You decide, and access ends by itself." })}</section></div>
<section class="set-section set-wide" style="margin-top:var(--s-5)"><h2 class="section-title">Earlier requests</h2><div class="panel"><div class="table-wrap"><table class="table stackable">${th(["What", "Who", "When", "Result", "Opened"])}<tbody>${past.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="muted"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div></div></section>`;
const ask = (id, title, desc, label, danger, toast) => dialog({ id, title, desc, body: id === "dlg-deny" ? field({ id: "d-why", label: "Tell Devon why (optional)", attrs: 'maxlength="200"' }) : "", foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="button" data-close data-pending="" data-toast="${toast}">${label}</button>` });
const access = postSettings({ title: "Support access", tab: "settings-support-access.html", states: st, desc: "Folio’s support can look at your workspace only when an Owner allows it.", body: accessBody, dialogs:
  ask("dlg-approve", "Allow access for 4 hours?", "Devon Ashby can read your workspace’s settings, pipelines, roles and member list until 13:31. You can end it at any time.", "Approve", false, "Access approved until 13:31") +
  ask("dlg-deny", "Deny the request?", "Devon gets no access and is told that you said no.", "Deny", true, "Request denied") +
  ask("dlg-end", "End access now?", "Devon can’t open anything from this moment.", "End access", true, "Access ended") })
  .replace(/(<nav class="tabs settings-tabs"[\s\S]*?)(<\/nav>)/, (_, a, b) => `${a}<a class="tab" href="settings-support-access.html" aria-current="page">${ic("shield")}Support access</a>${b}`);

export const pages = { "workspace-suspended.html": suspended, "maintenance.html": maintenance, "platform-messages.html": announcements, "support.html": support, "support-request.html": request, "settings-support-access.html": access };
