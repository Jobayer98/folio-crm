import { SearchX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthFrame } from "../features/auth/frame";

export const metadata: Metadata = { title: "Page not found · Folio Platform Admin" };

export default function NotFound() {
  return (
    <AuthFrame icon={SearchX} title="Page not found" intro="The address may be mistyped, or the page may have moved.">
      <Link className="btn btn-primary btn-block" href="/">
        Go to the start page
      </Link>
    </AuthFrame>
  );
}
