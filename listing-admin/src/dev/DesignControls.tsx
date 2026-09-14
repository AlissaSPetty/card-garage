import { useState } from "react";
import type { CSSProperties } from "react";
import type { Theme } from "../theme";
import {
  applyPaletteToDocument,
  initPaletteFromStorage,
  PALETTES,
  type Palette,
} from "../palette";

/**
 * Dev-only palette + theme compare control (UI_OVERHAUL_PLAN.md §1e, D7/D15).
 *
 * Mounted ONLY behind `import.meta.env.DEV` in App.tsx, so it tree-shakes out
 * of production builds — the palette pick is deferred and this toggle must
 * NEVER ship. It deliberately does NOT reproduce a Free/Pro entitlement toggle:
 * entitlement is server-derived.
 */

const PALETTE_DOT: Record<Palette, string> = {
  citron: "#d5ed54",
  lilac: "#c9afff",
  cherry: "#ce315b",
};

const wrap: CSSProperties = {
  position: "fixed",
  right: "12px",
  bottom: "12px",
  zIndex: 9999,
  display: "flex",
  alignItems: "center",
  gap: "8px",
  padding: "6px 8px",
  borderRadius: "8px",
  background: "var(--cg-surface)",
  border: "1px solid var(--cg-border)",
  boxShadow: "0 8px 24px rgba(0,0,0,0.28)",
  font: "500 11px/1 var(--font-mono, ui-monospace, monospace)",
  color: "var(--cg-text-muted)",
};

export default function DesignControls({
  theme,
  setTheme,
}: {
  theme: Theme;
  setTheme: (t: Theme) => void;
}) {
  const [palette, setPaletteState] = useState<Palette>(
    () => initPaletteFromStorage(),
  );

  function pick(p: Palette) {
    applyPaletteToDocument(p);
    setPaletteState(p);
  }

  return (
    <div style={wrap} aria-label="Design compare controls (dev only)">
      <span style={{ letterSpacing: "0.04em" }}>DEV</span>
      {PALETTES.map((p) => {
        const active = p === palette;
        return (
          <button
            key={p}
            type="button"
            onClick={() => pick(p)}
            aria-pressed={active}
            title={`Palette: ${p}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              minHeight: "28px",
              padding: "4px 8px",
              borderRadius: "6px",
              cursor: "pointer",
              textTransform: "capitalize",
              font: "inherit",
              color: active ? "var(--cg-text)" : "var(--cg-text-muted)",
              background: active ? "var(--cg-accent-soft)" : "transparent",
              border: active
                ? "1px solid var(--cg-accent)"
                : "1px solid transparent",
            }}
          >
            <span
              aria-hidden
              style={{
                width: "12px",
                height: "12px",
                borderRadius: "50%",
                background: PALETTE_DOT[p],
                border: "1px solid rgba(0,0,0,0.2)",
              }}
            />
            {p}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        title="Toggle theme"
        style={{
          minHeight: "28px",
          padding: "4px 10px",
          borderRadius: "6px",
          cursor: "pointer",
          font: "inherit",
          color: "var(--cg-text)",
          background: "transparent",
          border: "1px solid var(--cg-border)",
        }}
      >
        {theme === "dark" ? "◐ dark" : "◑ light"}
      </button>
    </div>
  );
}
