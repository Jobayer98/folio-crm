"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import styles from "./home.module.css";

/** Server-render the finished artwork. Play each scene once when it comes into view. */
export function Illustration({
  className,
  children,
  replay = false,
}: {
  className: string | undefined;
  children: ReactNode;
  replay?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = container.current;
    if (!frame || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        frame.dataset.play = "";
        observer.disconnect();
      },
      { threshold: 0.25 },
    );
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  function restart() {
    for (const animation of container.current?.getAnimations({ subtree: true }) ?? []) {
      if (animation instanceof CSSAnimation) {
        animation.currentTime = 0;
        animation.play();
      }
    }
  }

  return (
    <div className={className} ref={container}>
      {children}
      {replay && (
        <Button aria-label="Replay paper flight" size="icon" className={styles.replay} onClick={restart}>
          <RotateCcw aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
