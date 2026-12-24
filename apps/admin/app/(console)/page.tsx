"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageSkeleton, useSession } from "../../features/shell/session";

/** The bare address opens the first page of the operator's role. */
export default function Start() {
  const { home } = useSession();
  const router = useRouter();
  useEffect(() => router.replace(home), [router, home]);
  return <PageSkeleton />;
}
