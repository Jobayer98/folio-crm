/** Boot: shell, router and global keyboard shortcuts. */
import { openPrototypeControls, openShortcuts } from "./components/demo.js";
import { hasOverlay } from "./components/overlays.js";
import { openPalette } from "./components/palette.js";
import { mountShell, toggleSidebar } from "./components/shell.js";
import { globalActions, startRouter } from "./router.js";
import { store } from "./store.js";

if (!store.prefs.signedIn) {
  location.replace("pages/login.html");
} else {
  globalActions["prototype-controls"] = openPrototypeControls;
  mountShell();
  startRouter();
}

const GO = { o: "overview", b: "businesses", u: "users", s: "support" };
let goPending = false;

document.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === "k") {
    event.preventDefault();
    if (!hasOverlay()) openPalette();
    return;
  }
  const typing = event.target.closest?.("input, textarea, select, [contenteditable]");
  if (typing || event.ctrlKey || event.metaKey || event.altKey || hasOverlay()) return;
  if (goPending && GO[key]) {
    goPending = false;
    location.hash = `#/${GO[key]}`;
    return;
  }
  goPending = false;
  if (key === "g") {
    goPending = true;
    setTimeout(() => {
      goPending = false;
    }, 1200);
  } else if (event.key === "[") toggleSidebar();
  else if (event.key === "?") openShortcuts();
  else if (event.key === "/") {
    event.preventDefault();
    openPalette();
  }
});
