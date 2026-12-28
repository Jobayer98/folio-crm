import { ArrowRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button";
import home from "./home.module.css";
import styles from "./pages.module.css";
import { PageScene, type Scene } from "./scene";

export function PageIntro({ scene, label, title, children }: {
  scene: Scene;
  label: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.sky}>
      <div className={styles.intro}>
        <div>
          <span className={styles.label}>{label}</span>
          <h1>{title}</h1>
          <p>{children}</p>
        </div>
        <PageScene scene={scene} />
      </div>
    </div>
  );
}

export function NextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link prefetch={false} href={href} className={styles.link}>
      {children} <ArrowRight size={18} aria-hidden="true" />
    </Link>
  );
}

export function NextStep({ title, href, action }: { title: string; href: string; action: string }) {
  return (
    <section className={home.close}>
      <h2>{title}</h2>
      <Button asChild variant="primary" className={home.cta}>
        <Link href={href} prefetch={false}>{action}</Link>
      </Button>
    </section>
  );
}

export function Reading({ children }: { children: ReactNode }) {
  return <div className={styles.reading}>{children}</div>;
}
