import Link from "next/link";

export default function Home() {
  return (
    <main>
      <h1>Folio CRM</h1>
      <Link href="/register">Create an account</Link>
    </main>
  );
}
