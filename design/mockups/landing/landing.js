const root = document.documentElement;
const choices = [...document.querySelectorAll("[data-choice]")];
function choose() {
  stopArtwork();
  const active = choices.find((item) => item.dataset.choice === location.hash.slice(1)) ?? choices[0];
  for (const choice of choices) choice.setAttribute("aria-pressed", String(choice === active));
  root.dataset.concept = active.dataset.choice;
  document.title = active.textContent + " | Folio CRM";
  play(root.dataset.concept);
}

for (const choice of choices) {
  choice.addEventListener("click", () => {
    if (choice.dataset.choice === root.dataset.concept) play(root.dataset.concept);
    else location.hash = choice.dataset.choice;
  });
}
for (const button of document.querySelectorAll("[data-open]")) {
  button.addEventListener("click", () => byId(button.dataset.open).showModal());
}
byId("replay").addEventListener("click", () => play(root.dataset.concept));
window.addEventListener("hashchange", choose);
choose();
