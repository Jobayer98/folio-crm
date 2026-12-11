import Image from "next/image";
import type { ReactNode } from "react";
import showcase from "./showcase-deals.png";
import "./split-screen.css";

/**
 * Product messaging for the brand panel, one per screen. It describes only shipped features and facts the backend
 * enforces (reset links last 30 minutes and work once); no claims, customers or figures.
 */
const brandMessages = {
  entry: {
    title: "Your customers and deals in one shared workspace.",
    body: "Folio CRM keeps leads, contacts, companies and deals together, so your whole team works from the same picture.",
    highlights: true,
  },
  login: {
    title: "Pick up your pipeline where you left it.",
    body: "Your leads, contacts and deals are waiting in your workspace.",
    highlights: true,
  },
  register: {
    title: "Bring your leads and deals into one place.",
    body: "Create an account, then set up a workspace for your team.",
    highlights: true,
  },
  verify: {
    title: "One step before your workspace.",
    body: "Confirm your email to finish creating your account. You can sign in as soon as it is verified.",
    highlights: false,
  },
  recovery: {
    title: "Back into your account in a few minutes.",
    body: "Reset links expire after 30 minutes and work only once. Setting a new password signs you out everywhere.",
    highlights: false,
  },
  workspaces: {
    title: "Pick up where your team left off.",
    body: "Each workspace keeps its own customers, deals and members.",
    highlights: false,
  },
  onboarding: {
    title: "Set up a workspace for your team.",
    body: "Choose its name and regional defaults. You can invite members once it is ready.",
    highlights: false,
  },
  invitation: {
    title: "Join your team in Folio CRM.",
    body: "Accept the invitation to work in the same workspace as your colleagues.",
    highlights: false,
  },
} satisfies Record<string, { title: string; body: string; highlights: boolean }>;

type Mode = keyof typeof brandMessages;

const highlights = [
  "Leads and contacts, with duplicate hints as you type",
  "Pipelines and a deal board with drag and drop",
  "Workspaces with roles, teams and invitations",
];

function Logo({ className }: { className: string }) {
  return (
    <p className={className}>
      <span className="auth-mark-tile" aria-hidden="true">
        <span className="auth-mark" />
      </span>
      <span>Folio CRM</span>
    </p>
  );
}

/** The deep blue panel beside the form from 768 px: logo and messaging. Hidden below 768 px, where the logo tops the form. */
function AuthBrandPanel({ mode }: { mode: Mode }) {
  const message = brandMessages[mode];
  return (
    <aside className="auth-brand" aria-label="About Folio CRM">
      <Logo className="auth-logo" />
      <div className="auth-message">
        <p className="auth-message-title">{message.title}</p>
        <p className="auth-message-body">{message.body}</p>
        {message.highlights && (
          <ul className="auth-highlights">
            {highlights.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        )}
      </div>
      {message.highlights && (
        // Decorative (the text says what Folio does). Lazy, so it is never fetched below 1024 px, where it is hidden;
        // next/image serves it resized and in a modern format.
        <Image className="auth-showcase" src={showcase} alt="" sizes="(min-width: 64rem) 60vw, 1px" loading="lazy" />
      )}
    </aside>
  );
}

/** The form column: compact logo on small screens, the page heading and intro, then the page's content. */
function AuthFormContainer({
  title,
  description,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="auth-panel">
      <div className="auth-content">
        <Logo className="auth-logo auth-logo--compact" />
        {title !== undefined && (
          <header className="auth-header">
            <h1>{title}</h1>
            {description && <p className="auth-intro">{description}</p>}
          </header>
        )}
        {children}
      </div>
    </main>
  );
}

/**
 * The shared layout of every screen before a workspace: sign in, registration, verification, recovery, workspace
 * choice, onboarding and invitations. Pass `title` (and `description`) to have the layout render the page heading;
 * pages that render their own heading (status views, tenancy screens) omit it. The form comes first in the document,
 * so screen readers and keyboard users reach it before the brand panel, which is placed first visually.
 */
export function AuthLayout({
  mode,
  title,
  description,
  children,
}: {
  mode: Mode;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`auth-screen auth-screen--${mode}`}>
      <AuthFormContainer title={title} description={description}>
        {children}
      </AuthFormContainer>
      <AuthBrandPanel mode={mode} />
    </div>
  );
}

/** Secondary navigation under a form or status view: a short question and one link ("New to Folio CRM? Create account"). */
export function AuthFooter({ children }: { children: ReactNode }) {
  return <p className="auth-footer">{children}</p>;
}
