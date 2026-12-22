// Acquisition's public interface. Other contexts import only from here.
/** Analytics shows where captured leads came from through `AttributionReports`. */
export { AttributionReports, type AttributionCounts } from "./attribution.js";
/** Automation starts rules when a capture becomes a lead. */
export { leadCapturedEvent, type LeadCapturedPayloadV1 } from "./events.js";
