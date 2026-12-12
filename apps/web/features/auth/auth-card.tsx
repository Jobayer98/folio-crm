import { Check } from "lucide-react";
import { Noto_Sans } from "next/font/google";
import Image from "next/image";
import type { ReactNode } from "react";
import signInArt from "./artwork/sign-in.webp";
import signUpArt from "./artwork/sign-up.webp";
import { Logo } from "./auth-layout";
import "./split-screen.css";
import "./auth-card.css";

// The face of the approved design; used by these two screens only. Self-hosted at build time like the app's own.
const noto = Noto_Sans({ subsets: ["latin", "latin-ext"], display: "swap" });

/** Says only what ships: nothing here may promise a feature the product does not have. */
const panels = {
  login: {
    pill: "CRM for growing businesses",
    title: ["Turn conversations", "into customers"],
    body: "Manage leads, track deals, and keep your team aligned in one place.",
    art: signInArt,
    points: ["Track leads and deals", "Set follow-up reminders", "Get a clear sales pipeline"],
  },
  register: {
    pill: "Get started in minutes",
    title: ["Set up your CRM", "and start growing"],
    body: "Create your account, set up your workspace, and bring your team in.",
    art: signUpArt,
    points: ["Quick and simple setup", "Collaborate with your team", "Start managing deals right away"],
  },
};

/**
 * The two-part card of sign in and registration: an illustrated panel and the form. The panel is hidden below 900 px,
 * where the logo tops the form instead. The form comes first in the document, so screen readers and keyboard users
 * reach it before the panel, which is placed first visually.
 */
export function AuthCard({
  mode,
  eyebrow,
  title,
  description,
  children,
}: {
  mode: keyof typeof panels;
  eyebrow: string;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  const panel = panels[mode];
  return (
    <div className={`auth-screen auth-card-screen ${noto.className}`}>
      <div className={`auth-card auth-card--${mode}`}>
        <main className="auth-card-form">
          <div className="auth-content">
            <Logo className="auth-logo auth-logo--compact" />
            <p className="auth-eyebrow">{eyebrow}</p>
            <header className="auth-header">
              <h1>{title}</h1>
              <p className="auth-intro">{description}</p>
            </header>
            {children}
          </div>
        </main>
        <aside className="auth-card-panel" aria-label="About Folio CRM">
          <p className="auth-pill">{panel.pill}</p>
          <p className="auth-card-title">
            {panel.title[0]} <br />
            {panel.title[1]}
          </p>
          <p className="auth-card-body">{panel.body}</p>
          {/* Decorative: the text around it says what Folio does. Lazy, so phones never fetch it. */}
          <Image className="auth-card-art" src={panel.art} alt="" loading="lazy" unoptimized />
          <ul className="auth-card-points">
            {panel.points.map((point) => (
              <li key={point}>
                <span aria-hidden="true">
                  <Check />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
