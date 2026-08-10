import { useEffect, useState } from "react";

export type CatalogView = "card" | "list";

/**
 * Card/list layout toggle for the catalog grid, persisted to localStorage so
 * the choice survives navigation. Shared by PokemonDashboard and SearchPage
 * (whose two grid sections share one instance, so they toggle together and
 * persist to the same key). A stored "compact" falls through to "list" — the
 * view it was a worse version of — never silently back to "card".
 */
export function useCatalogView(): { view: CatalogView; setView: (v: CatalogView) => void } {
  const [view, setView] = useState<CatalogView>(() => {
    const stored = localStorage.getItem("listing-admin-dashboard-view");
    if (stored === "list" || stored === "compact") return "list";
    return "card";
  });
  useEffect(() => {
    localStorage.setItem("listing-admin-dashboard-view", view);
  }, [view]);
  return { view, setView };
}
