// Shared inline vectors keep both design previews usable directly from disk.
document.querySelector("[data-art=paper]").insertAdjacentHTML("beforeend", `
<svg class="scene paper" viewBox="0 0 1440 380" preserveAspectRatio="none">
  <defs>
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#e2edff" stop-opacity="0"/><stop offset="1" stop-color="#dae9ff"/>
    </linearGradient>
    <linearGradient id="mist" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
      <stop stop-color="#9bb9ec" stop-opacity="0"/><stop offset="1" stop-color="#9bb9ec"/>
    </linearGradient>
    <linearGradient id="fold" x1="0" x2=".85" y1="0" y2="1">
      <stop stop-color="#eaf5ff"/><stop offset=".36" stop-color="#89b9ff"/>
      <stop offset=".7" stop-color="#3171f5"/><stop offset="1" stop-color="#1037bd"/>
    </linearGradient>
    <linearGradient id="back" x2=".94" y2=".45">
      <stop stop-color="#8ebfff"/><stop offset=".5" stop-color="#2765ed"/><stop offset="1" stop-color="#072383"/>
    </linearGradient>
    <linearGradient id="face" x1="0" y1="1" x2=".96" y2=".15">
      <stop stop-color="#081e79"/><stop offset=".44" stop-color="#194dde"/>
      <stop offset=".8" stop-color="#548fff"/><stop offset="1" stop-color="#cfeaff"/>
    </linearGradient>
    <linearGradient id="crest" x1=".95" x2=".15" y1=".1" y2=".9">
      <stop stop-color="#f4fbff"/><stop offset=".38" stop-color="#a1caff"/>
      <stop offset=".8" stop-color="#518dfe"/><stop offset="1" stop-color="#2156df"/>
    </linearGradient>
    <linearGradient id="fin" x1=".12" x2=".89" y1=".95" y2="0">
      <stop stop-color="#1b59e8"/><stop offset=".5" stop-color="#79aaff"/><stop offset="1" stop-color="#e4f5ff"/>
    </linearGradient>
    <linearGradient id="wing" x1=".1" x2=".9" y1=".8" y2="0">
      <stop stop-color="#0f43d7"/><stop offset=".54" stop-color="#2971ff"/><stop offset="1" stop-color="#95c4ff"/>
    </linearGradient>
    <linearGradient id="wing-light" x1="0" y1="0" x2="1" y2=".3">
      <stop stop-color="#b5d5ff"/><stop offset=".52" stop-color="#76aeff"/><stop offset="1" stop-color="#3171f5"/>
    </linearGradient>
  </defs>
  <rect width="1440" height="380" fill="url(#sky)"/>
  <g id="folds">
  <g id="distance" fill="none" stroke="url(#mist)" stroke-width="1"></g>
  <g id="far" stroke="#fff" stroke-opacity=".6">
    <path fill="url(#fold)" d="M-90 4 Q125 42 350 216 T840 426 H-90Z"/>
    <path fill="url(#fin)" d="M1530 7 Q1320 5 1070 192 T552 420 H1530Z"/>
    <path fill="url(#back)" d="M1530 7 Q1240 42 1190 245 L1054 410 H1530Z"/>
    <path fill="url(#face)" d="M-90 4 Q136 58 220 243 L380 400 H-90Z"/>
  </g>
  <g id="middle">
    <path fill="url(#crest)" d="M-120 112 C278 37 378 368 1030 407 H-120Z"/>
    <path fill="url(#face)" d="M-120 112 C195 65 308 382 572 413 H-120Z"/>
    <path fill="url(#fold)" d="M1560 125 C1162 55 1058 357 512 407 H1560Z"/>
    <path fill="url(#back)" d="M1560 125 C1254 70 1125 388 829 410 H1560Z"/>
    <g id="edges" fill="none" stroke="#fbfdff"></g>
  </g>
  <g id="near">
    <path d="M-80 219 C260 107 371 487 906 395 H-80Z" fill="url(#fold)"/>
    <path d="M1540 216 C1204 119 992 476 537 399 H1540Z" fill="url(#crest)"/>
    <g id="pleats" fill="none" stroke="#f5fbff"></g>
  </g>
  </g>
  <defs>
    <path id="route" d="M241 146 C352 147 462 313 579 283 C678 258 597 170 562 231 C533 286 646 296 724 202"/>
    <mask id="reveal">
      <use id="trail" href="#route" stroke="white" fill="none" stroke-width="7"/>
    </mask>
  </defs>
  <use href="#route" mask="url(#reveal)" fill="none" stroke="#306bed" stroke-width="2.4" stroke-dasharray="5 9" stroke-linecap="round"/>
  <g id="jet">
    <path d="M635 152 L862 66 719 179Z" fill="url(#wing-light)"/>
    <path d="M719 179 L862 66 735 226Z" fill="#0a309e"/>
    <path d="M735 226 L755 181 862 66Z" fill="#1138a0"/>
    <path d="M738 186 L862 66 804 223Z" fill="url(#wing)"/>
    <path d="M719 179 L862 66 738 186 735 226Z" fill="url(#fin)"/>
    <path d="M635 152 L719 179 862 66 738 186 804 223" fill="none" stroke="#e6f4ff" stroke-width="1.2"/>
  </g>
</svg>
`);
document.querySelector("[data-art=network]").insertAdjacentHTML("beforeend", `
<svg class="scene network" viewBox="0 0 640 560">
  <defs>
    <linearGradient id="wire">
      <stop stop-color="#527ec5" stop-opacity=".2"/><stop offset=".46" stop-color="#58a7ff"/>
      <stop offset=".56" stop-color="#d0ebff"/><stop offset="1" stop-color="#498dff" stop-opacity=".3"/>
    </linearGradient>
    <radialGradient id="hub">
      <stop stop-color="#357df7" stop-opacity=".38"/><stop offset="1" stop-color="#164bb9" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="medal" x2=".25" y2="1">
      <stop stop-color="#203f72"/><stop offset="1" stop-color="#0a1d39"/>
    </linearGradient>
    <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <circle cx="12" cy="12" r="1" fill="#8aaee7" opacity=".28"/>
    </pattern>
    <g id="node">
      <circle r="35" fill="#04132a" stroke="#335281"/>
      <circle r="30" fill="url(#medal)" stroke="#527cb1"/>
    </g>
  </defs>
  <rect width="640" height="560" fill="url(#grid)"/>
  <circle cx="326" cy="280" r="243" fill="url(#hub)"/>
  <g id="wires" fill="none" stroke="url(#wire)"></g>
  <g id="signals" fill="#dcefff"></g>
  <g fill="none" stroke="#daecff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <g transform="translate(86 93)"><use href="#node"/><rect x="-13" y="-10" width="26" height="20" rx="3"/><path d="m-12 -8 12 9 12-9"/></g>
    <g transform="translate(50 280)"><use href="#node"/><circle cy="-6" r="6"/><path d="M-11 12v-2a11 8 0 0 1 22 0v2"/></g>
    <g transform="translate(86 467)"><use href="#node"/><path d="M-10-10h20a3 3 0 0 1 3 3V6a3 3 0 0 1-3 3H0l-9 5V9h-1a3 3 0 0 1-3-3V-7a3 3 0 0 1 3-3ZM-6-3H6M-6 2h7"/></g>
    <g transform="translate(554 93)"><use href="#node"/><rect x="-12" y="-10" width="24" height="22" rx="3"/><path d="M-12-3h24M-6-13v6M6-13v6M-5 4l3 3 6-6"/></g>
    <g transform="translate(590 280)"><use href="#node"/><path d="M-12 11V-7h24v18ZM-6-7v-5H6v5M-12 0Q0 6 12 0M0 2v3"/></g>
    <g transform="translate(554 467)"><use href="#node"/><circle r="13"/><path id="tick" d="m-6 0 4 4 8-9"/></g>
  </g>
  <g transform="translate(320 280)">
    <circle r="91" fill="none" stroke="#649fea" stroke-opacity=".4" stroke-dasharray="1 5" stroke-width="3"/>
    <circle r="77" fill="url(#medal)" stroke="#83bfff"/>
    <circle r="68" fill="#0a1d39" stroke="#355985"/>
    <g transform="translate(-44 -44)"><g transform="skewY(-22)">
      <rect y="16" width="64" height="44" rx="6" fill="#1178ff"/>
      <rect x="24" y="60" width="64" height="44" rx="6" fill="#e7f1ff"/>
    </g></g>
  </g>
</svg>
`);
document.querySelector("[data-art=stack]").insertAdjacentHTML("beforeend", `
<svg class="scene stack" viewBox="0 0 640 590">
  <defs>
    <linearGradient id="blue-tab" x1=".3" y1=".1" x2=".75" y2=".8">
      <stop stop-color="#bbdaff"/><stop offset=".32" stop-color="#5398ff"/>
      <stop offset=".72" stop-color="#2058ed"/><stop offset="1" stop-color="#1033ae"/>
    </linearGradient>
    <linearGradient id="porcelain" x1=".4" y1=".05" x2=".8" y2=".9">
      <stop stop-color="#ffffff"/><stop offset=".45" stop-color="#ecf5ff"/><stop offset="1" stop-color="#86b3fb"/>
    </linearGradient>
    <linearGradient id="rim">
      <stop stop-color="#6baafb"/><stop offset=".43" stop-color="#1545cf"/><stop offset=".477" stop-color="#75a8ff"/>
      <stop offset=".49" stop-color="#1a43b3"/><stop offset=".9" stop-color="#051e82"/><stop offset="1" stop-color="#245ada"/>
    </linearGradient>
    <linearGradient id="silk">
      <stop stop-color="#ccdef7"/><stop offset=".42" stop-color="#99b6ee"/><stop offset=".47" stop-color="#fff"/>
      <stop offset=".54" stop-color="#7b9ace"/><stop offset="1" stop-color="#455f9c"/>
    </linearGradient>
    <radialGradient id="floor">
      <stop stop-color="#224383" stop-opacity=".55"/><stop offset="1" stop-color="#4971b5" stop-opacity="0"/>
    </radialGradient>
    <path id="folder" d="M58 264Q36 253 58 242L164 189Q174 184 189 186L236 192 323 148Q340 140 357 148L575 257Q597 268 575 279L324 404Q308 412 292 404Z"/>
    <g id="file">
      <use href="#folder" y="11" fill="url(#silk)"/>
      <path fill="url(#silk)" d="M47 253L586 268v11L47 264Z"/>
      <use href="#folder" fill="url(#porcelain)" stroke="white" stroke-width="2"/>
    </g>
  </defs>
  <ellipse fill="url(#floor)" cx="333" cy="437" rx="304" ry="123"/>
  <g id="layers">
    <g transform="translate(0 112)"><g class="sheet">
      <use href="#folder" y="14" fill="url(#rim)"/>
      <path fill="url(#rim)" d="M47 253L586 268v14L47 267Z"/>
      <use href="#folder" fill="url(#blue-tab)" stroke="#8ec1ff" stroke-width="2"/>
    </g></g>
    <g transform="translate(0 43)"><g class="sheet"><use href="#file"/></g></g>
    <g transform="translate(0 -28)"><g class="sheet"><use href="#file"/></g></g>
    <g transform="translate(0 -117)"><g class="sheet">
      <use href="#folder" y="15" fill="url(#rim)"/>
      <path fill="url(#rim)" d="M47 253L586 268v15L47 268Z"/>
      <use href="#folder" fill="url(#blue-tab)" stroke="#c6e5ff" stroke-width="2"/>
      <g transform="matrix(1 .5 -1 .5 318 279)" fill="none" stroke="#eaf7ff">
        <circle r="57" stroke-width="5"/>
        <path id="seal" transform="rotate(-36)" d="m-23 1 16 16 31-36" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
    </g></g>
  </g>
</svg>
`);

const byId = (id) => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 42rem)");


function draw(parent, name, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  parent.append(element);
  return element;
}

// The paper edges follow the curvature of each folded sheet.
for (let i = 0; i < 18; i++) {
  for (const mirror of ["", "translate(1440 0) scale(-1 1)"]) {
    const offset = i * 4;
    draw(byId("distance"), "path", {
      d: `M-20 ${-65 + offset} C290 ${-12 + offset} 372 ${330 + offset} 790 350`,
      transform: mirror, opacity: .48 - i * .018,
    });
    draw(byId("pleats"), "path", {
      d: `M-80 ${219 + offset} C260 ${107 + offset} 371 ${487 + offset / 3} 906 395`,
      transform: mirror, opacity: i ? .28 - i * .014 : .9,
    });
  }
  draw(byId("edges"), "path", {
    d: `M-120 ${112 + i * 3} C278 ${37 + i * 3} 378 ${368 + i} 1030 407`,
    opacity: i ? .36 - i * .02 : .95,
  });
}

const pulses = [];
for (const side of [0, 1]) {
  for (const lane of [-1, 0, 1]) {
    const y = 280 + lane * 187;
    const x = lane ? 86 : 50;
    for (let i = -12; i <= 12; i++) {
      const start = side ? 640 - x : x;
      const spread = i * (lane ? 4 : 6);
      const handle = side ? 523 : 117;
      const end = side ? 388 : 252;
      const d = `M${start} ${y} C${handle} ${y + spread} ${end} ${280 + spread} 320 280`;
      draw(byId("wires"), "path", { d, opacity: i ? .45 - Math.abs(i) / 34 : 1, "stroke-width": i ? .85 : 1.5 });
      if (!i) {
        const line = draw(byId("signals"), "g", {});
        drawPulse(line, d, side, lane);
      }
    }
  }
}

function drawPulse(line, d, side, lane) {
  draw(line, "circle", { r: 4 });
  line.style.offsetPath = 'path("' + d + '")';
  line.style.offsetDistance = (side ? 36 - lane * 12 : 44 + lane * 15) + "%";
  pulses.push({ line, side, lane });
}

function fitPaper() {
  document.querySelector(".paper").setAttribute("viewBox", phone.matches ? "384 0 672 380" : "0 0 1440 380");
  byId("folds").setAttribute("transform", phone.matches ? "translate(300 75) scale(.58 .84)" : "");
}

function animate(element, frames, duration, delay = 0, easing = "cubic-bezier(.2,.8,.2,1)") {
  element.animate(frames, { duration, delay, easing, fill: "backwards" });
}
function stopArtwork(scope = document) {
  for (const animation of scope.getAnimations({ subtree: true })) animation.cancel();
}
function play(concept) {
  stopArtwork(document.querySelector("." + concept));
  if (reduced.matches) return;
  if (concept === "paper") {
    ["far", "middle", "near"].forEach((id, i) => {
      animate(byId(id), [{ transform: "translateY(84px)" }, { transform: "translateY(0)" }], 1100, 120 * i);
    });
    const route = byId("route");
    const length = route.getTotalLength();
    const flight = [];
    let angle = 0;
    // The fold opens as the plane clears the loop. Keep its tail on the ink line.
    for (let frame = 0; frame <= 100; frame++) {
      const t = frame / 100;
      const point = route.getPointAtLength(length * t);
      const next = route.getPointAtLength(Math.min(length, length * t + 2));
      // Follow the tangent through the full turn without reversing at ±180 degrees.
      let heading = frame === 100 ? 0 : Math.atan2(next.y - point.y, next.x - point.x) * 180 / Math.PI + 44;
      while (heading - angle > 180) heading -= 360;
      while (heading - angle < -180) heading += 360;
      angle = heading;
      const scale = .13 + .87 * Math.pow(t, 8);
      const transform = `translate(${point.x - 724}px,${point.y - 202}px) rotate(${angle}deg) scale(${scale})`;
      flight.push({ transform, opacity: Math.min(1, t * 8) });
    }
    const duration = 2900;
    const ease = "cubic-bezier(.35,.05,.2,1)";
    animate(byId("jet"), flight, duration, 130, ease);
    animate(byId("trail"), [
      { strokeDasharray: `0 ${length + 1}` },
      { strokeDasharray: `${length} ${length + 1}` },
    ], duration, 130, ease);
  } else if (concept === "network") {
    for (const { line, side, lane } of pulses) {
      animate(line, [
        { offsetDistance: side ? "85%" : "4%", opacity: 0 },
        { opacity: 1, offset: .16 },
        { offsetDistance: side ? "4%" : "85%", opacity: 0, offset: .85 },
        { offsetDistance: line.style.offsetDistance, opacity: 0, offset: .86 },
        { offsetDistance: line.style.offsetDistance, opacity: 1 },
      ], 1350, 100 + (lane + 1) * 180 + side * 1250, "ease-in-out");
    }
    animate(byId("tick"), [{ opacity: 0 }, { opacity: 1 }], 300, 2740);
  } else {
    document.querySelectorAll(".sheet").forEach((sheet, i) => {
      animate(sheet, [
        { transform: `translateY(${i * 60}px)` },
        { transform: "translateY(-12px)", offset: .68 },
        { transform: "translateY(0)" },
      ], 1400, (3 - i) * 100, "ease-in-out");
    });
    const length = byId("seal").getTotalLength() + 1;
    animate(byId("seal"), [{ strokeDasharray: `0 ${length}` }, { strokeDasharray: `${length} ${length}` }], 650, 1300);
  }
}

phone.addEventListener("change", fitPaper);
reduced.addEventListener("change", () => stopArtwork());
fitPaper();
