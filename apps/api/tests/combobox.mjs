/**
 * Chooses an option in a ComboboxField (components/shared/combobox-field.tsx): opens it from its labelled button
 * inside `scope`, types `search` into the popover's search box, and clicks the option whose accessible name matches.
 * The popover renders in a portal, so options are looked up on the page. It gives the focus back after it has closed, so
 * this waits for that: otherwise the focus would be taken from whatever the test turns to next.
 */
export async function choose(page, scope, label, search, option) {
  await scope.getByRole("button", { name: label, exact: true }).click();
  const box = page.getByRole("combobox", { name: `${label}: search` });
  await box.fill(search);
  await page.getByRole("option", { name: option }).click();
  await box.waitFor({ state: "detached" });
  // A page that opens another one has no focus left to give back.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0))).catch(() => {});
}

/** The text a ComboboxField's button shows for its current choice. */
export async function chosen(scope, label) {
  return (await scope.getByRole("button", { name: label, exact: true }).textContent())?.replace(/\s+/g, " ").trim();
}
