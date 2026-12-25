/** Upper bounds of the duration buckets in milliseconds; a last bucket takes what is slower. */
export const durationBounds = [10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000] as const;

export interface Traffic {
  requests: number;
  errors: number;
  durations: number[];
}
const none = (): Traffic => ({ requests: 0, errors: 0, durations: new Array<number>(durationBounds.length + 1).fill(0) });
let counted = none();

/** Probes and the console say nothing about how the CRM serves people, and an event stream lasts as long as its page. */
const uncounted = /^\/api\/v1\/(health|operator)(\/|$)|\/signals$/;

/** Counts one answered request of this process. */
export function countRequest(route: string, status: number, durationMs: number): void {
  if (uncounted.test(route)) return;
  counted.requests += 1;
  if (status >= 500) counted.errors += 1;
  const bucket = durationBounds.findIndex((bound) => durationMs <= bound);
  const index = bucket < 0 ? durationBounds.length : bucket;
  counted.durations[index] = (counted.durations[index] ?? 0) + 1;
}

/** What was counted since the last call, or undefined when nothing was. */
export function takeTraffic(): Traffic | undefined {
  const taken = counted;
  counted = none();
  return taken.requests > 0 ? taken : undefined;
}

/** Returns counts that could not be stored, for the next time. */
export function giveBackTraffic(traffic: Traffic): void {
  counted.requests += traffic.requests;
  counted.errors += traffic.errors;
  counted.durations = counted.durations.map((count, index) => count + (traffic.durations[index] ?? 0));
}

/** The duration that a share of the requests stayed under, estimated within its bucket. Null without requests. */
export function percentile(durations: readonly number[], share: number): number | null {
  const total = durations.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const rank = share * total;
  let below = 0;
  for (const [index, count] of durations.entries()) {
    if (count > 0 && below + count >= rank) {
      const from = index === 0 ? 0 : (durationBounds[index - 1] as number);
      const to = durationBounds[index] ?? from;
      return Math.round(from + ((to - from) * (rank - below)) / count);
    }
    below += count;
  }
  return durationBounds.at(-1) as number;
}
