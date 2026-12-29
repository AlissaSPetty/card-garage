import type { ReactNode } from "react";
import { useIsRestoring } from "@tanstack/react-query";
import PageLoading from "./PageLoading";

export function PersistHydrationGate({ children }: { children: ReactNode }) {
  const isRestoring = useIsRestoring();
  if (isRestoring) return <PageLoading brand />;
  return <>{children}</>;
}
