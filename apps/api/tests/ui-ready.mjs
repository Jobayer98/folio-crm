// Waits for the moment a person could act, so browser tests do not race the UI on a busy machine. Each wait is
// bounded and returns whether the condition was met, so the assertion that follows still decides the test.
// Each check is its own function: the app's script policy refuses code built from strings inside the page.

const LIMIT_MS = 5_000;

/** True once the element itself has keyboard focus. */
export const hasFocus = (locator) =>
  locator.evaluate(
    (node, limit) =>
      new Promise((resolve) => {
        const end = performance.now() + limit;
        const step = () => (node === document.activeElement ? resolve(true) : performance.now() > end ? resolve(false) : requestAnimationFrame(step));
        step();
      }),
    LIMIT_MS,
  );

/**
 * Makes every page opened after this late with its work, as on a busy computer: what the page puts off until "right
 * after this" comes only after several frames. A step that waits a frame or two for a field to be enabled then comes
 * too early every time, not only now and then.
 */
export const drawLate = (page) =>
  page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    const later = window.setTimeout;
    MessagePort.prototype.postMessage = function (...message) {
      later(() => post.apply(this, message), 50);
    };
    window.setTimeout = (run, delay = 0, ...rest) => later(run, Math.max(delay, 50), ...rest);
  });

/** True once keyboard focus is inside the element: a dialog that has taken focus is ready for keys. */
export const focusWithin = (locator) =>
  locator.evaluate(
    (node, limit) =>
      new Promise((resolve) => {
        const end = performance.now() + limit;
        const step = () => (node.contains(document.activeElement) ? resolve(true) : performance.now() > end ? resolve(false) : requestAnimationFrame(step));
        step();
      }),
    LIMIT_MS,
  );

/**
 * True once the element and its children have no running animation and a few frames have passed, so an overlay that
 * has finished opening also listens for outside clicks.
 */
export const settled = (locator) =>
  locator.evaluate(
    (node, limit) =>
      new Promise((resolve) => {
        const end = performance.now() + limit;
        let quiet = 0;
        const step = () => {
          quiet = node.getAnimations({ subtree: true }).every((a) => a.playState !== "running") ? quiet + 1 : 0;
          if (quiet >= 3) return resolve(true);
          if (performance.now() > end) return resolve(false);
          requestAnimationFrame(step);
        };
        step();
      }),
    LIMIT_MS,
  );

/** The element's animation name once it equals `name`, or the current one after the limit (for the assertion). */
export const animationBecomes = (locator, name) =>
  locator.evaluate(
    (node, [want, limit]) =>
      new Promise((resolve) => {
        const end = performance.now() + limit;
        const step = () => {
          const current = getComputedStyle(node).animationName;
          if (current === want || performance.now() > end) return resolve(current);
          requestAnimationFrame(step);
        };
        step();
      }),
    [name, LIMIT_MS],
  );
