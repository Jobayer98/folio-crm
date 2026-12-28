import { Illustration } from "./illustration";
import styles from "./home.module.css";

const route = "M241 146 C352 147 462 313 579 283 C678 258 597 170 562 231 C533 286 646 296 724 202";
const lines = Array.from({ length: 18 }, (_, i) => i);
const strands = Array.from({ length: 25 }, (_, i) => i - 12);

export function PaperFlight() {
  return (
    <Illustration className={styles.flight} replay>
      <svg aria-hidden="true" viewBox="0 0 1440 380" preserveAspectRatio="none">
        <defs>
          <linearGradient id="sky" x2="0" y2="1">
            <stop stopColor="#e2edff" stopOpacity="0" />
            <stop offset="1" stopColor="#dae9ff" />
          </linearGradient>
          <linearGradient id="mist" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
            <stop stopColor="#9bb9ec" stopOpacity="0" />
            <stop offset="1" stopColor="#9bb9ec" />
          </linearGradient>
          <linearGradient id="fold" x1="0" x2="0.85" y1="0" y2="1">
            <stop stopColor="#eaf5ff" />
            <stop offset="0.36" stopColor="#89b9ff" />
            <stop offset="0.7" stopColor="#3171f5" />
            <stop offset="1" stopColor="#1037bd" />
          </linearGradient>
          <linearGradient id="back" x2="0.94" y2="0.45">
            <stop stopColor="#8ebfff" />
            <stop offset="0.5" stopColor="#2765ed" />
            <stop offset="1" stopColor="#072383" />
          </linearGradient>
          <linearGradient id="face" x1="0" y1="1" x2="0.96" y2="0.15">
            <stop stopColor="#081e79" />
            <stop offset="0.44" stopColor="#194dde" />
            <stop offset="0.8" stopColor="#548fff" />
            <stop offset="1" stopColor="#cfeaff" />
          </linearGradient>
          <linearGradient id="crest" x1="0.95" x2="0.15" y1="0.1" y2="0.9">
            <stop stopColor="#f4fbff" />
            <stop offset="0.38" stopColor="#a1caff" />
            <stop offset="0.8" stopColor="#518dfe" />
            <stop offset="1" stopColor="#2156df" />
          </linearGradient>
          <linearGradient id="fin" x1="0.12" x2="0.89" y1="0.95" y2="0">
            <stop stopColor="#1b59e8" />
            <stop offset="0.5" stopColor="#79aaff" />
            <stop offset="1" stopColor="#e4f5ff" />
          </linearGradient>
          <linearGradient id="wing" x1="0.1" x2="0.9" y1="0.8" y2="0">
            <stop stopColor="#0f43d7" />
            <stop offset="0.54" stopColor="#2971ff" />
            <stop offset="1" stopColor="#95c4ff" />
          </linearGradient>
          <linearGradient id="wing-light" x1="0" y1="0" x2="1" y2="0.3">
            <stop stopColor="#b5d5ff" />
            <stop offset="0.52" stopColor="#76aeff" />
            <stop offset="1" stopColor="#3171f5" />
          </linearGradient>
        </defs>
        <rect width="1440" height="380" fill="url(#sky)" />
        <g className={styles.folds}>
          <g id="distance" fill="none" stroke="url(#mist)" strokeWidth="1">
            {lines.map((i) => (
              <path
                key={i}
                d={`M-20 ${-65 + i * 4} C290 ${-12 + i * 4} 372 ${330 + i * 4} 790 350`}
                opacity={0.48 - i * 0.018}
              />
            ))}
          </g>
          <use href="#distance" transform="translate(1440 0) scale(-1 1)" />
          <g className={styles.far} stroke="#fff" strokeOpacity="0.6">
            <path fill="url(#fold)" d="M-90 4 Q125 42 350 216 T840 426 H-90Z" />
            <path fill="url(#fin)" d="M1530 7 Q1320 5 1070 192 T552 420 H1530Z" />
            <path fill="url(#back)" d="M1530 7 Q1240 42 1190 245 L1054 410 H1530Z" />
            <path fill="url(#face)" d="M-90 4 Q136 58 220 243 L380 400 H-90Z" />
          </g>
          <g className={styles.middle}>
            <path fill="url(#crest)" d="M-120 112 C278 37 378 368 1030 407 H-120Z" />
            <path fill="url(#face)" d="M-120 112 C195 65 308 382 572 413 H-120Z" />
            <path fill="url(#fold)" d="M1560 125 C1162 55 1058 357 512 407 H1560Z" />
            <path fill="url(#back)" d="M1560 125 C1254 70 1125 388 829 410 H1560Z" />
            <g fill="none" stroke="#fbfdff">
              {lines.map((i) => (
                <path
                  key={i}
                  d={`M-120 ${112 + i * 3} C278 ${37 + i * 3} 378 ${368 + i} 1030 407`}
                  opacity={i ? 0.36 - i * 0.02 : 0.95}
                />
              ))}
            </g>
          </g>
          <g className={styles.near}>
            <path d="M-80 219 C260 107 371 487 906 395 H-80Z" fill="url(#fold)" />
            <path d="M1540 216 C1204 119 992 476 537 399 H1540Z" fill="url(#crest)" />
            <g id="pleats" fill="none" stroke="#f5fbff">
              {lines.map((i) => (
                <path
                  key={i}
                  d={`M-80 ${219 + i * 4} C260 ${107 + i * 4} 371 ${487 + (i * 4) / 3} 906 395`}
                  opacity={i ? 0.28 - i * 0.014 : 0.9}
                />
              ))}
            </g>
            <use href="#pleats" transform="translate(1440 0) scale(-1 1)" />
          </g>
        </g>
        <defs>
          <path id="route" d={route} />
          <mask id="reveal">
            <path className={styles.trail} d={route} pathLength="1" stroke="white" fill="none" strokeWidth="7" />
          </mask>
        </defs>
        <use
          href="#route"
          mask="url(#reveal)"
          fill="none"
          stroke="#306bed"
          strokeWidth="2.4"
          strokeDasharray="5 9"
          strokeLinecap="round"
        />
        <g className={styles.jet} style={{ offsetPath: `path("${route}")` }}>
          <g id="plane">
            <path d="M635 152 L862 66 719 179Z" fill="url(#wing-light)" />
            <path d="M719 179 L862 66 735 226Z" fill="#0a309e" />
            <path d="M735 226 L755 181 862 66Z" fill="#1138a0" />
            <path d="M738 186 L862 66 804 223Z" fill="url(#wing)" />
            <path d="M719 179 L862 66 738 186 735 226Z" fill="url(#fin)" />
            <path d="M635 152 L719 179 862 66 738 186 804 223" fill="none" stroke="#e6f4ff" strokeWidth="1.2" />
          </g>
        </g>
        <g className={styles.markers}>
          <defs>
            <linearGradient id="disc" x1="0.1" y1="0.1" x2="0.7" y2="1">
              <stop stopColor="white" />
              <stop offset="1" stopColor="#dceaff" />
            </linearGradient>
            <linearGradient id="lip">
              <stop stopColor="#8dbaff" />
              <stop offset="0.57" stopColor="#c3dbff" />
              <stop offset="1" stopColor="#4883ee" />
            </linearGradient>
            <g id="station">
              <ellipse cy="13" rx="40" ry="35" fill="#3765b4" opacity="0.13" />
              <circle cy="8" r="36" fill="#1f4fd1" />
              <circle cy="5" r="36" fill="url(#lip)" stroke="#94c2ff" />
              <circle r="36" fill="url(#disc)" stroke="white" strokeWidth="2" />
              <circle r="30" fill="none" stroke="#c5d9fa" />
            </g>
          </defs>
          <path
            className={styles.destination}
            d="M882 59 C991 6 1082 60 1199 132"
            fill="none"
            stroke="#6895e7"
            strokeWidth="2"
            strokeDasharray="4 9"
            strokeLinecap="round"
          />
          <g transform="translate(241 146)">
            <use href="#station" />
            <g fill="none" stroke="#1f4fd1" strokeLinecap="round" strokeWidth="3">
              <circle cy="-7" r="6" />
              <path d="M-12 13v-3c0-10 24-10 24 0v3" />
            </g>
          </g>
          <g transform="translate(1199 132)">
            <use href="#station" />
            <path
              className={styles.arrival}
              d="m-12 0 8 9 17-19"
              fill="none"
              stroke="#1f4fd1"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      </svg>
    </Illustration>
  );
}

export function Folders() {
  return (
    <Illustration className={styles.folders}>
      <svg aria-hidden="true" viewBox="0 0 640 590">
        <defs>
          <linearGradient id="blue-tab" x1="0.3" y1="0.1" x2="0.75" y2="0.8">
            <stop stopColor="#bbdaff" />
            <stop offset="0.32" stopColor="#5398ff" />
            <stop offset="0.72" stopColor="#2058ed" />
            <stop offset="1" stopColor="#1033ae" />
          </linearGradient>
          <linearGradient id="porcelain" x1="0.4" y1="0.05" x2="0.8" y2="0.9">
            <stop stopColor="#ffffff" />
            <stop offset="0.45" stopColor="#ecf5ff" />
            <stop offset="1" stopColor="#86b3fb" />
          </linearGradient>
          <linearGradient id="rim">
            <stop stopColor="#6baafb" />
            <stop offset="0.43" stopColor="#1545cf" />
            <stop offset="0.477" stopColor="#75a8ff" />
            <stop offset="0.49" stopColor="#1a43b3" />
            <stop offset="0.9" stopColor="#051e82" />
            <stop offset="1" stopColor="#245ada" />
          </linearGradient>
          <linearGradient id="silk">
            <stop stopColor="#ccdef7" />
            <stop offset="0.42" stopColor="#99b6ee" />
            <stop offset="0.47" stopColor="#fff" />
            <stop offset="0.54" stopColor="#7b9ace" />
            <stop offset="1" stopColor="#455f9c" />
          </linearGradient>
          <radialGradient id="floor">
            <stop stopColor="#224383" stopOpacity="0.55" />
            <stop offset="1" stopColor="#4971b5" stopOpacity="0" />
          </radialGradient>
          <path
            id="folder"
            d="M58 264Q36 253 58 242L164 189Q174 184 189 186L236 192 323 148Q340 140 357 148L575 257Q597 268 575 279L324 404Q308 412 292 404Z"
          />
          <g id="file">
            <use href="#folder" y="11" fill="url(#silk)" />
            <path fill="url(#silk)" d="M47 253L586 268v11L47 264Z" />
            <use href="#folder" fill="url(#porcelain)" stroke="white" strokeWidth="2" />
          </g>
        </defs>
        <ellipse fill="url(#floor)" cx="333" cy="437" rx="304" ry="123" />
        <g className={styles.layers}>
          <g transform="translate(0 112)">
            <g>
              <use href="#folder" y="14" fill="url(#rim)" />
              <path fill="url(#rim)" d="M47 253L586 268v14L47 267Z" />
              <use href="#folder" fill="url(#blue-tab)" stroke="#8ec1ff" strokeWidth="2" />
            </g>
          </g>
          <g transform="translate(0 43)">
            <g>
              <use href="#file" />
            </g>
          </g>
          <g transform="translate(0 -28)">
            <g>
              <use href="#file" />
            </g>
          </g>
          <g transform="translate(0 -117)">
            <g>
              <use href="#folder" y="15" fill="url(#rim)" />
              <path fill="url(#rim)" d="M47 253L586 268v15L47 268Z" />
              <use href="#folder" fill="url(#blue-tab)" stroke="#c6e5ff" strokeWidth="2" />
              <g transform="matrix(1 .5 -1 .5 318 279)" fill="none" stroke="#eaf7ff">
                <circle r="57" strokeWidth="5" />
                <g data-symbol="" className={styles.seal} transform="rotate(-36)" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M0 -3a13 13 0 1 1 0-26 13 13 0 1 1 0 26 M-24 25v-5c0-20 48-20 48 0v5" />
                  <path d="M-27-13h54v37h-54z M-12-13v-10h24v10M-27 0Q0 12 27 0M0 5v5" />
                  <path d="M-23-18h46v42h-46zM-23-4h46M-11-25v14M11-25v14M-9 9l6 6 12-12" />
                  <path d="m-23 1 16 16 31-36" strokeWidth="10" />
                </g>
              </g>
            </g>
          </g>
        </g>
      </svg>
    </Illustration>
  );
}

export function Network() {
  return (
    <Illustration className={styles.network}>
      <svg aria-hidden="true" viewBox="0 0 640 560">
        <defs>
          <linearGradient id="wire" gradientUnits="userSpaceOnUse" x1="50" x2="570">
            <stop stopColor="#527ec5" stopOpacity="0.2" />
            <stop offset="0.46" stopColor="#58a7ff" />
            <stop offset="0.56" stopColor="#d0ebff" />
            <stop offset="1" stopColor="#498dff" stopOpacity="0.3" />
          </linearGradient>
          <radialGradient id="hub">
            <stop stopColor="#357df7" stopOpacity="0.38" />
            <stop offset="1" stopColor="#164bb9" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="medal" x2="0.25" y2="1">
            <stop stopColor="#203f72" />
            <stop offset="1" stopColor="#0a1d39" />
          </linearGradient>
          <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="1" fill="#8aaee7" opacity="0.28" />
          </pattern>
          <g id="node">
            <circle r="35" fill="#04132a" stroke="#335281" />
            <circle r="30" fill="url(#medal)" stroke="#527cb1" />
          </g>
        </defs>
        <rect width="640" height="560" fill="url(#grid)" />
        <circle cx="326" cy="280" r="243" fill="url(#hub)" />
        <g id="rays" fill="none" stroke="url(#wire)">
          {strands.map((i) => (
            <path
              key={i}
              opacity={i ? 0.45 - Math.abs(i) / 34 : 1}
              strokeWidth={i ? 0.85 : 1.5}
              d={`M86 93 C117 ${93 + i * 4} 252 ${280 + i * 4} 320 280 M50 280 C117 ${280 + i * 6} 252 ${280 + i * 6} 320 280 M86 467 C117 ${467 + i * 4} 252 ${280 + i * 4} 320 280`}
            />
          ))}
        </g>
        <use href="#rays" transform="translate(640 0) scale(-1 1)" />
        <g
          className={styles.signals}
          fill="none"
          stroke="#e5f3ff"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray="0.01 101"
        >
          <path pathLength="100" d="M86 93 C117 93 252 280 320 280" />
          <path pathLength="100" d="M50 280 H320" />
          <path pathLength="100" d="M86 467 C117 467 252 280 320 280" />
          <path pathLength="100" d="M320 280 C388 280 523 93 554 93" />
          <path pathLength="100" d="M320 280 H590" />
          <path pathLength="100" d="M320 280 C388 280 523 467 554 467" />
        </g>
        <g fill="none" stroke="#daecff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <g transform="translate(86 93)">
            <use href="#node" />
            <rect x="-13" y="-10" width="26" height="20" rx="3" />
            <path d="m-12 -8 12 9 12-9" />
          </g>
          <g transform="translate(50 280)">
            <use href="#node" />
            <circle cy="-6" r="6" />
            <path d="M-11 12v-2a11 8 0 0 1 22 0v2" />
          </g>
          <g transform="translate(86 467)">
            <use href="#node" />
            <path d="M-10-10h20a3 3 0 0 1 3 3V6a3 3 0 0 1-3 3H0l-9 5V9h-1a3 3 0 0 1-3-3V-7a3 3 0 0 1 3-3ZM-6-3H6M-6 2h7" />
          </g>
          <g transform="translate(554 93)">
            <use href="#node" />
            <rect x="-12" y="-10" width="24" height="22" rx="3" />
            <path d="M-12-3h24M-6-13v6M6-13v6M-5 4l3 3 6-6" />
          </g>
          <g transform="translate(590 280)">
            <use href="#node" />
            <path d="M-12 11V-7h24v18ZM-6-7v-5H6v5M-12 0Q0 6 12 0M0 2v3" />
          </g>
          <g transform="translate(554 467)">
            <use href="#node" />
            <circle r="13" />
            <path className={styles.tick} d="m-6 0 4 4 8-9" />
          </g>
        </g>
        <g transform="translate(320 280)">
          <circle r="91" fill="none" stroke="#649fea" strokeOpacity="0.4" strokeDasharray="1 5" strokeWidth="3" />
          <circle r="77" fill="url(#medal)" stroke="#83bfff" />
          <circle r="68" fill="#0a1d39" stroke="#355985" />
          <g transform="translate(-44 -44)">
            <g transform="skewY(-22)">
              <rect y="16" width="64" height="44" rx="6" fill="#1178ff" />
              <rect x="24" y="60" width="64" height="44" rx="6" fill="#e7f1ff" />
            </g>
          </g>
        </g>
      </svg>
    </Illustration>
  );
}
