"use client";
import type { LucideIcon } from "lucide-react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { Dialog as RadixDialog, DropdownMenu, Popover as RadixPopover, Tooltip as RadixTooltip } from "radix-ui";
import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from "react";
import { ApiFailure } from "../lib/api";
import { SelectField, TextArea, TextField } from "./fields";
import { Button, Callout, FailureCallout, Icon } from "./ui";

export const Tip = ({ text, side = "bottom", children }: { text: string; side?: "bottom" | "right"; children: ReactNode }) => (
  <RadixTooltip.Root>
    <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
    <RadixTooltip.Portal>
      <RadixTooltip.Content className="tooltip" side={side} sideOffset={6} collisionPadding={4}>
        {text}
      </RadixTooltip.Content>
    </RadixTooltip.Portal>
  </RadixTooltip.Root>
);

export type MenuEntry = "separator" | { label: string; icon?: LucideIcon; href?: string; onSelect?: () => void; danger?: boolean; disabled?: boolean };
export function Menu({ trigger, label, header, items }: { trigger: ReactNode; label: string; header?: ReactNode; items: readonly MenuEntry[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="end" sideOffset={4} collisionPadding={8} aria-label={label}>
          {header && <div className="menu-head">{header}</div>}
          {items.map((item, index) => {
            // biome-ignore lint/suspicious/noArrayIndexKey: separators have no name, and the list does not reorder.
            if (item === "separator") return <DropdownMenu.Separator key={index} className="menu-sep" />;
            const inner = (
              <>
                {item.icon && <Icon of={item.icon} />}
                {item.label}
              </>
            );
            return (
              <DropdownMenu.Item key={item.label} className="menu-item" asChild={item.href !== undefined} disabled={item.disabled ?? false} data-danger={item.danger || undefined} onSelect={() => item.onSelect?.()}>
                {item.href === undefined ? inner : <Link href={item.href}>{inner}</Link>}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A floating choice of several values, such as a filter. */
export function CheckMenu({ trigger, title, options, chosen, onChange }: { trigger: ReactNode; title: string; options: ReadonlyArray<{ value: string; label: string; fixed?: boolean }>; chosen: readonly string[]; onChange: (chosen: string[]) => void }) {
  return (
    <RadixPopover.Root>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content className="menu" align="start" sideOffset={4} collisionPadding={8} aria-label={title}>
          <div className="menu-label">{title}</div>
          {options.length === 0 && <div className="menu-item muted">Nothing to choose yet</div>}
          {options.map(({ value, label, fixed }) => (
            <label key={value} className="menu-item">
              <input
                type="checkbox"
                checked={chosen.includes(value)}
                disabled={fixed}
                onChange={(event) => onChange(event.target.checked ? [...chosen, value] : chosen.filter((other) => other !== value))}
              />
              {label}
            </label>
          ))}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}

/**
 * Gives the focus back to what opened a dialog. The dialogs here have no trigger of their own, and without one Radix
 * leaves the focus on nothing. For a choice in a menu, which is gone by then, that is the button of the menu.
 * `instead` names another place when the dialog closes.
 */
function useFocusReturn(instead?: () => HTMLElement | null) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      const menu = active?.closest('[role="menu"]');
      opener.current = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : active instanceof HTMLElement ? active : null;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      // What opened it may be gone with the change it made, or disabled by it.
      const back = instead?.() ?? opener.current;
      (back?.isConnected && !back.matches(":disabled") ? back : document.getElementById("page"))?.focus();
    },
  };
}

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: "lg" | "xl";
  /** Where the focus goes when it closes, if not to what opened it. */
  focusAfter?: () => HTMLElement | null;
  children: ReactNode;
}
export const Dialog = ({ open, onOpenChange, title, description, size, focusAfter, children }: DialogProps) => {
  const focus = useFocusReturn(focusAfter);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="overlay">
          <RadixDialog.Content {...focus} className="modal" data-size={size} {...(description ? {} : { "aria-describedby": undefined })}>
            <header className="modal-head">
              <div className="grow">
                <RadixDialog.Title>{title}</RadixDialog.Title>
                {description && <RadixDialog.Description>{description}</RadixDialog.Description>}
              </div>
              <CloseButton />
            </header>
            {children}
          </RadixDialog.Content>
        </RadixDialog.Overlay>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
};
export const Drawer = ({ open, onOpenChange, title, description, children }: DialogProps) => {
  const focus = useFocusReturn();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="overlay is-drawer">
          <RadixDialog.Content {...focus} className="drawer" {...(description ? {} : { "aria-describedby": undefined })}>
            <header className="drawer-head">
              <div className="grow">
                <RadixDialog.Title>{title}</RadixDialog.Title>
                {description && <RadixDialog.Description className="small muted">{description}</RadixDialog.Description>}
              </div>
              <CloseButton />
            </header>
            <div className="drawer-body">{children}</div>
          </RadixDialog.Content>
        </RadixDialog.Overlay>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
};
const CloseButton = () => (
  <RadixDialog.Close className="btn btn-ghost btn-icon btn-sm" aria-label="Close">
    <Icon of={X} />
  </RadixDialog.Close>
);

export interface Confirmed {
  category?: string;
  reason?: string;
  typed?: string;
}
export interface ConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What will happen, one fact per line. */
  impact: readonly string[];
  confirmLabel: string;
  danger?: boolean;
  categories?: ReadonlyArray<{ value: string; label: string }>;
  /** Asks for a reason of 10 to 500 characters for the operator log. */
  reason?: boolean;
  /** What the reason has to say, where it is more than why. */
  reasonLabel?: string;
  /** Asks for this text to be typed. */
  type?: string;
  /** What else to look at or choose before deciding. */
  children?: ReactNode;
  /** A field of `children` that is still to be filled, and what to say about it. */
  missing?: { name: string; message: string };
  /** What will happen is still being worked out, so nobody can agree to it yet. */
  waiting?: boolean;
  focusAfter?: () => HTMLElement | null;
  /** The dialog closes when it succeeds, and keeps what was typed when it fails. */
  onConfirm: (values: Confirmed) => Promise<unknown>;
}

/** The one dialog of every risky action (BR-OPS-008). */
export function ConfirmDialog(props: ConfirmProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange} title={props.title} {...(props.focusAfter && { focusAfter: props.focusAfter })}>
      <ConfirmForm {...props} />
    </Dialog>
  );
}
function ConfirmForm({ onOpenChange, impact, confirmLabel, danger, categories, reason, reasonLabel, type, children, missing, waiting, onConfirm }: ConfirmProps) {
  const [errors, setErrors] = useState<Readonly<Record<string, string | undefined>>>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || waiting) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const values: Confirmed = { ...(categories && { category: text("category") }), ...(reason && { reason: text("reason") }), ...(type && { typed: text("typed") }) };
    const problems = {
      ...(missing && { [missing.name]: missing.message }),
      ...(categories && !values.category && { category: "Choose a reason." }),
      ...(reason && (values.reason?.length ?? 0) < 10 && { reason: "Write at least 10 characters." }),
      ...(type && values.typed !== type && { typed: `Type ${type} exactly.` }),
    };
    setErrors(problems);
    setFailed(undefined);
    const first = Object.keys(problems)[0];
    if (first) return form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    setPending(true);
    try {
      await onConfirm(values);
      onOpenChange(false);
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "INVALID_INPUT") setErrors(error.details);
      setFailed(error);
    } finally {
      setPending(false);
    }
  }
  return (
    <form method="post" noValidate ref={form} onSubmit={submit}>
      <div className="modal-body">
        {failed !== undefined && <FailureCallout error={failed} />}
        <Callout tone="warning">
          <strong>What happens</strong>
          <ul>
            {impact.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Callout>
        {children}
        {missing && errors[missing.name] && (
          <p className="error-text" role="alert">
            <Icon of={CircleAlert} />
            {missing.message}
          </p>
        )}
        {categories && (
          <SelectField label="Reason" name="category" required defaultValue="" error={errors.category}>
            <option value="">Choose a reason</option>
            {categories.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
        )}
        {reason && <TextArea label={reasonLabel ?? (categories ? "Details" : "Reason")} name="reason" required maxLength={500} hint="At least 10 characters. Saved to the audit log." error={errors.reason} />}
        {type && <TextField label={`Type ${type} to confirm`} name="typed" required autoComplete="off" error={errors.typed} />}
      </div>
      <footer className="modal-foot">
        <Button onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button type="submit" variant={danger ? "danger" : "primary"} pending={pending} disabled={waiting} pendingLabel="Working…">
          {confirmLabel}
        </Button>
      </footer>
    </form>
  );
}

interface Notice {
  id: number;
  title: string;
  detail?: string;
  tone: "success" | "danger" | "info";
}
const ToastContext = createContext<(title: string, options?: { detail?: string; tone?: Notice["tone"] }) => void>(() => {});
export const useToast = () => useContext(ToastContext);
const toastIcons = { success: CircleCheck, danger: TriangleAlert, info: Info };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setNotices((all) => all.filter((notice) => notice.id !== id)), []);
  const show = useMemo(
    () =>
      (title: string, { detail, tone = "success" }: { detail?: string; tone?: Notice["tone"] } = {}) => {
        const id = ++next.current;
        setNotices((all) => [...all.slice(-2), { id, title, tone, ...(detail && { detail }) }]);
        setTimeout(() => dismiss(id), tone === "danger" ? 8000 : 5000);
      },
    [dismiss],
  );
  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {notices.map(({ id, title, detail, tone }) => (
          <div key={id} className="toast" data-tone={tone}>
            <Icon of={toastIcons[tone]} />
            <div className="grow">
              <strong className="medium">{title}</strong>
              {detail && <p>{detail}</p>}
            </div>
            <Button variant="ghost" small icon={X} aria-label="Dismiss" onClick={() => dismiss(id)} />
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
