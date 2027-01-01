import { TimerOff } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFrame } from "../../features/auth/frame";
import { SessionExpiredLink } from "../../features/auth/sign-in";

export const metadata: Metadata = { title: "Session expired · Folio Platform Admin" };

export default function Page() {
  return (
    <AuthFrame icon={TimerOff} title="Your session expired" intro="Administrator sessions end after a time without activity, and after a longest time even with it. Platform Settings say how long. Anything you had not saved was not applied.">
      <Suspense>
        <SessionExpiredLink />
      </Suspense>
    </AuthFrame>
  );
}
