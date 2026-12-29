import { Textarea } from "../../components/ui/textarea";

/** Text over several lines with its label, hint and error. */
export function MessageField({ id, label, value, onChange, hint, error, rows, disabled }: { id: string; label: string; value: string; onChange: (value: string) => void; hint?: string; error?: string | undefined; rows: number; disabled?: boolean }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="label-required text-meta font-medium text-ink">
        {label}
      </label>
      <Textarea id={id} rows={rows} required value={value} readOnly={disabled} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} onChange={(event) => onChange(event.target.value)} />
      {error ? (
        <span id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : (
        hint && (
          <span id={`${id}-hint`} className="text-sm text-ink-muted">
            {hint}
          </span>
        )
      )}
    </div>
  );
}
