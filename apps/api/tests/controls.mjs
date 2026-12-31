// Browser-test steps for the app's own controls, which are not native form elements.

/** Opens a select and picks the option with this visible text. */
export async function pick(page, trigger, option) {
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** The texts a select offers, in order. The select is closed again afterwards. */
export async function optionsOf(page, trigger) {
  await trigger.click();
  const list = page.getByRole("listbox");
  const texts = await list.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  await list.waitFor({ state: "detached" });
  return texts;
}

/** Waits until the keyboard is on this option of an open list. A key pressed before that is lost or meant for another. */
export const onOption = (page, text = "") => page.locator('[role="option"]:focus').filter({ hasText: text }).waitFor();

/** The text a select currently shows. */
export const chosenIn = async (trigger) => (await trigger.textContent()).trim();

/**
 * Drags with the pointer the way a person does: press, travel far enough for a drag to start, move onto the target in
 * steps, release. `position` is measured from the target's top left; the default is its middle.
 */
export async function drag(page, source, target, position) {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 16, start.y, { steps: 4 });
  await target.scrollIntoViewIfNeeded();
  const to = await target.boundingBox();
  await page.mouse.move(to.x + (position?.x ?? to.width / 2), to.y + (position?.y ?? to.height / 2), { steps: 12 });
  await page.mouse.up();
}
