"use client";

import { type ReactNode, useEffect, useRef } from "react";
import styles from "../../features/marketing/home.module.css";

// Next remounts the template for each public page, leaving the shared navigation in place.
export default function MarketingTemplate({ children }: { children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = page.current;
    if (!root || !("IntersectionObserver" in window)) return;

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        if (!entry.target.matches(":focus-within")) entry.target.setAttribute("data-arrived", "");
      }
    });
    // Visible content already participates in page entry. Never hide anything while waiting for scroll.
    for (const section of root.querySelectorAll(":scope > section, :scope > div, [data-reveal]")) {
      if (section.getBoundingClientRect().top >= window.innerHeight) observer.observe(section);
    }
    return () => observer.disconnect();
  }, []);

  return <div className={styles.page} ref={page}>{children}</div>;
}
