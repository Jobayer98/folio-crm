/** The parts of a user's page; each has its own address. */
export const userTabs = {
  profile: "Profile",
  memberships: "Business Memberships",
  sessions: "Active Sessions",
  security: "Security Events",
  audit: "Audit History",
} as const;
export type UserTab = keyof typeof userTabs;
export const isUserTab = (value: string): value is UserTab => Object.hasOwn(userTabs, value);
