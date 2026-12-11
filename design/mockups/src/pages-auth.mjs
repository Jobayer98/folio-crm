// Account and access: welcome, register, verify email, sign in, forgot and reset password,
// choose workspace, create workspace and accept invitation.
import { ic, field, select, authPage } from "./kit.mjs";

const pw = (id, label, opts = {}) => `
<div class="field"><div class="label-row"><label class="label" for="${id}">${label}<span class="req" aria-hidden="true">*</span></label>${opts.aside || ""}</div>
<div class="pw-wrap"><input class="input${opts.inv ? " inv" : ""}" id="${id}" name="password" type="password" required ${opts.value ? `value="${opts.value}"` : ""} autocomplete="${opts.auto || "current-password"}" aria-describedby="${id}-h">
<button class="btn btn-ghost btn-sm pw-toggle" type="button" aria-pressed="false" onclick="const i=this.previousElementSibling;const s=i.type==='password';i.type=s?'text':'password';this.textContent=s?'Hide':'Show';this.setAttribute('aria-pressed',String(s))">Show</button></div>
<span class="hint" id="${id}-h">${opts.hint || ""}</span></div>`;

const welcome = authPage({ title: "Welcome", body: `
<div><h1>Your sales, in one place</h1><p class="lede">Leads, contacts, deals and the tasks around them, shared with your team.</p></div>
<div class="stack" style="gap:var(--s-3)"><a class="btn btn-primary btn-lg" href="register.html">Create an account</a><a class="btn btn-secondary btn-lg" href="sign-in.html">Sign in</a></div>
<p class="auth-alt">Invited by your team? Open the link in your invitation email.</p>` });

const signIn = authPage({ title: "Sign in", states: ["Data", "Loading", "Error"], body: `
<div><h1>Sign in to Folio</h1><p class="lede">Welcome back. Pick up where your team left off.</p></div>
<form class="stack auth-fields" onsubmit="event.preventDefault()" novalidate>
  <div data-when="error"><div class="banner banner-danger" role="alert">${ic("alert-circle")}<div class="banner-body"><span class="banner-title">That email and password don’t match</span><span class="muted">Check both and try again. After 10 tries in 15 minutes, sign-in pauses for a while.</span></div></div></div>
  ${field({ id: "si-email", label: "Email", req: true, type: "email", value: "amara@lanternbay.co", attrs: 'name="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false"' })}
  ${pw("si-pw", "Password", { value: "correct horse battery", inv: true, aside: '<a class="label-link" href="forgot-password.html">Forgot password?</a>' })}
  <div data-when="data"><a class="btn btn-primary btn-lg" href="workspaces.html">Sign in</a></div>
  <div data-when="loading"><button class="btn btn-primary btn-lg" type="button" aria-busy="true" disabled><span class="spinner" aria-hidden="true"></span>Signing in…</button></div>
  <div data-when="error"><a class="btn btn-primary btn-lg" href="workspaces.html">Sign in</a></div>
</form>
<p class="auth-alt">New to Folio? <a href="register.html">Create an account</a></p>` });

const register = authPage({ title: "Create an account", step: 1, body: `
<div><h1>Create your account</h1><p class="lede">You’ll set up or join a workspace next.</p></div>
<form class="stack auth-fields" onsubmit="event.preventDefault()">
  ${field({ id: "rg-name", label: "Your name", req: true, value: "Amara Okafor", attrs: 'autocomplete="name"' })}
  ${field({ id: "rg-email", label: "Work email", req: true, type: "email", value: "amara@lanternbay.co", attrs: 'name="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false"' })}
  ${pw("rg-pw", "Password", { auto: "new-password", hint: "Use 12 to 128 characters." })}
  <a class="btn btn-primary btn-lg" href="verify.html">Create account</a>
</form>
<p class="auth-alt">Already have an account? <a href="sign-in.html">Sign in</a></p>` });

const verify = authPage({ title: "Verify your email", step: 2, states: ["Waiting", "Verified", "Expired"], body: `
<div data-when="waiting" class="stack auth-fields">
  <div><span class="auth-icon">${ic("mail", "ico-lg")}</span><h1>Check your inbox</h1><p class="lede">We sent a link to <strong>amara@lanternbay.co</strong>. Open it to verify your email and continue.</p></div>
  <button class="btn btn-secondary btn-lg" type="button" disabled>Resend email in 0:42</button>
  <p class="hint">Not there? Check spam or promotions. The link works for 24 hours.</p>
  <p class="auth-alt">Wrong address? <a href="register.html">Register again with another email</a></p>
</div>
<div data-when="verified" class="stack auth-fields">
  <div><span class="auth-icon auth-icon-success">${ic("check-circle", "ico-lg")}</span><h1>Email verified</h1><p class="lede">amara@lanternbay.co is confirmed. Next, create a workspace or open an invitation from your team.</p></div>
  <a class="btn btn-primary btn-lg" href="onboarding.html">Create a workspace</a>
</div>
<div data-when="expired" class="stack auth-fields">
  <div><span class="auth-icon auth-icon-danger">${ic("alert")}</span><h1>This link no longer works</h1><p class="lede">It expired or was already used. Sign in to get a new one, or register again.</p></div>
  <a class="btn btn-primary btn-lg" href="sign-in.html">Sign in</a>
  <p class="auth-alt">No account yet? <a href="register.html">Register again</a></p>
</div>` });

const forgot = authPage({ title: "Forgot password", body: `
<div><h1>Reset your password</h1><p class="lede">Enter your account email. If it has an account, we’ll send a link that works for 30 minutes.</p></div>
<form class="stack auth-fields" onsubmit="event.preventDefault()">
  ${field({ id: "fp-email", label: "Email", req: true, type: "email", value: "amara@lanternbay.co", attrs: 'name="email" autocomplete="username" inputmode="email" autocapitalize="off" spellcheck="false"'  })}
  <button class="btn btn-primary btn-lg" type="button" data-toast="If that email has an account, a reset link is on its way">Send reset link</button>
</form>
<p class="auth-alt"><a href="sign-in.html">Back to sign in</a></p>` });

const reset = authPage({ title: "Choose a new password", body: `
<div><h1>Choose a new password</h1><p class="lede">For amara@lanternbay.co. You’ll be signed out everywhere, then you can sign in with it.</p></div>
<form class="stack auth-fields" onsubmit="event.preventDefault()">
  <input type="hidden" name="username" autocomplete="username" value="amara@lanternbay.co">
  ${pw("rp-pw", "New password", { auto: "new-password", hint: "Use 12 to 128 characters." })}
  ${pw("rp-pw2", "Repeat new password", { auto: "new-password" })}
  <a class="btn btn-primary btn-lg" href="sign-in.html">Save password</a>
</form>` });

const workspaces = authPage({ title: "Choose a workspace", aside: false, body: `
<div><h1>Choose a workspace</h1><p class="lede">Signed in as amara@lanternbay.co.</p></div>
<div class="stack" style="gap:var(--s-2)">
  <a class="choice" href="home.html"><span class="ws-mark" aria-hidden="true">LB</span><span class="grow"><strong>Lantern Bay Supply</strong><span>Owner</span></span>${ic("chevron-right", "subtle")}</a>
  <a class="choice" href="home.html"><span class="ws-mark ws-mark-alt" aria-hidden="true">HP</span><span class="grow"><strong>Harbor Print Studio</strong><span>Admin</span></span>${ic("chevron-right", "subtle")}</a>
</div>
<a class="btn btn-secondary btn-lg" href="onboarding.html">${ic("plus")}Create a workspace</a>
<p class="auth-alt"><a href="sign-in.html">Sign out</a></p>` });

const onboarding = authPage({ title: "Create a workspace", step: 3, body: `
<div><h1>Create a workspace</h1><p class="lede">A workspace holds your team’s leads, contacts and deals. You’ll be its Owner.</p></div>
<form class="stack auth-fields" onsubmit="event.preventDefault()">
  ${field({ id: "ob-name", label: "Workspace name", req: true, value: "Lantern Bay Supply", hint: "Usually your company’s name.", attrs: "maxlength=200" })}
  ${field({ id: "ob-cur", label: "Currency", req: true, control: `<div class="input-icon">${ic("search")}<input class="input" id="ob-cur" role="combobox" aria-expanded="false" value="USD, US dollar"></div>`, hint: "Can’t be changed after your first deal." })}
  ${field({ id: "ob-tz", label: "Time zone", req: true, control: select("ob-tz", ["America/New_York (Eastern)", "America/Chicago (Central)", "America/Los_Angeles (Pacific)", "Europe/London", "Asia/Dhaka"], "America/New_York (Eastern)"), hint: "Taken from your browser. Used for due times and reports." })}
  ${field({ id: "ob-ph", label: "Default phone country", control: select("ob-ph", ["Not set", "United States (+1)", "Canada (+1)", "United Kingdom (+44)", "Bangladesh (+880)"], "United States (+1)"), hint: "Optional. Numbers without a country code are read in this country." })}
  <a class="btn btn-primary btn-lg" href="home.html">Create workspace</a>
</form>` });

const inviteCard = `<div class="invite-card">
  <div class="row"><span class="ws-mark" aria-hidden="true">LB</span><div><strong>Lantern Bay Supply</strong><div class="subtle" style="font-size:var(--text-sm)">You’ll join as a Rep</div></div></div>
  <dl class="fields"><div><dt>Invited by</dt><dd>Daniel Reyes, Admin</dd></div><div><dt>Invited address</dt><dd>jordan.ellis@lanternbay.co</dd></div><div><dt>Link expires</dt><dd class="tabular">15 Dec 2026</dd></div></dl>
</div>`;
const invite = authPage({ title: "Join Lantern Bay Supply", states: ["Ready", "Signed out", "Wrong account", "Invalid"], body: `
<div data-when="ready" class="stack auth-fields">
  <div><h1>Join Lantern Bay Supply</h1><p class="lede">Daniel Reyes invited you to work with the team in Folio.</p></div>
  ${inviteCard}
  <a class="btn btn-primary btn-lg" href="home.html">Join Lantern Bay Supply</a>
</div>
<div data-when="signed out" class="stack auth-fields">
  <div><h1>Join Lantern Bay Supply</h1><p class="lede">Sign in or create an account with the invited address to accept.</p></div>
  ${inviteCard}
  <a class="btn btn-primary btn-lg" href="sign-in.html">Sign in to accept</a>
  <p class="auth-alt">New to Folio? <a href="register.html">Create an account</a></p>
</div>
<div data-when="wrong account" class="stack auth-fields">
  <div><span class="auth-icon auth-icon-warning">${ic("alert")}</span><h1>This invitation is for another address</h1><p class="lede">It was sent to j***@lanternbay.co, and you’re signed in as amara@lanternbay.co. Sign in with the invited address to join.</p></div>
  <a class="btn btn-primary btn-lg" href="sign-in.html">Sign in with another account</a>
</div>
<div data-when="invalid" class="stack auth-fields">
  <div><span class="auth-icon auth-icon-muted">${ic("x-circle")}</span><h1>This invitation no longer works</h1><p class="lede">It expired or was revoked. Ask whoever invited you to send a new one.</p></div>
  <a class="btn btn-secondary btn-lg" href="workspaces.html">Go to your workspaces</a>
</div>` });

export const pages = {
  "welcome.html": welcome, "sign-in.html": signIn, "register.html": register, "verify.html": verify,
  "forgot-password.html": forgot, "reset-password.html": reset, "workspaces.html": workspaces,
  "onboarding.html": onboarding, "accept-invitation.html": invite,
};
