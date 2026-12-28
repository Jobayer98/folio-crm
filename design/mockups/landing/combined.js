// In the combined study the plane links two small, layered versions of the network nodes.
const paper = document.querySelector(".paper");
paper.insertAdjacentHTML("beforeend", `
  <g class="markers">
    <defs>
      <linearGradient id="disc" x1=".1" y1=".1" x2=".7" y2="1">
        <stop stop-color="white"/><stop offset="1" stop-color="#dceaff"/>
      </linearGradient>
      <linearGradient id="lip"><stop stop-color="#8dbaff"/><stop offset=".57" stop-color="#c3dbff"/><stop offset="1" stop-color="#4883ee"/></linearGradient>
      <g id="station">
        <ellipse cy="13" rx="40" ry="35" fill="#3765b4" opacity=".13"/>
        <circle cy="8" r="36" fill="#1f4fd1"/>
        <circle cy="5" r="36" fill="url(#lip)" stroke="#94c2ff"/>
        <circle r="36" fill="url(#disc)" stroke="white" stroke-width="2"/>
        <circle r="30" fill="none" stroke="#c5d9fa"/>
      </g>
    </defs>
    <path id="destination" d="M882 59 C991 6 1082 60 1199 132" fill="none" stroke="#6895e7" stroke-width="2" stroke-dasharray="4 9" stroke-linecap="round"/>
    <g transform="translate(241 146)"><use href="#station"/>
      <g fill="none" stroke="#1f4fd1" stroke-linecap="round" stroke-width="3">
        <circle cy="-7" r="6"/><path d="M-12 13v-3c0-10 24-10 24 0v3"/>
      </g>
    </g>
    <g transform="translate(1199 132)"><use href="#station"/>
      <path id="arrival" d="m-12 0 8 9 17-19" fill="none" stroke="#1f4fd1" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </g>`);

const symbols = {
  person: "M0 -3a13 13 0 1 1 0-26 13 13 0 1 1 0 26 M-24 25v-5c0-20 48-20 48 0v5",
  case: "M-27-13h54v37h-54z M-12-13v-10h24v10M-27 0Q0 12 27 0M0 5v5",
  calendar: "M-23-18h46v42h-46zM-23-4h46M-11-25v14M11-25v14M-9 9l6 6 12-12",
  check: "m-23 1 16 16 31-36",
};
function stamp(face) {
  const seal = byId("seal");
  seal.setAttribute("d", symbols[face]);
  seal.setAttribute("stroke-width", face === "check" ? 10 : 6);
  seal.setAttribute("transform", "rotate(-36)");
}
stamp("person");

function fly() {
  play("paper");
  if (reduced.matches) return;
  animate(byId("destination"), [{ opacity: 0 }, { opacity: 1 }], 550, 2110);
  animate(byId("arrival"), [{ strokeDasharray: "0 45" }, { strokeDasharray: "45 45" }], 400, 2650);
}
document.querySelector(".again").addEventListener("click", fly);
const scenes = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const scene = entry.target.dataset.art;
    scenes.unobserve(entry.target);
    if (scene === "paper") fly();
    else play(scene);
  }
}, { threshold: .3 });
for (const art of document.querySelectorAll("[data-art]")) scenes.observe(art);

const steps = document.querySelectorAll(".steps button");
for (const button of steps) {
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") === "false";
    for (const step of steps) {
      const selected = open && button === step;
      step.setAttribute("aria-expanded", String(selected));
      byId(step.getAttribute("aria-controls")).hidden = !selected;
    }
    if (!open) return;
    stopArtwork(document.querySelector(".stack"));
    stamp(button.dataset.face);
    if (!reduced.matches) {
      animate(document.querySelector("#layers > g:last-child .sheet"),
        [{ transform: "translateY(0)" }, { transform: "translateY(-20px)" }, { transform: "translateY(0)" }], 450);
      animate(byId("seal"), [{ opacity: 0 }, { opacity: 1 }], 260, 80);
    }
  });
}

const menu = document.querySelector(".menu");
const links = byId("links");
function closeMenu() {
  menu.setAttribute("aria-expanded", "false");
}
menu.addEventListener("click", () => menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") === "false")));
links.addEventListener("click", closeMenu);
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target)) closeMenu();
});
document.addEventListener("focusin", (event) => {
  if (event.target !== menu && !links.contains(event.target)) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    closeMenu();
    menu.focus();
  }
});
matchMedia("(max-width: 44rem)").addEventListener("change", closeMenu);
