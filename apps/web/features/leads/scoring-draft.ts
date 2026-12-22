import { checkScoringModel, scoringLimits, type ScoringModelDraft } from "@folio/contracts/scoring";
import type { FieldDescriptor, FilterGroup } from "../analytics/public";
import type { ScoringModel } from "./api";

// The rules and bands while they are being edited. Rows have IDs, and band numbers may still be missing or wrong.

export interface DraftRule {
  id: string;
  label: string;
  points: number;
  condition: FilterGroup;
}
export interface DraftBand {
  id: string;
  name: string;
  minimum: string;
}
/** Bands are kept highest first, as they are shown. */
export interface ScoringDraft {
  rules: DraftRule[];
  bands: DraftBand[];
}

let lastId = 0;
export const newRowId = () => `scoring-${++lastId}`;

/** What a workspace without rules starts from; the author changes the names and numbers. */
const firstBands = [
  { name: "Hot", minimum: 60 },
  { name: "Warm", minimum: 30 },
  { name: "Cold", minimum: -scoringLimits.score },
];

export function draftOf(model: ScoringModel | undefined): ScoringDraft {
  const bands = model ? [...model.bands].reverse() : firstBands;
  return {
    rules: (model?.rules ?? []).map(({ label, points, condition }) => ({ id: newRowId(), label, points, condition: condition as unknown as FilterGroup })),
    bands: bands.map(({ name, minimum }) => ({ id: newRowId(), name, minimum: String(minimum) })),
  };
}

/** Object keys in one order: the server returns a condition's keys in another order than the builder writes them. */
const sorted = (_key: string, value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;

/** The draft without its row IDs, to see whether anything changed. */
export const contentOf = (draft: ScoringDraft) =>
  JSON.stringify([draft.rules.map(({ id: _id, ...rule }) => rule), draft.bands.map(({ id: _id, ...band }) => band)], sorted);

/** Null when the text is not a whole number. A real minus sign, as this page shows, counts too. */
export function wholeNumber(text: string): number | null {
  const plain = text.trim().replace("−", "-");
  return /^[+-]?\d{1,6}$/.test(plain) ? Number(plain) : null;
}

const height = (band: DraftBand) => wholeNumber(band.minimum) ?? Number.MAX_SAFE_INTEGER;
/** Bands from the lowest up, those without a number last, so that the order they were typed in does not matter. */
export const risingBands = (bands: readonly DraftBand[]) => [...bands].reverse().sort((a, b) => height(a) - height(b));

/** Problems by row: `<id>` for a rule, `<id>.name` and `<id>.minimum` for a band, `rules` and `bands` as a whole. */
export type ScoringErrors = Record<string, string>;

/** The problem paths of a refused model, `rules[1].condition…` and `bands[0].minimum`, as rows of the draft. */
export function errorsOf(problems: Record<string, string>, draft: ScoringDraft): ScoringErrors {
  const rising = risingBands(draft.bands);
  const errors: ScoringErrors = {};
  for (const [path, message] of Object.entries(problems)) {
    const place = /^(rules|bands)\[(\d+)\](?:\.(name|minimum))?/.exec(path);
    const row = place && (place[1] === "rules" ? draft.rules : rising)[Number(place[2])];
    const key = !place || !row ? (path.startsWith("bands") ? "bands" : "rules") : place[1] === "rules" ? row.id : `${row.id}.${place[3] ?? "name"}`;
    errors[key] ??= message;
  }
  return errors;
}

export function modelOf(draft: ScoringDraft, fields: readonly FieldDescriptor[]): { model: ScoringModelDraft } | { errors: ScoringErrors } {
  const result = checkScoringModel(
    {
      rules: draft.rules.map(({ id: _id, ...rule }) => rule),
      bands: risingBands(draft.bands).map(({ name, minimum }) => ({ name, minimum: wholeNumber(minimum) })),
    },
    fields,
  );
  return "model" in result ? result : { errors: errorsOf(result.problems, draft) };
}
