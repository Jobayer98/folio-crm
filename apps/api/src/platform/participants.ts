import { Injectable, type OnApplicationBootstrap } from "@nestjs/common";

/** A kind of participant, defined by the module that calls its participants. Platform knows only the mechanism. */
export interface ParticipantKind<T> {
  readonly name: string;
  /** The module that defines the kind and calls its participants. */
  readonly owner: string;
  /** Type witness only; never read. */
  readonly __participant?: T;
}

export const defineKind = <T>(name: string, { owner }: { owner: string }): ParticipantKind<T> => ({ name, owner });

export interface Registration<T> {
  /** `<context>.<what>`, unique within the kind. */
  name: string;
  impl: T;
  /** Participants of the same kind that must run first. */
  after?: readonly string[];
}

/** Thrown at start-up for a broken registry: the process must not run with a module's participant missing or twice. */
export class ParticipantRegistryError extends Error {}

/**
 * Where higher modules plug into a lower module's operation (merge, reassign, purge…) without the lower module
 * importing them. Registration happens while modules start; at application bootstrap the registry checks every kind
 * (no duplicates, no cycles, every expected participant present), sorts it, and freezes (BR-PLT-007).
 */
@Injectable()
export class Participants implements OnApplicationBootstrap {
  private readonly registrations = new Map<string, Registration<unknown>[]>();
  private readonly expected = new Map<string, Set<string>>();
  private sorted: Map<string, Registration<unknown>[]> | undefined;

  register<T>(kind: ParticipantKind<T>, registration: Registration<T>) {
    if (this.sorted) throw new ParticipantRegistryError(`Participant registered after start-up: ${kind.name}/${registration.name}`);
    const list = this.registrations.get(kind.name) ?? [];
    if (list.some(({ name }) => name === registration.name)) {
      throw new ParticipantRegistryError(`Participant registered twice: ${kind.name}/${registration.name}`);
    }
    list.push(registration as Registration<unknown>);
    this.registrations.set(kind.name, list);
  }

  /** Names the participants start-up must find. The list comes from the owning module's `public.ts`. */
  expect(kind: ParticipantKind<unknown>, names: readonly string[]) {
    if (this.sorted) throw new ParticipantRegistryError(`Expectation added after start-up: ${kind.name}`);
    const set = this.expected.get(kind.name) ?? new Set<string>();
    for (const name of names) set.add(name);
    this.expected.set(kind.name, set);
  }

  /** The kind's participants, `after` dependencies first, then in registration order. Only after start-up. */
  list<T>(kind: ParticipantKind<T>): readonly Registration<T>[] {
    if (!this.sorted) throw new ParticipantRegistryError(`Participants read before start-up: ${kind.name}`);
    return (this.sorted.get(kind.name) ?? []) as Registration<T>[];
  }

  /** One participant by name, or undefined. Only after start-up. */
  find<T>(kind: ParticipantKind<T>, name: string): T | undefined {
    return this.list(kind).find((registration) => registration.name === name)?.impl;
  }

  onApplicationBootstrap() {
    this.freeze();
  }

  /** Validates and sorts every kind, then refuses further registration. Idempotent. */
  freeze() {
    if (this.sorted) return;
    const sorted = new Map<string, Registration<unknown>[]>();
    for (const [kind, names] of this.expected) {
      const present = new Set((this.registrations.get(kind) ?? []).map(({ name }) => name));
      const missing = [...names].filter((name) => !present.has(name));
      if (missing.length) throw new ParticipantRegistryError(`Missing ${kind} participants: ${missing.join(", ")}`);
    }
    for (const [kind, list] of this.registrations) sorted.set(kind, order(kind, list));
    this.sorted = sorted;
  }
}

/** Topological order by `after`, stable in registration order. An unknown name in `after` or a cycle is an error. */
function order(kind: string, list: Registration<unknown>[]): Registration<unknown>[] {
  const byName = new Map(list.map((registration) => [registration.name, registration]));
  for (const { name, after = [] } of list) {
    for (const before of after) {
      if (!byName.has(before)) throw new ParticipantRegistryError(`${kind}/${name} runs after unknown participant ${before}`);
    }
  }
  const result: Registration<unknown>[] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (registration: Registration<unknown>, path: string[]) => {
    const seen = state.get(registration.name);
    if (seen === "done") return;
    if (seen === "visiting") throw new ParticipantRegistryError(`Cycle in ${kind} participants: ${[...path, registration.name].join(" → ")}`);
    state.set(registration.name, "visiting");
    for (const before of registration.after ?? []) visit(byName.get(before) as Registration<unknown>, [...path, registration.name]);
    state.set(registration.name, "done");
    result.push(registration);
  };
  for (const registration of list) visit(registration, []);
  return result;
}
