/**
 * Chooses an option in a ComboboxField (components/shared/combobox-field.tsx): opens it from its labelled button
 * inside `scope`, types `search` into the popover's search box, and clicks the option whose accessible name matches.
 * The popover renders in a portal, so options are looked up on the page.
 */
export async function choose(page, scope, label, search, option) {
  await scope.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("combobox", { name: `${label}: search` }).fill(search);
  await page.getByRole("option", { name: option }).click();
}

/** The text a ComboboxField's button shows for its current choice. */
export async function chosen(scope, label) {
  return (await scope.getByRole("button", { name: label, exact: true }).textContent())?.replace(/\s+/g, " ").trim();
}
