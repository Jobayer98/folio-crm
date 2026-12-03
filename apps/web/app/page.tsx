import Link from "next/link";
import { AuthLayout } from "../features/auth/auth-layout";

export default function Home() {
  return (
    <AuthLayout mode="entry">
      <h1>Folio CRM</h1>
      <p className="auth-intro">Sign in to your account or create one to get started.</p>
      <nav className="auth-actions" aria-label="Account access">
        <Link className="primary-action" href="/login">Sign in</Link>
        <Link href="/register">Create an account</Link>
      </nav>
    </AuthLayout>
  );
}
