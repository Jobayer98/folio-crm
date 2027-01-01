"use client";
import { createContext, type ReactNode, useContext } from "react";
import type { Platform } from "./platform";

const PlatformContext = createContext<Platform | null>(null);

export const PlatformProvider = ({ platform, children }: { platform: Platform; children: ReactNode }) => <PlatformContext value={platform}>{children}</PlatformContext>;

/** What an operator set for the whole platform, as it was when the page was loaded. */
export function usePlatform(): Platform {
  const platform = useContext(PlatformContext);
  if (!platform) throw new Error("This part of a page needs the root layout around it.");
  return platform;
}
