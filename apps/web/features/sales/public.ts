// Sales' public interface for routes and other web features (architecture rule: features import each other only
// through public.ts).
export { DealDetail, DealSkeleton } from "./deal-detail";
export { DealsBoard } from "./deals-board";
export { DealsPageSkeleton } from "./board-skeleton";
export { PipelineSettings, PipelinesSkeleton } from "./pipeline-settings";
export { useDeal, usePipelines, useRefreshDeals } from "./queries";
export { formatMoney } from "./labels";
export { dealList } from "./columns";
