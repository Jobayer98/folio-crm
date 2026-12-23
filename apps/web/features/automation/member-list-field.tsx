"use client";
import { X } from "lucide-react";
import { ComboboxField } from "../../components/shared/combobox-field";
import type { Choice } from "./choices";

/** Several members, chosen one after another and shown in that order with a way to take each out. */
export function MemberListField({
  id,
  label = "Members",
  members,
  maximum,
  choices,
  loading,
  disabled,
  hint,
  error,
  onChange,
}: {
  id: string;
  label?: string;
  members: readonly string[];
  maximum: number;
  choices: readonly Choice[];
  loading: boolean;
  disabled?: boolean;
  hint?: string;
  error: string | undefined;
  onChange: (members: string[]) => void;
}) {
  const full = members.length >= maximum;
  return (
    <div className="grid min-w-0 content-start gap-2">
      <ComboboxField
        id={id}
        label={label}
        required
        value=""
        placeholder={full ? "That is the most" : "Add a member"}
        disabled={disabled || full}
        options={choices.filter((one) => !one.gone && !members.includes(one.value)).map(({ gone: _gone, ...one }) => one)}
        loading={loading}
        searchPlaceholder="Search members"
        hint={hint}
        error={error}
        onChange={(member) => onChange([...members, member])}
      />
      {members.length > 0 && (
        <ul aria-label="Chosen members" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {members.map((member) => {
            const choice = choices.find((one) => one.value === member);
            const name = choice?.label ?? "A member who is no longer here";
            return (
              <li key={member} className="inline-flex min-h-7 max-w-full items-center gap-1 rounded-inline bg-surface-muted pl-2 text-meta text-ink">
                <span className="min-w-0 [overflow-wrap:anywhere]">{choice?.gone ? `${name} (deactivated)` : name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  disabled={disabled}
                  className="inline-grid size-7 shrink-0 cursor-pointer place-items-center rounded-inline border-0 bg-transparent text-ink-muted hover:text-ink disabled:cursor-not-allowed"
                  onClick={() => {
                    onChange(members.filter((one) => one !== member));
                    // The button is gone with its name.
                    requestAnimationFrame(() => document.getElementById(id)?.focus());
                  }}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
