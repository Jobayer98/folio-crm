export const planTabs = { overview: "Overview", versions: "Version history", subscribers: "Subscribers" } as const;
export type PlanTab = keyof typeof planTabs;
/** The overview has the plan's own address. */
export const isPlanTab = (value: string): value is Exclude<PlanTab, "overview"> => value !== "overview" && Object.hasOwn(planTabs, value);
