import { LinkTabs } from "../../components/ui";

const tabs = [
  { href: "/support", label: "Tickets" },
  { href: "/support/access", label: "Access requests" },
] as const;

/** The two lists of customer support. */
export const SupportTabs = ({ current }: { current: (typeof tabs)[number]["href"] }) => <LinkTabs label="Customer support" tabs={tabs} current={current} />;
