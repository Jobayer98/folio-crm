"use client";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { TextField } from "../../components/fields";
import { Button, ErrorState, Spinner } from "../../components/ui";
import { useSession } from "../shell/public";
import { useBusinesses, usePlans } from "./data";

/** A chosen business or plan; `name` is null for one that is gone. */
export interface Target {
  id: string;
  name: string | null;
}
interface Choice {
  chosen: readonly Target[];
  onChange: (chosen: Target[]) => void;
  invalid: boolean;
}
const PAUSE_MS = 250;
const without = (chosen: readonly Target[], id: string) => chosen.filter((target) => target.id !== id);

/** Finds active businesses by name. What is chosen stays listed while the search goes on. */
export function BusinessesChoice({ chosen, onChange, invalid }: Choice) {
  const { can } = useSession();
  const [text, setText] = useState("");
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text.trim()), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const allowed = can("businesses.view");
  const query = useBusinesses(settled, allowed);
  const found = query.data ?? [];
  return (
    <div className="stack-sm">
      {chosen.length > 0 && (
        <ul className="picked" aria-label="Chosen businesses">
          {chosen.map(({ id, name }) => (
            <li key={id}>
              <Button small icon={X} aria-label={`Remove ${name ?? "a business that is gone"}`} onClick={() => onChange(without(chosen, id))}>
                {name ?? "No longer there"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!allowed ? (
        <p className="small muted">Your role can’t see businesses, so none can be added here.</p>
      ) : (
        <>
          <TextField label="Find a business" type="search" autoComplete="off" maxLength={100} placeholder="Name, owner’s email or ID" value={text} aria-invalid={invalid || undefined} onChange={({ target }) => setText(target.value)} />
          {query.isError && !query.data ? (
            <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
          ) : query.isPending || settled !== text.trim() ? (
            <p className="small muted" role="status">
              <Spinner /> Searching…
            </p>
          ) : found.length === 0 ? (
            <p className="small muted" role="status">
              No active business matches.
            </p>
          ) : (
            <fieldset className="choices">
              <legend className="sr-only">Businesses found</legend>
              {found.map(({ id, name }) => (
                <label key={id} className="check">
                  <input type="checkbox" checked={chosen.some((target) => target.id === id)} onChange={({ target }) => onChange(target.checked ? [...chosen, { id, name }] : without(chosen, id))} />
                  <span>{name}</span>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}

export function PlansChoice({ chosen, onChange, invalid }: Choice) {
  const query = usePlans(true);
  const plans = query.data;
  if (!plans)
    return query.isError ? (
      <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
    ) : (
      <p className="small muted" role="status">
        <Spinner /> Loading plans…
      </p>
    );
  if (plans.length === 0) return <p className="small muted">No plan was published yet.</p>;
  return (
    <div className="module-grid">
      {plans.map(({ code, name }) => (
        <label key={code} className="module-pick check">
          <input type="checkbox" name="plans" value={code} aria-invalid={invalid || undefined} checked={chosen.some(({ id }) => id === code)} onChange={({ target }) => onChange(target.checked ? [...chosen, { id: code, name }] : without(chosen, code))} />
          <span className="grow">{name}</span>
        </label>
      ))}
    </div>
  );
}
