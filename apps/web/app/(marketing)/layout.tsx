import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "../../features/auth/logo";
import styles from "../../features/marketing/home.module.css";
import { SiteNavigation } from "../../features/marketing/navigation";

function Brand() {
  return (
    <Link href="/" prefetch={false} aria-label="Folio CRM home">
      <Logo className={`auth-logo ${styles.logo}`} />
    </Link>
  );
}

const sections = [
  ["Product", [["Features", "/features"], ["Solutions", "/solutions"], ["Pricing", "/pricing"]]],
  ["Resources", [["Help Center", "/help"], ["Contact", "/contact"], ["About Folio", "/about"]]],
  ["Legal", [["Privacy", "/privacy"], ["Terms", "/terms"]]],
] as const;

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.site} id="top">
      <a className={styles.skip} href="#intro">Skip to content</a>
      <header className={styles.header}>
        <Brand />
        <SiteNavigation />
      </header>
      <main id="intro">{children}</main>
      <footer className={styles.footer}>
        <div>
          <Brand />
          <a href="#top">Back to top</a>
        </div>
        {sections.map(([name, links]) => (
          <div key={name}>
            <h2>{name}</h2>
            {links.map(([label, url]) => (
              <Link key={url} href={url} prefetch={false}>{label}</Link>
            ))}
          </div>
        ))}
      </footer>
    </div>
  );
}
