/**
 * Behaviour for the signed-out pages. This is a mock: nothing is checked against a server and
 * no password is stored. There is deliberately no registration page.
 */
import { validateForm } from "./components/forms.js";
import { icon } from "./components/ui.js";
import { store } from "./store.js";
import { $, $$ } from "./utils/dom.js";
import { html, setHtml } from "./utils/html.js";

for (const node of $$("[data-icon]")) setHtml(node, icon(node.dataset.icon));

const query = new URLSearchParams(location.search);
const pause = () => new Promise((resolve) => setTimeout(resolve, 500));

function alertBox(tone, message) {
  const box = $("[data-alert]");
  if (!box) return;
  setHtml(box, message ? html`<div class="callout" data-tone="${tone}" role="alert">${icon(tone === "success" ? "circle-check" : "triangle-alert")}<div class="grow">${message}</div></div>` : "");
}

/** Validates, shows a pending button, then runs `done`. */
function onSubmit(done, rules, pendingLabel) {
  const form = $("form");
  let busy = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    alertBox("danger", "");
    const values = validateForm(form, rules);
    if (!values) return;
    busy = true;
    const button = form.querySelector('[type="submit"]');
    const label = button.textContent;
    setHtml(button, html`<span class="spinner" aria-hidden="true"></span>${pendingLabel}`);
    await pause();
    busy = false;
    button.textContent = label;
    done(values, form);
  });
}

for (const toggle of $$("[data-reveal]")) {
  toggle.addEventListener("click", () => {
    const field = document.getElementById(toggle.dataset.reveal);
    const show = field.type === "password";
    field.type = show ? "text" : "password";
    toggle.setAttribute("aria-pressed", String(show));
    toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
    setHtml(toggle, icon(show ? "eye-off" : "eye"));
  });
}

const pages = {
  login() {
    if (query.get("signedout")) alertBox("success", "You are signed out.");
    onSubmit(({ email }, form) => {
      const address = email.toLowerCase();
      if (address === "locked@folio.example") return alertBox("danger", "This account is locked after repeated failures. Another Super Admin can unlock it.");
      if (!address.endsWith("@folio.example")) {
        form.elements.password.value = "";
        return alertBox("danger", "The email or password is not correct.");
      }
      sessionStorage.setItem("folio-admin.mfa", "pending");
      location.href = "mfa.html";
      return null;
    }, null, "Signing in…");
  },
  mfa() {
    let attempts = 0;
    const field = $('[name="code"]');
    field.addEventListener("input", () => {
      field.value = field.value.replace(/\D/g, "").slice(0, 6);
    });
    onSubmit(({ code }) => {
      if (code === "123456") {
        store.setPref("signedIn", true);
        sessionStorage.removeItem("folio-admin.mfa");
        location.href = "../index.html#/overview";
        return;
      }
      attempts += 1;
      field.value = "";
      field.focus();
      if (attempts >= 3) {
        $('[type="submit"]').disabled = true;
        alertBox("danger", html`Too many wrong codes. <a href="login.html">Start again</a>.`);
      } else alertBox("danger", `That code is not correct. ${3 - attempts} attempt${3 - attempts === 1 ? "" : "s"} left.`);
    }, null, "Verifying…");
  },
  forgot() {
    onSubmit(({ email }, form) => {
      form.hidden = true;
      alertBox("success", html`If an administrator account exists for <strong>${email}</strong>, a reset link is on its way. It expires in 30 minutes.`);
      $("[data-after]").hidden = false;
    }, null, "Sending…");
  },
  reset() {
    const form = $("form");
    const password = form.elements.password;
    const rules = { length: (v) => v.length >= 12, mixed: (v) => /[a-z]/.test(v) && /[A-Z]/.test(v), digit: (v) => /\d/.test(v) };
    password.addEventListener("input", () => {
      for (const item of $$("[data-rule]")) {
        const met = rules[item.dataset.rule](password.value);
        item.dataset.met = String(met);
        setHtml(item.querySelector("span"), icon(met ? "circle-check" : "circle"));
        item.querySelector(".sr-only").textContent = met ? "met" : "not met";
      }
    });
    onSubmit(() => {
      form.hidden = true;
      $("[data-after]").hidden = false;
      alertBox("success", "Your password is changed. Other sessions were signed out. (Simulated: nothing is stored.)");
      if (query.get("from") === "account") {
        const back = $("[data-after] a");
        back.href = "../index.html#/account";
        back.textContent = "Back to my account";
      }
    }, (v) => ({
      ...(v.password && !Object.values(rules).every((rule) => rule(v.password)) ? { password: "Meet every requirement below." } : {}),
      ...(v.confirm && v.confirm !== v.password ? { confirm: "The passwords do not match." } : {}),
    }), "Saving…");
  },
  expired() {
    store.setPref("signedIn", false);
  },
  denied() {},
};

pages[document.body.dataset.page]?.();
