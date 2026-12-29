"use client";
import { useEffect, useId, useState } from "react";
import { TextField } from "../../components/fields";
import { ErrorState, Spinner } from "../../components/ui";
import { useSession } from "../shell/public";
import { useBusinesses } from "./data";

export interface Chosen {
  id: string;
  name: string;
}
const PAUSE_MS = 250;

/** Finds an active business by name and chooses it. The choice stays while the search goes on. */
export function BusinessChoice({ chosen, onChange, without = [] }: { chosen: Chosen | undefined; onChange: (business: Chosen) => void; without?: readonly string[] }) {
  const { can } = useSession();
  const group = useId();
  const [text, setText] = useState("");
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text.trim()), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const allowed = can("businesses.view");
  const query = useBusinesses(settled, allowed);
  if (!allowed) return <p className="small muted">Your role can’t see businesses, so none can be chosen here.</p>;
  const found = (query.data?.data ?? []).filter(({ id }) => !without.includes(id) && id !== chosen?.id);
  const options: Chosen[] = [...(chosen ? [chosen] : []), ...found];
  return (
    <div className="stack-sm">
      <TextField label="Find a business" type="search" autoComplete="off" maxLength={100} placeholder="Name, owner’s email or ID" value={text} onChange={({ target }) => setText(target.value)} />
      {query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : query.isPending || settled !== text.trim() ? (
        <p className="small muted" role="status">
          <Spinner /> Searching…
        </p>
      ) : options.length === 0 ? (
        <p className="small muted" role="status">
          No active business matches.
        </p>
      ) : (
        <fieldset className="choices">
          <legend className="sr-only">Business</legend>
          {options.map((business) => (
            <label key={business.id} className="check">
              <input type="radio" name={`business${group}`} data-business checked={business.id === chosen?.id} onChange={() => onChange({ id: business.id, name: business.name })} />
              <span>{business.name}</span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
