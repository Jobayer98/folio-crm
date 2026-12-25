import type { LucideIcon } from "lucide-react";
import { ChevronRight, CircleCheck, CloudOff, Info, SearchX, ShieldX, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { failureReference, failureText } from "../lib/api";
import { initials, number } from "../lib/format";

export type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "violet" | "plain";
const classes = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(" ");

/** Decoration beside a word: hidden from screen readers. */
export const Icon = ({ of: Glyph, className }: { of: LucideIcon; className?: string }) => <Glyph className={classes("icon", className)} aria-hidden="true" />;
export const Spinner = () => <span className="spinner" aria-hidden="true" />;

type Variant = "primary" | "danger" | "danger-soft" | "ghost" | "link";
interface Look {
  variant?: Variant;
  small?: boolean;
  icon?: LucideIcon;
}
const buttonClass = ({ variant, small, icon }: Look, children: ReactNode, className?: string) =>
  classes("btn", variant && `btn-${variant}`, small && "btn-sm", icon !== undefined && !children && "btn-icon", className);

/** While `pending` the button keeps its place and focus, says what it is doing and ignores further presses. */
export function Button({ variant, small, icon, pending, pendingLabel, children, className, onClick, type = "button", ...rest }: ComponentProps<"button"> & Look & { pending?: boolean; pendingLabel?: string }) {
  return (
    <button
      {...rest}
      type={type}
      className={buttonClass({ ...(variant && { variant }), ...(small && { small }), ...(icon && { icon }) }, children, className)}
      aria-disabled={pending || undefined}
      onClick={pending ? (event) => event.preventDefault() : onClick}
    >
      {pending ? <Spinner /> : icon ? <Icon of={icon} /> : null}
      {pending ? (pendingLabel ?? children) : children}
    </button>
  );
}
export function LinkButton({ variant, small, icon, children, className, ...rest }: ComponentProps<typeof Link> & Look) {
  return (
    <Link {...rest} className={buttonClass({ ...(variant && { variant }), ...(small && { small }), ...(icon && { icon }) }, children, className)}>
      {icon && <Icon of={icon} />}
      {children}
    </Link>
  );
}

export const Badge = ({ tone = "neutral", icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) => (
  <span className="badge" data-tone={tone}>
    {icon && <Icon of={icon} />}
    {children}
  </span>
);

/** The same name always gets the same colour. */
export function Avatar({ name, size }: { name: string; size?: "sm" | "lg" }) {
  const hue = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 6;
  return (
    <span className="avatar" data-hue={hue} data-size={size} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

const calloutIcons = { info: Info, neutral: Info, success: CircleCheck, warning: TriangleAlert, danger: TriangleAlert };
/** Dangers are announced at once, successes when the reader pauses. */
export const Callout = ({ tone = "info", icon, children, action }: { tone?: keyof typeof calloutIcons; icon?: LucideIcon; children: ReactNode; action?: ReactNode }) => (
  <div className="callout" data-tone={tone} role={tone === "danger" ? "alert" : tone === "success" ? "status" : undefined}>
    <Icon of={icon ?? calloutIcons[tone]} />
    <div className="grow">{children}</div>
    {action && <div className="row-wrap">{action}</div>}
  </div>
);
/** A failed action, with the reference to quote when the fault is Folio's. */
export function FailureCallout({ error }: { error: unknown }) {
  const reference = failureReference(error);
  return (
    <Callout tone="danger">
      {failureText(error)}
      {reference && (
        <>
          {" "}
          Reference <span className="mono">{reference}</span>.
        </>
      )}
    </Callout>
  );
}

export function Panel({ title, description, actions, footer, flush, children }: { title?: string; description?: string; actions?: ReactNode; footer?: ReactNode; flush?: boolean; children: ReactNode }) {
  return (
    <section className="panel" aria-label={title}>
      {title && (
        <header className="panel-head">
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="row-wrap">{actions}</div>}
        </header>
      )}
      <div className={classes("panel-body", flush && "flush")}>{children}</div>
      {footer && <footer className="panel-foot">{footer}</footer>}
    </section>
  );
}

export const KeyValues = ({ pairs }: { pairs: ReadonlyArray<readonly [string, ReactNode]> }) => (
  <dl className="kv">
    {pairs.map(([key, value]) => (
      <KeyValue key={key} name={key} value={value} />
    ))}
  </dl>
);
const KeyValue = ({ name, value }: { name: string; value: ReactNode }) => (
  <>
    <dt>{name}</dt>
    <dd>{value ?? "—"}</dd>
  </>
);

/** The figures above a list. One without a value yet keeps its place; null is one that nobody measured. */
export const Metrics = ({ label, items }: { label: string; items: ReadonlyArray<{ label: string; value: number | string | null | undefined; hint?: string | undefined; href?: string }> }) => (
  <section className="metrics" aria-label={label} aria-busy={items.some(({ value }) => value === undefined)}>
    {items.map(({ label: name, value, hint, href }) => {
      const body = (
        <>
          <span className="k">{name}</span>
          <span className="v">{value === undefined ? <Skeleton width={32} height={20} /> : typeof value === "number" ? number(value) : (value ?? "—")}</span>
          <span className="d">{hint}</span>
        </>
      );
      return href ? (
        <Link key={name} className="metric" href={href}>
          {body}
        </Link>
      ) : (
        <div key={name} className="metric">
          {body}
        </div>
      );
    })}
  </section>
);
/** What a row is and, below it, what tells it apart from others like it. */
export const Titled = ({ title, detail, mono }: { title: string; detail: string; mono?: boolean }) => (
  <span className="cell-main">
    <span className="t">
      <strong title={title} className={mono ? "mono" : undefined}>
        {title}
      </strong>
      <span title={detail} className="mono">
        {detail}
      </span>
    </span>
  </span>
);
/** What happened, newest first. */
export const Timeline = ({ items }: { items: ReadonlyArray<{ key: string; icon: LucideIcon; tone?: Tone; title: ReactNode; meta: ReactNode }> }) => (
  <ol className="timeline">
    {items.map(({ key, icon, tone, title, meta }) => (
      <li key={key}>
        <span className="mark" data-tone={tone}>
          <Icon of={icon} />
        </span>
        <div>
          <div className="what">{title}</div>
          <div className="meta">{meta}</div>
        </div>
      </li>
    ))}
  </ol>
);
/** Someone in a list: name and a second line beside their initials. */
export const Person = ({ name, detail, small }: { name: string; detail: string; small?: boolean }) => (
  <span className="cell-main">
    <Avatar name={name} {...(small && { size: "sm" as const })} />
    <span className="t">
      <strong title={name}>{name}</strong>
      <span title={detail}>{detail}</span>
    </span>
  </span>
);

/** Tabs that are links: each has its own address, and Back works. */
export const LinkTabs = ({ label, tabs, current }: { label: string; tabs: ReadonlyArray<{ href: string; label: string; count?: number | undefined }>; current: string }) => (
  <nav className="tabs" aria-label={label}>
    {tabs.map((tab) => (
      <Link key={tab.href} href={tab.href} aria-current={tab.href === current ? "page" : undefined}>
        {tab.label}
        {tab.count !== undefined && <span className="count">{number(tab.count)}</span>}
      </Link>
    ))}
  </nav>
);

export const PageHeader = ({ title, description, leading, badges, actions }: { title: string; description?: string; leading?: ReactNode; badges?: ReactNode; actions?: ReactNode }) => (
  <div className="page-head">
    <div className="titles">
      <div className="entity-head">
        {leading}
        <div className="grow">
          <h1>
            {title}
            {badges}
          </h1>
          {description && <p>{description}</p>}
        </div>
      </div>
    </div>
    {actions && <div className="page-actions">{actions}</div>}
  </div>
);

interface StateProps {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  alert?: boolean;
}
export const State = ({ icon, title, children, action, alert }: StateProps) => (
  <div className="state" role={alert ? "alert" : undefined}>
    <span className="state-icon">
      <Icon of={icon} />
    </span>
    <h2>{title}</h2>
    {children && <p>{children}</p>}
    {action && <div className="row-wrap">{action}</div>}
  </div>
);
/** A part of a page whose first answer did not come. */
export function ErrorState({ error, onRetry, retrying }: { error: unknown; onRetry: () => void; retrying?: boolean }) {
  const reference = failureReference(error);
  return (
    <State
      icon={CloudOff}
      title="This did not load"
      alert
      action={
        <Button variant="primary" onClick={onRetry} pending={retrying ?? false} pendingLabel="Trying again…">
          Try again
        </Button>
      }
    >
      {failureText(error)}
      {reference && (
        <>
          {" "}
          Reference <span className="mono">{reference}</span>.
        </>
      )}
    </State>
  );
}
/** A background refresh failed: what is on screen stays, and says that it is not the latest. */
export const RefreshFailure = ({ what, error, onRetry, retrying }: { what: string; error: unknown; onRetry: () => void; retrying: boolean }) => (
  <Callout
    tone="danger"
    action={
      <Button small onClick={onRetry} pending={retrying}>
        Try again
      </Button>
    }
  >
    {what} could not be brought up to date. {failureText(error)}
  </Callout>
);
export const DeniedState = ({ role, permission, home }: { role: string; permission: string; home: string }) => (
  <div className="panel">
    <State icon={ShieldX} title="Access denied" action={<LinkButton href={home}>Go to your first page</LinkButton>}>
      The role {role} does not include <span className="mono">{permission}</span>. A Super Admin can change that.
    </State>
  </div>
);
export const NotFoundState = ({ what, back, backLabel }: { what: string; back: string; backLabel: string }) => (
  <State icon={SearchX} title={`${what} not found`} action={<LinkButton href={back}>{backLabel}</LinkButton>}>
    The address may be mistyped, or it was removed.
  </State>
);

export const Skeleton = ({ width = "100%", height = 12 }: { width?: number | string; height?: number }) => <span className="skeleton" style={{ width, height }} />;
export const Loading = ({ children, label = "Loading" }: { children: ReactNode; label?: string }) => (
  <div aria-busy="true" className="stack">
    <span className="sr-only" role="status">
      {label}
    </span>
    {children}
  </div>
);

export const Crumb = ({ first, children }: { first: boolean; children: ReactNode }) => (
  <li>
    {!first && <Icon of={ChevronRight} />}
    {children}
  </li>
);
