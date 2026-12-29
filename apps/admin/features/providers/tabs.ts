/** The parts of a provider's page; each has its own address. */
export const providerTabs = { configuration: "Configuration", webhooks: "Webhooks", connections: "Customer connections", logs: "Operational logs" } as const;
export type ProviderTab = keyof typeof providerTabs;
export const isProviderTab = (value: string): value is ProviderTab => Object.hasOwn(providerTabs, value);
export const hrefOf = (code: string, tab: ProviderTab) => `/providers/${code}${tab === "configuration" ? "" : `/${tab}`}`;
