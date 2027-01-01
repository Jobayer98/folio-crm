// Acquisition's public interface. Other contexts import only from here.
/** Analytics shows where captured leads came from through `AttributionReports`. */
export { AttributionReports, type AttributionCounts } from "./attribution.js";
/** A booking page asks for the same proof of a person as a form does. */
export { FormTokens, TOKEN_MAX_AGE_MS, TOKEN_MIN_AGE_MS, type FormToken } from "./form-tokens.js";
/** Automation starts rules when a capture becomes a lead. */
export { leadCapturedEvent, type LeadCapturedPayloadV1 } from "./events.js";
