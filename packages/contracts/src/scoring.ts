import { z } from "zod";
import { FilterProblem, checkFilter, type FieldDescriptor, type FilterGroup } from "./analytics.js";

// Browser-safe rules of a lead scoring model (BR-LEA-022). The API checks every model with `checkScoringModel`; the web
// app checks the form with the same code.

export const scoringLimits = { rules: 50, points: 100, labelLength: 60, bands: 5, bandNameLength: 30, score: 1000, bytes: 60_000 } as const;
export const scoringModelStatuses = ["DRAFT", "ACTIVE", "SUPERSEDED"] as const;

export interface ScoringRule {
  label: string;
  points: number;
  condition: FilterGroup;
}
export interface ScoringBand {
  name: string;
  minimum: number;
}
export interface ScoringModelDraft {
  rules: ScoringRule[];
  bands: ScoringBand[];
}

/** The lead fields a rule cannot use: a score made from itself would never settle. */
export const scoreFields: ReadonlySet<string> = new Set(["score", "scoreBand"]);

/** Text on one line: trimmed, 1 to `max` characters, no control characters. */
function line(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const length = Array.from(text).length;
  return length >= 1 && length <= max && !/[\p{Cc}\p{Cs}]/u.test(text) ? text : null;
}
const whole = (value: unknown, limit: number): value is number => typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= limit;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const unexpected = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).some((key) => !allowed.includes(key));

/**
 * Checks a model's rules and bands against the lead's fields. Problems are keyed by the part they are about:
 * `rules[3].points`, `rules[3].condition.children[0].value`, `bands[1].minimum`, `rules`.
 */
export function checkScoringModel(raw: { rules: unknown; bands: unknown }, fields: readonly FieldDescriptor[]): { model: ScoringModelDraft } | { problems: Record<string, string> } {
  const problems: Record<string, string> = {};
  const usable = fields.filter((field) => !scoreFields.has(field.key));
  const rules: ScoringRule[] = [];
  const bands: ScoringBand[] = [];

  if (!Array.isArray(raw.rules) || raw.rules.length < 1) problems.rules = "Add at least one rule.";
  else if (raw.rules.length > scoringLimits.rules) problems.rules = `Use at most ${scoringLimits.rules} rules.`;
  else {
    raw.rules.forEach((rule: unknown, index) => {
      const at = `rules[${index}]`;
      if (!isObject(rule) || unexpected(rule, ["label", "points", "condition"])) {
        problems[at] = "Give the rule a label, points and a condition.";
        return;
      }
      const label = line(rule.label, scoringLimits.labelLength);
      if (label === null) problems[`${at}.label`] = `Enter 1 to ${scoringLimits.labelLength} characters.`;
      const points = rule.points;
      if (!whole(points, scoringLimits.points)) problems[`${at}.points`] = `Enter a whole number from -${scoringLimits.points} to ${scoringLimits.points}.`;
      try {
        const condition = checkFilter(rule.condition, usable, `${at}.condition`);
        if (label !== null && whole(points, scoringLimits.points)) rules.push({ label, points, condition });
      } catch (error) {
        if (!(error instanceof FilterProblem)) throw error;
        problems[error.path] = error.message;
      }
    });
  }

  if (!Array.isArray(raw.bands) || raw.bands.length < 1) problems.bands = "Add at least one band.";
  else if (raw.bands.length > scoringLimits.bands) problems.bands = `Use at most ${scoringLimits.bands} bands.`;
  else {
    raw.bands.forEach((band: unknown, index) => {
      const at = `bands[${index}]`;
      if (!isObject(band) || unexpected(band, ["name", "minimum"])) {
        problems[at] = "Give the band a name and a minimum score.";
        return;
      }
      const name = line(band.name, scoringLimits.bandNameLength);
      if (name === null) problems[`${at}.name`] = `Enter 1 to ${scoringLimits.bandNameLength} characters.`;
      else if (bands.some((other) => other.name.toLowerCase() === name.toLowerCase())) problems[`${at}.name`] = "Another band has this name.";
      const minimum = band.minimum;
      const previous = bands.at(-1);
      if (!whole(minimum, scoringLimits.score)) problems[`${at}.minimum`] = `Enter a whole number from -${scoringLimits.score} to ${scoringLimits.score}.`;
      else if (previous && minimum <= previous.minimum) problems[`${at}.minimum`] = "Each band starts higher than the one before it.";
      else bands.push({ name: name ?? "", minimum });
    });
  }
  if (Object.keys(problems).length) return { problems };
  if (new TextEncoder().encode(JSON.stringify(rules)).length > scoringLimits.bytes) return { problems: { rules: "The rules are too long together. Use fewer values in their conditions." } };
  return { model: { rules, bands } };
}

/** The highest band the score reaches, or null. Bands are in rising order. */
export const bandOf = (score: number, bands: readonly ScoringBand[]): string | null => bands.filter((band) => score >= band.minimum).at(-1)?.name ?? null;

/** What matching rules add up to, within the bounds of a score (BR-LEA-023). */
export const scoreOf = (points: readonly number[]): number =>
  Math.max(-scoringLimits.score, Math.min(scoringLimits.score, points.reduce((sum, value) => sum + value, 0)));

const id = z
  .string({ error: "Choose a lead." })
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a lead.")
  .transform((value) => value.toLowerCase());
const parts = { rules: z.unknown(), bands: z.unknown() };

/** `saveScoringModel`; the rules and bands are then checked by `checkScoringModel`. `expectedVersion` is the latest version the author saw, 0 for none. */
export const saveScoringModelInput = z.strictObject({
  expectedVersion: z.number({ error: "Reload the page and try again." }).int().min(0).max(2_147_483_647),
  ...parts,
});
/** `testScoringModel`: the rules as they are in the form, on one lead. */
export const testScoringModelInput = z.strictObject({ ...parts, leadId: id });

export const listScoringVersionsQuery = z.strictObject({
  /** Versions below this one. */
  before: z.coerce.number({ error: "Start again from the first page." }).int().min(1).max(2_147_483_647).optional(),
  limit: z.coerce.number({ error: "Use 1 to 50." }).int().min(1, "Use 1 to 50.").max(50, "Use 1 to 50.").optional(),
});
