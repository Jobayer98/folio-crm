"use client";
import { scoringLimits, type ScoringBand } from "@folio/contracts/scoring";
import { Badge } from "../../components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import type { Lead, LeadScore } from "./api";

/** "+20", or "−10" with a real minus sign. */
export const pointsText = (points: number) => (points < 0 ? `−${-points}` : `+${points}`);
export const scoreText = (score: number) => (score < 0 ? `−${-score}` : String(score));

/** The two highest bands stand out; a name the current rules no longer have stays plain. `bands` run from the lowest up. */
export function bandTone(name: string, bands: readonly ScoringBand[]) {
  const place = bands.findIndex((band) => band.name === name);
  const rank = place < 0 ? -1 : bands.length - 1 - place;
  return rank === 0 ? "danger" : rank === 1 ? "warning" : "outline";
}

/** The scores a band covers, in words. `next` is where the band above it starts. */
export function bandRange(minimum: number, next: number | undefined): string {
  if (minimum <= -scoringLimits.score) return next === undefined ? "every score" : `below ${scoreText(next)}`;
  if (next === undefined) return `${scoreText(minimum)} or more`;
  return next - 1 <= minimum ? scoreText(minimum) : `${scoreText(minimum)} to ${scoreText(next - 1)}`;
}

/** The rules that gave a score, with their points. */
export function ScoreReasons({ reasons }: { reasons: LeadScore["breakdown"] }) {
  if (reasons.length === 0) return <p className="m-0 text-sm text-ink-muted">No rule matches this lead.</p>;
  return (
    <ul aria-label="Rules that matched" className="m-0 grid list-none gap-1.5 p-0 text-sm">
      {reasons.map((reason) => (
        <li key={reason.rule} className="flex items-baseline justify-between gap-4">
          <span className="min-w-0 [overflow-wrap:anywhere]">{reason.label}</span>
          <strong className="shrink-0 font-semibold tabular-nums">{pointsText(reason.points)}</strong>
        </li>
      ))}
    </ul>
  );
}

/** A lead's score and band; pressing it lists the rules that gave the points. */
export function ScoreButton({ lead, bands }: { lead: Pick<Lead, "score" | "scoreBand" | "scoreBreakdown">; bands: readonly ScoringBand[] }) {
  if (lead.score === null) return <span className="text-sm text-ink-subtle">Not scored yet</span>;
  const score = scoreText(lead.score);
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Score ${score}${lead.scoreBand ? `, ${lead.scoreBand}` : ""}. Why this score`}
        className="-mx-1.5 inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-control border-0 bg-transparent px-1.5 font-sans text-sm font-medium text-ink tabular-nums hover:bg-surface-muted max-md:min-h-10"
      >
        {score}
        {lead.scoreBand && <Badge tone={bandTone(lead.scoreBand, bands)}>{lead.scoreBand}</Badge>}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Why this score" className="grid max-h-[min(24rem,60svh)] w-72 gap-3 overflow-y-auto p-4">
        <p className="m-0 text-sm font-semibold">Why this score</p>
        <ScoreReasons reasons={lead.scoreBreakdown} />
        <p className="m-0 text-meta text-ink-subtle">Updates shortly after the lead changes.</p>
      </PopoverContent>
    </Popover>
  );
}
