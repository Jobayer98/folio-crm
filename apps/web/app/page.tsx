import Link from "next/link";
import { AuthLayout } from "../features/auth/auth-layout";

export default function Home() {
  return (
    <AuthLayout mode="entry" title="Welcome to Folio CRM" description="Sign in to your account or create one to get started.">
      <nav className="auth-actions" aria-label="Account access">
        <Link className="primary-action" href="/login">
          Sign in
        </Link>
        <Link className="secondary-action" href="/register">
          Create account
        </Link>
      </nav>
    </AuthLayout>
  );
}
