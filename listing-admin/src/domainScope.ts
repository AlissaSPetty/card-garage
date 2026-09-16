import { useCallback, useEffect, useState } from "react";

/**
 * Shared "Cards / Sealed" domain preference (UI overhaul, D1).
 *
 * The domain switch lives in the global SiteHeader but is read only by the Home
 * and Sets pages (later phases) — it decides whether those surfaces present the
 * singles catalog or the sealed catalog. It is DELIBERATELY separate from
 * `collectionScope` (the "My Collection → Singles / Sealed" sub-view): a user
 * can be browsing sealed sets on Home while their collection lens stays on
 * singles, and conflating the two would couple two unrelated choices.
 *
 * Mirrors collectionScope.ts exactly: persisted to localStorage AND broadcast
 * via a window CustomEvent (so an already-mounted page updates live) plus a
 * cross-tab `storage` listener.
 */
export type Domain = "cards" | "sealed";

const STORAGE_KEY = "listing-admin-domain";
const EVENT = "cg:domain";

function isDomain(v: unknown): v is Domain {
  return v === "cards" || v === "sealed";
}

export function readDomain(): Domain {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (isDomain(raw)) return raw;
  } catch {
    // private mode / quota — fall through to the default
  }
  return "cards";
}

export function writeDomain(next: Domain): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // best-effort; the in-memory broadcast below still updates open tabs' UI
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<Domain>(EVENT, { detail: next }));
  }
}

/**
 * Reactive accessor. Returns `[domain, setDomain]`; `setDomain` persists AND
 * broadcasts, so every consumer (the header switch and the Home/Sets pages)
 * stays in sync in the same tab and across tabs.
 */
export function useDomain(): [Domain, (next: Domain) => void] {
  const [domain, setDomain] = useState<Domain>(readDomain);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<Domain>).detail;
      if (isDomain(detail)) setDomain(detail);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && isDomain(e.newValue)) setDomain(e.newValue);
    };
    window.addEventListener(EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const set = useCallback((next: Domain) => {
    setDomain(next);
    writeDomain(next);
  }, []);

  return [domain, set];
}
