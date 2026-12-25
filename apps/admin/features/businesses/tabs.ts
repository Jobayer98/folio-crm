/** The parts of a business's page; each has its own address. */
export const businessTabs = {
  overview: "Overview",
  workspaces: "Workspaces",
  members: "Members",
  subscription: "Subscription",
  usage: "Usage & Limits",
  integrations: "Integrations",
  activity: "Activity & Audit",
} as const;
export type BusinessTab = keyof typeof businessTabs;
export const isBusinessTab = (value: string): value is BusinessTab => Object.hasOwn(businessTabs, value);
