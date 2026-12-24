import { TimerOff } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFrame } from "../../features/auth/frame";
import { SessionExpiredLink } from "../../features/auth/sign-in";

export const metadata: Metadata = { title: "Session expired · Folio Platform Admin" };

export default function Page() {
  return (
    <AuthFrame icon={TimerOff} title="Your session expired" intro="Administrator sessions end after 30 minutes without activity and after 8 hours at most. Anything you had not saved was not applied.">
      <Suspense>
        <SessionExpiredLink />
      </Suspense>
    </AuthFrame>
  );
}
