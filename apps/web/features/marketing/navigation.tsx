"use client";

import { ChevronDown, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import styles from "./home.module.css";

function MenuPanel({ title, children }: { title: ReactNode; children: ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const panel = menu.current;
    if (!panel) return;
    function dismiss(event: Event) {
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target)) panel.open = false;
    }
    const close = () => {
      panel.open = false;
    };
    const mobile = matchMedia("(max-width: 44rem)");
    mobile.addEventListener("change", close);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      mobile.removeEventListener("change", close);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);

  return (
    <details
      ref={menu}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary>{title}</summary>
      <div className="motion-popover" onClickCapture={(event) => {
        if (event.target instanceof HTMLAnchorElement && menu.current) menu.current.open = false;
      }}>
        {children}
      </div>
    </details>
  );
}

export function SiteNavigation() {
  const path = usePathname();
  function item(url: string, label: string) {
    return <Link href={url} prefetch={false} aria-current={path === url ? "page" : undefined}>{label}</Link>;
  }
  const product = (
    <>
      {item("/features", "Features")}
      {item("/solutions", "Solutions")}
      {path === "/" ? <a href="#pricing">Pricing</a> : item("/pricing", "Pricing")}
    </>
  );
  const resources = <>{item("/help", "Help Center")}{item("/about", "About Folio")}{item("/contact", "Contact")}</>;

  return (
    <>
      <nav className={styles.nav} aria-label="Explore Folio">
        <div>
          {product}
          <MenuPanel title={<>Resources <ChevronDown size={15} aria-hidden="true" /></>}>
            {resources}
          </MenuPanel>
        </div>
        <MenuPanel title={<><span className="sr-only">Menu</span><Menu aria-hidden="true" /><X aria-hidden="true" /></>}>
          <a href={path === "/" ? "#workflow" : "/#workflow"}>How it works</a>
          {product}
          {resources}
          {path !== "/" && item("/register", "Get started")}
        </MenuPanel>
      </nav>
      <div className={styles.actions}>
        <Button asChild className={styles.signIn}>
          <Link href="/login" prefetch={false}>Sign in</Link>
        </Button>
        {path !== "/" && (
          <Button asChild variant="primary">
            <Link href="/register" prefetch={false}>Get started</Link>
          </Button>
        )}
      </div>
    </>
  );
}
