import type { ReactNode } from "react";
import { PageInfoProvider, SessionProvider } from "../../features/shell/session";
import { Shell } from "../../features/shell/shell";

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <PageInfoProvider>
        <Shell>{children}</Shell>
      </PageInfoProvider>
    </SessionProvider>
  );
}
