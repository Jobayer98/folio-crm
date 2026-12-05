import type { ReactNode } from "react";
import { SettingsNav } from "../../../../features/tenancy/settings-nav";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SettingsNav />
      {children}
    </>
  );
}
