// Sales' public interface for routes and other web features (architecture rule: features import each other only
// through public.ts).
export { DealDetail } from "./deal-detail";
export { DealsBoard } from "./deals-board";
export { PipelineSettings } from "./pipeline-settings";
export { usePipelines } from "./queries";
export { formatMoney } from "./labels";
