import { Illustration } from "./illustration";
import styles from "./pages.module.css";

export type Scene = "features" | "solutions" | "pricing" | "about" | "contact" | "help" | "privacy" | "terms";

function Chart() {
  return (
    <>
      {[60, 106, 165].map((height, i) => (
        <g key={height} transform={`translate(${101 + i * 93},${249 - height})`}>
          <g className={styles.part}>
            <path d={`M0 0l42 20v${height}l-42 -20z`} fill="url(#blue)" />
            <path d={`M42 20L84 0v${height}l-42 20z`} fill="url(#navy)" />
            <path d="M0 0l42-20 42 20-42 20z" fill="url(#ice)" />
          </g>
        </g>
      ))}
      <path d="M79 168Q220 148 285 40m-32 10 32-10 4 33" fill="none" stroke="#2255e7" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" className={styles.line} pathLength="1" />
    </>
  );
}

function Junction() {
  return (
    <g transform="translate(235 158)">
      {[0, 120, 240].map((angle) => (
        <g key={angle} transform={`rotate(${angle})`}>
          <g className={styles.part}>
            <path d="M0 -12L-49 -95 0 -140 49 -95Z" fill="url(#blue)" />
            <path d="M0 -12V-140L49 -95Z" fill="url(#navy)" />
            <path d="M0 -12L-21 -95 0 -140Z" fill="url(#ice)" />
          </g>
        </g>
      ))}
    </g>
  );
}

function Coins() {
  return (
    <>
      {[211, 169, 127, 85].map((y) => (
        <g key={y} transform={`translate(240 ${y})`}>
          <g className={styles.part}>
            <path d="M-106 0v30a106 42 0 0 0 212 0V0Z" fill="url(#edge)" />
            <ellipse rx="106" ry="42" fill="url(#blue)" stroke="#b1dcff" strokeWidth="2" />
          </g>
        </g>
      ))}
      <path d="m186 94 16-18 78-14-16 18zm22 15 9-12 74-13-10 12z" fill="white" />
    </>
  );
}

function Plane() {
  return (
    <>
      <path d="M18 218C180 275 164 139 104 194S143 313 235 183" fill="none" stroke="#719efb" strokeDasharray="5 6" strokeWidth="3" />
      <g className={styles.part}>
        <path d="m84 154 314-123-124 233-65-79Z" fill="url(#blue)" />
        <path d="m209 185 189-154-159 189-39 32Z" fill="url(#navy)" />
        <path d="m84 154 314-123-189 154Z" fill="url(#ice)" />
        <path d="m239 220-39 32 9-67Z" fill="#2666ee" />
      </g>
    </>
  );
}

function Envelope() {
  return (
    <g transform="rotate(-8 240 160)">
      <path d="M105 121 221 37Q240 23 259 37L375 121V254H105Z" fill="url(#navy)" />
      <g className={styles.part}>
        <rect x="134" y="62" width="212" height="176" rx="10" fill="url(#paper)" stroke="#afceff" />
        <path d="M168 101H310M168 125H273M168 149H298" stroke="#8db6ff" strokeWidth="7" strokeLinecap="round" />
      </g>
      <path d="M105 121 375 260H118Q105 260 105 247Z" fill="url(#blue)" />
      <path d="M375 121 105 253Q109 260 118 260H362Q375 260 375 247Z" fill="url(#edge)" />
    </g>
  );
}

function Book() {
  return (
    <g transform="translate(240 55)">
      {[-1, 1].map((side) => (
        <g key={side} transform={`scale(${side} 1)`}>
          <path d="M0 42Q54 13 157 42V224Q66 196 0 226Z" fill="url(#navy)" />
          <g className={styles.part}>
            <path d="M0 34Q55 -10 140 19V205Q61 177 0 221Z" fill="url(#blue)" />
            <path d="M0 34Q55 -18 126 -3V188Q54 170 0 221Z" fill="url(#paper)" stroke="#a9cbff" />
            {[64, 90, 116, 142].map((y) => (
              <path key={y} d={`M26 ${y}q26-21 72-19`} stroke="#80acff" strokeWidth="6" strokeLinecap="round" fill="none" />
            ))}
          </g>
        </g>
      ))}
      <path d="M285 65v92l19-16 19 9V58Z" transform="translate(-240 -55)" fill="url(#blue)" />
    </g>
  );
}

function DocumentArt({ shield }: { shield: boolean }) {
  return (
    <g className={styles.part}>
      {shield ? (
        <>
          <path d="M240 22Q292 56 346 59V135Q345 229 240 284Q135 229 134 135V59Q188 56 240 22Z" fill="url(#blue)" />
          <path d="M240 22Q292 56 346 59V135Q345 229 240 284Z" fill="url(#navy)" />
          <path d="m194 146 30 31 60-68" stroke="white" fill="none" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <g transform="rotate(9 240 155)">
          <rect x="132" y="47" width="181" height="236" rx="15" fill="url(#edge)" />
          <path d="M162 258V35Q162 24 173 24H290L343 77V246Q343 258 331 258Z" fill="url(#paper)" stroke="#a9cbff" />
          <path d="M290 24v53h53Z" fill="url(#blue)" />
          <path d="M194 106H305M194 135H305M194 164H268M194 218q20-47 25-19t22 2t25 15" stroke="#3473ef" strokeWidth="6" strokeLinecap="round" fill="none" />
        </g>
      )}
    </g>
  );
}

export function PageScene({ scene }: { scene: Scene }) {
  return (
    <Illustration className={styles.art}>
      <svg viewBox="0 0 480 332" aria-hidden="true">
        <defs>
          {[
            ["blue", "#96caff", "#1753f4"],
            ["navy", "#2467fc", "#071977"],
            ["ice", "#edf8ff", "#6da6ff"],
            ["paper", "#ffffff", "#cadfff"],
          ].map(([id, start, end]) => (
            <linearGradient key={id} id={id} x2=".45" y2="1">
              <stop stopColor={start} /><stop offset="1" stopColor={end} />
            </linearGradient>
          ))}
          <linearGradient id="edge">
            <stop stopColor="#143cba" /><stop offset=".34" stopColor="#6fb6ff" />
            <stop offset=".72" stopColor="#286aff" /><stop offset="1" stopColor="#0936ae" />
          </linearGradient>
          <radialGradient id="shade">
            <stop stopColor="#164ecb" stopOpacity=".25" /><stop offset="1" stopColor="#659bff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="240" cy="295" rx="175" ry="30" fill="url(#shade)" />
        {scene === "features" && <Chart />}
        {scene === "solutions" && <Junction />}
        {scene === "pricing" && <Coins />}
        {scene === "about" && <Plane />}
        {scene === "contact" && <Envelope />}
        {scene === "help" && <Book />}
        {(scene === "terms" || scene === "privacy") && <DocumentArt shield={scene === "privacy"} />}
      </svg>
    </Illustration>
  );
}
