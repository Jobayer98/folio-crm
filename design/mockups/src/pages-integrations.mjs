// Settings → Integrations (post-MVP, MOD-INT, session S5): provider list, connections, one connection, and their dialogs.
// Mockup only. Providers other than the custom webhook appear because this sample server has their app credentials.
import { ic, person, region, emptyState, errorState, skelTable, dialog, field, appPage } from "./kit.mjs";

const SNAV = [["sliders", "General", "settings-general.html"], ["users", "Members", "settings-members.html"], ["lock", "Roles & permissions", "settings-roles.html"], ["user-plus", "Teams", "settings-teams.html"], ["kanban", "Pipelines", "settings-pipelines.html"], ["globe", "Integrations", "settings-integrations.html"], ["shield", "Audit log", "settings-audit.html"]];

const page = ({ title, crumbs, body, dialogs = "", desc }) => appPage({
  title: `Settings: ${title}`, nav: "Settings", crumbs: [["Settings", "settings-general.html"], ...crumbs], wide: "page-work",
  body: `
<div class="page-head" style="margin-bottom:var(--s-3)"><div><h1>Settings</h1><p>${desc}</p></div></div>
<nav class="tabs settings-tabs" aria-label="Settings sections">
  ${SNAV.map(([i, l, h]) => `<a class="tab" href="${h}"${h === "settings-integrations.html" ? ' aria-current="page"' : ""}>${ic(i)}${l}</a>`).join("")}
  <a class="tab tab-danger" href="settings-erase.html">${ic("alert")}Erase workspace</a>
</nav>
<div class="settings-body">
${body}
</div>`, dialogs });

// Neutral monograms until each provider's brand guidelines are checked (spec §J).
const mono = (t) => `<span class="avatar avatar-md" aria-hidden="true" style="border-radius:var(--r-2)">${t}</span>`;

const providers = [
  { mono: "WH", name: "Custom webhook", cat: "Lead source", what: "Your website or your own system", status: `<span class="badge badge-success">1 connection</span>`, action: `<button class="btn btn-secondary btn-sm" type="button" data-open="dlg-webhook">${ic("plus")}New webhook</button>` },
  { mono: "GA", name: "Google Ads lead forms", cat: "Lead source", what: "Lead forms in your campaigns", status: `<span class="badge badge-success">1 connection</span>`, action: `<button class="btn btn-secondary btn-sm" type="button" data-open="dlg-google">${ic("plus")}Connect another</button>` },
  { mono: "M", name: "Meta Lead Ads", cat: "Lead source", what: "Facebook and Instagram forms", status: `<span class="badge badge-warning">${ic("alert", "ico-sm")}Needs attention</span>`, action: `<button class="btn btn-secondary btn-sm" type="button" data-open="dlg-meta-pages">${ic("plus")}Add Pages</button>` },
  { mono: "TT", name: "TikTok Lead Generation", cat: "Lead source", what: "Forms in TikTok ads", status: `<span class="badge badge-outline">Not connected</span>`, action: `<button class="btn btn-secondary btn-sm" type="button" data-open="dlg-tiktok-accounts">Connect</button>` },
];

const connections = [
  { mono: "WH", name: "Website enquiry form", href: "settings-integration-detail.html", provider: "Custom webhook", status: `<span class="badge badge-success">Active</span>`, activity: "Last delivery 20 Dec, 14:32", by: "DR" },
  { mono: "GA", name: "Lantern Bay Google Ads", href: "#", provider: "Google Ads lead forms · 2 forms", status: `<span class="badge badge-success">Active</span>`, activity: "Last delivery 20 Dec, 12:15", by: "DR" },
  { mono: "M", name: "Lantern Bay Supply (Page)", href: "#", provider: "Meta Lead Ads", status: `<span class="badge badge-warning">Needs reauthorization</span>`, activity: "Last success 18 Dec, 09:10", by: "AO" },
];

const providerRows = providers.map((p) => `<tr><td><span class="person">${mono(p.mono)}<span class="cell-primary"><strong style="font-weight:500">${p.name}</strong><span>${p.what}</span></span></span></td><td class="hide-sm">${p.cat}</td><td data-pin>${p.status}</td><td class="nowrap" style="text-align:right">${p.action}</td></tr>`).join("");
const connRows = connections.map((c) => `<tr><td><span class="person">${mono(c.mono)}<span class="cell-primary"><a href="${c.href}" style="font-weight:500">${c.name}</a><span>${c.provider}</span></span></span></td><td data-pin>${c.status}</td><td class="tabular nowrap hide-sm">${c.activity}</td><td class="hide-sm">${person(c.by, { muted: true })}</td></tr>`).join("");

const googleDialog = dialog({ id: "dlg-google", title: "Connect Google Ads lead forms", size: "dialog-lg", desc: "Google sends each lead to Folio as soon as the form is submitted. There is no sign-in: you paste an address and a key into each lead form.",
    body: `${field({ id: "g-name", label: "Name", req: true, value: "Lantern Bay Google Ads", attrs: "maxlength=100", hint: "Use one connection for all forms in an account, or one per brand." })}
    ${field({ id: "g-url", label: "Webhook URL", control: `<div class="input-group"><input class="input tabular" id="g-url" readonly value="https://app.folio.example/hooks/c/Hn4tR8wq2LmZ7vKc1pXe9A"><button class="btn btn-secondary" type="button" data-toast="URL copied">Copy</button></div>` })}
    ${field({ id: "g-key", label: "Key", hint: "Shown only once. Store it with your Google Ads notes; you need it for every new form.", control: `<div class="input-group"><input class="input tabular" id="g-key" readonly value="gk_Q2h7Vb1Nd9Lr4Tx8Sm3Kp6Wy0Fc5Je2Ha"><button class="btn btn-secondary" type="button" data-toast="Key copied">Copy</button></div>` })}
    <ol class="stack" style="gap:var(--s-2);padding-left:var(--s-5);margin:var(--s-4) 0 0">
      <li>In Google Ads, open the lead form asset and expand <strong>Export leads from Google Ads</strong>.</li>
      <li>Under <strong>Other data integration options → Webhook integration</strong>, paste the URL and the key.</li>
      <li>Select <strong>Send test data</strong>. The form appears here as a new form to set up.</li>
      <li>Check its mapping and turn it on before the campaign runs.</li>
    </ol>
    <label class="row" style="gap:var(--s-2);margin-top:var(--s-4)"><input type="checkbox"> I have stored the key somewhere safe</label>`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="Google Ads connection created">Done</button>` });

const pageRow = (name, id, state) => `<label class="row" style="gap:var(--s-3);padding:var(--s-3) 0;border-bottom:1px solid var(--border)"><input type="checkbox" name="meta-page" ${state === "ok" ? "" : "disabled"}${state === "checked" ? " checked" : ""}><span class="cell-primary" style="flex:1;min-width:0"><span style="font-weight:500">${name}</span><span class="tabular">Page ${id}</span></span>${state === "used" ? `<span class="badge badge-neutral">In another workspace</span>` : state === "noads" ? `<span class="badge badge-neutral">No ad access</span>` : state === "connected" ? `<span class="badge badge-success">Connected</span>` : ""}</label>`;
const metaDialog = dialog({ id: "dlg-meta-pages", title: "Choose Facebook Pages", size: "dialog-lg", desc: "Signed in as Facebook user Amara Okafor. Folio receives leads from the Pages you choose; each Page becomes its own connection.",
    body: `<fieldset class="group"><legend>Pages<span class="req" aria-hidden="true">*</span></legend><span class="hint hint-tight">Choose at least one. Only Pages where you can run ads are available.</span>
      ${pageRow("Lantern Bay Supply", "104882736512", "connected").replace("<input type=\"checkbox\" name=\"meta-page\" disabled", "<input type=\"checkbox\" name=\"meta-page\" disabled checked")}
      ${pageRow("Lantern Bay Outlet", "118204957731", "ok")}
      ${pageRow("Harbour Street Café", "129930481276", "noads")}
      ${pageRow("Northwind Events", "137720519948", "used")}
    </fieldset>
    <div class="banner banner-info" style="margin-top:var(--s-4)">${ic("info")}<div class="banner-body"><span class="muted">Folio keeps only each Page’s access, not your Facebook sign-in. Lead forms appear here when their first lead arrives; you then check the mapping and turn the form on.</span></div></div>`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="Lantern Bay Outlet connected">Connect Pages</button>` });

const acctRow = (name, id, badge, attrs) => `<label class="row" style="gap:var(--s-3);padding:var(--s-3) 0;border-bottom:1px solid var(--border)"><input type="checkbox" name="tt-account" ${attrs}><span class="cell-primary" style="flex:1;min-width:0"><span style="font-weight:500">${name}</span><span class="tabular">Ad account ${id}</span></span>${badge}</label>`;
const tiktokDialog = dialog({ id: "dlg-tiktok-accounts", title: "Choose TikTok ad accounts", size: "dialog-lg", desc: "TikTok gave Folio access to these ad accounts. Each account you choose becomes its own connection.",
    body: `<fieldset class="group"><legend>Ad accounts<span class="req" aria-hidden="true">*</span></legend><span class="hint hint-tight">Choose at least one. You need Admin access in TikTok to receive an account’s leads.</span>
      ${acctRow("Lantern Bay Supply", "7301882645190", "", "checked")}
      ${acctRow("Lantern Bay Outlet", "7301882645244", `<span class="badge badge-neutral">Not Admin</span>`, "disabled")}
      ${acctRow("Northwind Events", "7298810357721", `<span class="badge badge-neutral">In another workspace</span>`, "disabled")}
    </fieldset>
    <div class="banner banner-info" style="margin-top:var(--s-4)">${ic("info")}<div class="banner-body"><span class="muted">Folio lists each account’s published lead forms right away, so you can check their mapping and turn them on before the campaign runs.</span></div></div>`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="Lantern Bay Supply connected; 2 lead forms found">Connect accounts</button>` });

const webhookDialogs = googleDialog + metaDialog + tiktokDialog + dialog({ id: "dlg-webhook", title: "New custom webhook", desc: "Folio creates an address and a signing secret for your system to send enquiries to.",
    body: `${field({ id: "wh-name", label: "Name", req: true, value: "", ph: "Website enquiry form", attrs: "maxlength=100", hint: "Shown in this list and in the audit log." })}`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-open="dlg-secret">Create webhook</button>` })
  + dialog({ id: "dlg-secret", title: "Store this signing secret now", desc: "It is shown only once. If you lose it, rotate the secret on the connection page.",
    body: `${field({ id: "sec-url", label: "Address", control: `<div class="input-group"><input class="input tabular" id="sec-url" readonly value="https://app.folio.example/hooks/c/q7Ld2kP9wXbV4nRt8sYh1A"><button class="btn btn-secondary" type="button" data-toast="Address copied">Copy</button></div>` })}
    ${field({ id: "sec-key", label: "Signing secret", control: `<div class="input-group"><input class="input tabular" id="sec-key" readonly value="whsec_5f9c2a7e1b8d4c6f0a3e9b2d7c1f8a4e6b0d3c9f2a7e5b1d"><button class="btn btn-secondary" type="button" data-toast="Secret copied">Copy</button></div>` })}
    <label class="row" style="gap:var(--s-2)"><input type="checkbox" id="sec-ok"> I have stored the secret somewhere safe</label>`,
    foot: `<button class="btn btn-primary" type="button" data-close data-toast="Webhook created">Done</button>` });

const listPage = page({ title: "Integrations", crumbs: [["Integrations"]],
  desc: "Connect the places your leads come from. Visible to Owners and Admins.",
  body: `
<div class="banner banner-warning" style="margin-bottom:var(--s-5)">${ic("alert")}<div class="banner-body"><span class="banner-title">Lantern Bay Supply (Page) needs reauthorization</span><span class="muted">Meta stopped accepting Folio’s access on 18 Dec, so new leads from this Page are not arriving. Reconnect to resume.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button" data-toast="Opens Meta to approve access again">Reauthorize</button></div></div>
<div class="banner banner-info" style="margin-bottom:var(--s-5)">${ic("info")}<div class="banner-body"><span class="banner-title">New Google form found: 58210334</span><span class="muted">Test data arrived from a lead form Folio has not seen. Name it and check its mapping, then turn it on before the campaign runs.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button" data-toast="Opens the form’s lead capture settings">Set up form</button></div></div>
<section class="set-section set-wide" style="padding-bottom:var(--s-6)">
  <div class="toolbar"><div><h2 class="section-title">Providers</h2><p class="muted" style="font-size:var(--text-sm)">Only providers set up on this server are listed.</p></div><span class="spacer"></span>
    <div class="input-icon">${ic("search")}<input class="input" placeholder="Search providers" aria-label="Search providers"></div></div>
  <div class="panel"><div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Provider</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${providerRows}</tbody></table></div></div>
</section>
<section class="set-section set-wide" id="connections">
  <div class="toolbar"><div><h2 class="section-title">Connections</h2><p class="muted" style="font-size:var(--text-sm)">3 connections, 1 needs attention.</p></div></div>
  <div class="panel">${region({ label: "Connections",
    data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Connection</th><th scope="col">Status</th><th scope="col">Activity</th><th scope="col">Connected by</th></tr></thead><tbody>${connRows}</tbody></table></div>`,
    loading: skelTable(["Connection", "Status", "Activity", "Connected by"], 3),
    empty: emptyState({ icon: "globe", title: "No connections yet", body: "Connect an ad platform, or create a webhook for your website’s enquiry form.", action: `<button class="btn btn-primary" type="button" data-open="dlg-webhook">${ic("plus")}New webhook</button>` }),
    error: errorState("Connections") })}</div>
</section>`, dialogs: webhookDialogs });

// ---------------- One connection ----------------
const deliveries = [
  ["20 Dec, 14:32", "success", "Processed", "", "Jordan Ellis"],
  ["20 Dec, 13:58", "success", "Processed", "", "Mei Tanaka", "possible duplicate"],
  ["20 Dec, 12:41", "danger", "Failed", "Lead capture kept failing after 5 attempts. The cause was fixed; retry to process it."],
  ["20 Dec, 11:17", "warning", "Rejected", "No last name in the enquiry, so no lead was created."],
  ["20 Dec, 10:02", "success", "Processed", "", "Samuel Ortiz"],
];
const deliveryRows = deliveries.map(([t, tone, s, err, lead, note]) => `<tr><td class="tabular nowrap">${t}</td><td data-pin><span class="badge badge-${tone}">${s}</span></td><td>${lead ? `Lead <a href="lead-detail.html">${lead}</a>${note ? ` <span class="muted">· ${note}</span>` : ""}` : err}</td><td class="nowrap" style="text-align:right">${s === "Failed" ? `<button class="btn btn-ghost btn-sm" type="button" data-pending="Retrying…" data-toast="Delivery queued again">${ic("refresh")}Retry</button>` : ""}</td></tr>`).join("");

const stat = (label, value, foot) => `<div class="metric"><span class="metric-label">${label}</span><span class="metric-value">${value}</span><span class="metric-foot">${foot}</span></div>`;

const example = `POST /hooks/c/q7Ld2kP9wXbV4nRt8sYh1A
Content-Type: application/json
Folio-Timestamp: 1766241120
Folio-Delivery-Id: enquiry-58213
Folio-Signature: v1=HMAC-SHA256(secret, "1766241120." + body), hex`;

const detailPage = page({ title: "Website enquiry form", crumbs: [["Integrations", "settings-integrations.html"], ["Website enquiry form"]],
  desc: "Custom webhook. Visible to Owners and Admins.",
  body: `
<div class="toolbar" style="margin-bottom:var(--s-5)"><div><h2 class="section-title" style="font-size:var(--text-lg)">Website enquiry form <span class="badge badge-success" style="vertical-align:middle">Active</span></h2><p class="muted" style="font-size:var(--text-sm)">Custom webhook, created 12 Dec 2026 by Daniel Reyes</p></div><span class="spacer"></span>
  <button class="btn btn-ghost btn-sm" type="button" data-open="dlg-rename">${ic("pencil")}Rename</button>
  <button class="btn btn-secondary btn-sm" type="button" data-open="dlg-rotate">${ic("refresh")}Rotate secret</button>
  <button class="btn btn-danger btn-sm" type="button" data-open="dlg-disconnect">${ic("x-circle")}Disconnect</button></div>

<section class="set-section set-wide" style="padding-bottom:var(--s-6)">
  <div class="toolbar"><div><h2 class="section-title">Health</h2><p class="muted" style="font-size:var(--text-sm)">Deliveries in the last 24 hours. Times in EST.</p></div></div>
  <div class="panel"><div class="metric-row">${stat("Received", "41", "Last at 14:32")}${stat("Processed", "39", "Became leads or updates")}${stat("Rejected", "1", "Not usable as sent")}${stat("Failed", "1", "Can be retried")}</div></div></section>

<section class="set-section"><header><h2>Lead capture</h2><p>Each enquiry becomes a lead with these settings. Leads start as New, like a lead typed by hand.</p></header>
  <div class="stack" style="gap:var(--s-4)">
    <div class="row" style="gap:var(--s-2);align-items:center"><span class="badge badge-success">Active</span><span class="muted" style="font-size:var(--text-sm)">Mapping version 3, saved 14 Dec by Daniel Reyes</span><span class="spacer"></span><button class="btn btn-ghost btn-sm" type="button" data-toast="Lead capture paused. Enquiries are refused until you resume.">Pause</button></div>
    <dl class="fields"><div><dt>Lead source</dt><dd>Website</dd></div><div><dt>New leads go to</dt><dd>${person("PN")}</dd></div></dl>
    <div class="panel"><div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Incoming field</th><th scope="col">Folio field</th><th scope="col">Clean-up</th></tr></thead><tbody>
      <tr><td class="tabular">name</td><td>First and last name</td><td class="muted">Trim, single spaces; the last word is the last name</td></tr>
      <tr><td class="tabular">email</td><td>Email</td><td class="muted">Trim, lowercase</td></tr>
      <tr><td class="tabular">phone</td><td>Phone</td><td class="muted">Read as a US number without a country code</td></tr>
      <tr><td class="tabular">company</td><td>Company name</td><td class="muted">Trim</td></tr>
      <tr><td class="tabular">utm.campaign</td><td>Campaign</td><td class="muted">Kept with the submission, not on the lead</td></tr>
    </tbody></table></div></div>
    <div class="row" style="gap:var(--s-2)"><button class="btn btn-secondary btn-sm" type="button" data-open="dlg-mapping">${ic("pencil")}Edit mapping</button><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-test">Test mapping</button></div>
  </div></section>

<section class="set-section"><header><h2>Intake</h2><p>Send each enquiry as JSON to this address, signed with the secret you stored when the webhook was created. Requests older than 5 minutes are refused.</p></header>
  <div class="set-fields">
    ${field({ id: "in-url", label: "Address", control: `<div class="input-group"><input class="input tabular" id="in-url" readonly value="https://app.folio.example/hooks/c/q7Ld2kP9wXbV4nRt8sYh1A"><button class="btn btn-secondary" type="button" data-toast="Address copied">Copy</button></div>` })}
    <div class="field"><span class="label">Request format</span><pre class="tabular" style="margin:0;padding:var(--s-3);background:var(--canvas);border-radius:var(--r-2);white-space:pre-wrap;font-size:var(--text-sm)">${example}</pre></div>
  </div></section>

<section class="set-section"><header><h2>Details</h2><p>What this connection is allowed to do.</p></header>
  <dl class="fields"><div><dt>Provider</dt><dd>Custom webhook</dd></div><div><dt>Created by</dt><dd>${person("DR")}</dd></div><div><dt>May</dt><dd>Create leads and assign them to a member</dd></div><div><dt>Can read</dt><dd>Nothing in the workspace</dd></div><div><dt>Secret rotated</dt><dd class="tabular">Never</dd></div></dl></section>

<section class="set-section set-wide">
  <div class="toolbar"><div><h2 class="section-title">Recent deliveries</h2><p class="muted" style="font-size:var(--text-sm)">Payloads are not shown. Failed deliveries can be retried; rejected ones need a change on the sending side.</p></div></div>
  <div class="panel">${region({ label: "Recent deliveries",
    data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Received</th><th scope="col">Status</th><th scope="col">Result</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${deliveryRows}</tbody></table></div>`,
    loading: skelTable(["Received", "Status", "Reason"], 5),
    empty: emptyState({ icon: "inbox", title: "Nothing received yet", body: "Send a signed test request to the address above. It shows here within seconds." }),
    error: errorState("Deliveries") })}</div>
</section>`,
  dialogs: dialog({ id: "dlg-mapping", title: "Edit mapping", size: "dialog-lg", desc: "For each Folio field, the field in your request that fills it. Saving creates version 4; enquiries already processed keep version 3.",
      body: `<div class="table-wrap"><table class="table"><thead><tr><th scope="col">Folio field</th><th scope="col">Incoming field</th><th scope="col">Clean-up</th></tr></thead><tbody>
        <tr><td>Name<span class="req" aria-hidden="true">*</span><div class="subtle" style="font-size:var(--text-xs)">First and last name from one field</div></td><td><input class="input tabular" aria-label="Incoming field for name" value="name"></td><td><span class="muted" style="font-size:var(--text-sm)">Trim, single spaces</span></td></tr>
        <tr><td>Company name</td><td><input class="input tabular" aria-label="Incoming field for company name" value="company"></td><td><span class="muted" style="font-size:var(--text-sm)">Trim</span></td></tr>
        <tr><td>Email<div class="subtle" style="font-size:var(--text-xs)">Email or phone, at least one<span class="req" aria-hidden="true">*</span></div></td><td><input class="input tabular" aria-label="Incoming field for email" value="email"></td><td><span class="muted" style="font-size:var(--text-sm)">Trim, lowercase</span></td></tr>
        <tr><td>Phone</td><td><input class="input tabular" aria-label="Incoming field for phone" value="phone"></td><td><select class="select" aria-label="Phone country"><option selected>United States (+1)</option><option>Bangladesh (+880)</option></select></td></tr>
        <tr><td>Campaign</td><td><input class="input tabular" aria-label="Incoming field for campaign" value="utm.campaign"></td><td><span class="muted" style="font-size:var(--text-sm)">Kept with the submission</span></td></tr>
      </tbody></table></div>
      <div class="banner banner-info" style="margin-top:var(--s-4)">${ic("info")}<div class="banner-body"><span class="muted">Every lead needs a last name and an email or phone. An enquiry without them is rejected and shown in Recent deliveries.</span></div></div>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-secondary" type="button" data-close data-open="dlg-test">Test first</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Mapping saved as version 4">Save mapping</button>` })
    + dialog({ id: "dlg-test", title: "Test the mapping", desc: "Paste an example request body. Nothing is saved and no lead is created.",
      body: `<div class="field"><label class="label" for="tm-sample">Example body (JSON)</label><textarea class="textarea tabular" id="tm-sample" rows="6">{ "name": "Jordan  Ellis", "email": "Jordan.Ellis@Harborline.co ", "phone": "(201) 555-0147", "company": "Harborline Freight", "utm": { "campaign": "winter-catalog" } }</textarea></div>
      <h3 class="section-title" style="margin-top:var(--s-4)">The lead would be</h3>
      <dl class="fields"><div><dt>First name</dt><dd>Jordan</dd></div><div><dt>Last name</dt><dd>Ellis</dd></div><div><dt>Email</dt><dd>jordan.ellis@harborline.co</dd></div><div><dt>Phone</dt><dd class="tabular">+1 201 555 0147</dd></div><div><dt>Company name</dt><dd>Harborline Freight</dd></div><div><dt>Campaign</dt><dd>winter-catalog</dd></div><div><dt>Owner</dt><dd>Priya Nair</dd></div></dl>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Close</button><button class="btn btn-primary" type="button" data-pending="Testing…" data-toast="No errors">Run test</button>` })
    + dialog({ id: "dlg-rename", title: "Rename this connection",
      body: field({ id: "rn-name", label: "Name", req: true, value: "Website enquiry form", attrs: "maxlength=100" }),
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Connection renamed">Save</button>` })
    + dialog({ id: "dlg-rotate", title: "Rotate the signing secret?",
      body: `<p>Folio creates a new secret and shows it once. The current secret keeps working for 24 hours, so you can update your website without losing enquiries.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-open="dlg-secret">Rotate secret</button>` })
    + dialog({ id: "dlg-secret", title: "Store the new signing secret now", desc: "It is shown only once. The previous secret works until 21 Dec, 14:40.",
      body: `${field({ id: "nsec", label: "Signing secret", control: `<div class="input-group"><input class="input tabular" id="nsec" readonly value="whsec_9d2b7e4a1c6f3e8b0d5a2c7f4e1b9d6a3c8f0e5b2d7a4c1f"><button class="btn btn-secondary" type="button" data-toast="Secret copied">Copy</button></div>` })}
      <label class="row" style="gap:var(--s-2)"><input type="checkbox"> I have stored the secret somewhere safe</label>`,
      foot: `<button class="btn btn-primary" type="button" data-close data-toast="Secret rotated">Done</button>` })
    + dialog({ id: "dlg-disconnect", title: "Disconnect Website enquiry form?",
      body: `<p>Folio stops accepting requests to this address at once, and deletes its signing secret. Leads already created stay.</p><p>This cannot be undone. To receive enquiries again, create a new webhook and update your website.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Disconnecting…" data-toast="Website enquiry form disconnected">Disconnect</button>` }) });

export const pages = { "settings-integrations.html": listPage, "settings-integration-detail.html": detailPage };
