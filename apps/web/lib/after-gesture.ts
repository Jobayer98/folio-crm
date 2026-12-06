"use client";

// Runs work after the current pointer gesture has finished (D55 follow-up, found by the M04-C01 touch check).
//
// Checking a field when it loses focus can show an error message that pushes the rest of the form down. Focus moves on
// mousedown, so if the check renders at once, the button the user pressed moves before mouseup and the click lands on
// something else (on touch, the compat mousedown, mouseup and click arrive together right after the tap). Deferring
// the check until the gesture's click has been dispatched keeps every tap and click on the control that was pressed.

let pressed = false;
let installed = false;

function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pointerdown", () => (pressed = true), true);
  window.addEventListener("pointerup", () => (pressed = false), true);
  window.addEventListener("pointercancel", () => (pressed = false), true);
}

// Listen from the moment this module loads, so the first press is already tracked when its blur arrives.
install();

/** Calls `run` once the current pointer gesture (if any) has completed, including its click. */
export function afterGesture(run: () => void) {
  install();
  if (!pressed) {
    // Keyboard, or touch whose compat mouse events are dispatched together with this blur: next task.
    window.setTimeout(run, 0);
    return;
  }
  // A mouse or pen is still down: wait for its release, then let the click dispatch first.
  window.addEventListener("pointerup", () => window.setTimeout(run, 0), { once: true, capture: true });
}
