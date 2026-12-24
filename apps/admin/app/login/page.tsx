import type { Metadata } from "next";
import { Suspense } from "react";
import { SignIn } from "../../features/auth/sign-in";

export const metadata: Metadata = { title: "Sign in · Folio Platform Admin" };

export default function Page() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
