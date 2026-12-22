import type { Request } from "express";
import { defineKind } from "../platform/public.js";

/**
 * A puzzle or risk check before a form submission counts (BR-ACQ-017). No provider is registered, so none is asked; one
 * added later answers for every form without a change to the intake.
 */
export interface ChallengeVerifier {
  /** False when the request is to be treated as suspected spam. Called outside any transaction. */
  verify(req: Request, sourceId: string): Promise<boolean>;
}

export const ChallengeVerifiers = defineKind<ChallengeVerifier>("form-challenge", { owner: "acquisition" });
