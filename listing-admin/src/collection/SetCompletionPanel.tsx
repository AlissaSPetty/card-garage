import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { PortfolioLine } from "../usePortfolioValuation";
import { buildSetCompletionPath } from "../pokemonDashboardGridFetch";
import {
  EmptyNote,
  MeterBar,
  SegmentedToggle,
  Section,
  SkeletonRows,
  ViewAllButton,
} from "./CollectionPrimitives";
import { setCompletion, type CompletionMode, type SetCompletionRow } from "./collectionMetrics";
import { ownedCardNumbersBySet, type SetCatalogEntry } from "./useCollectionInsights";
import { useSetImages } from "../useSetImages";

/**
 * SetCompletionPanel.tsx — module 9 of the Ledger design.
 *
 * The base / art-and-secrets toggle is a **page-level mode**, not a local
 * filter: flipping it re-keys the denominator and the owned count together.
 * Owning it here and passing it down would let one module disagree with
 * another about how big a set is, so the state lives on the page.
 *
 * Sealed product is excluded rather than substituted — a sealed product has no
 * set-completion concept, and inventing one would be a fiction.
 */

const COLLAPSED_ROWS = 6;

const MODE_OPTIONS: readonly { value: CompletionMode; label: string }[] = [
  { value: "base", label: "Base set" },
  { value: "art", label: "+ Art & secrets" },
];

export type SetCompletionPanelProps = {
  lines: readonly PortfolioLine[];
  catalogBySet: ReadonlyMap<string, SetCatalogEntry[]>;
  isLoading: boolean;
  mode: CompletionMode;
  onModeChange: (next: CompletionMode) => void;
};

export default function SetCompletionPanel({
  lines,
  catalogBySet,
  isLoading,
  mode,
  onModeChange,
}: SetCompletionPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const seriesBySet = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const line of lines) {
      if (line.cardSet != null && !map.has(line.cardSet)) map.set(line.cardSet, line.series);
    }
    return map;
  }, [lines]);

  const rows = useMemo<SetCompletionRow[]>(() => {
    const ownedBySet = ownedCardNumbersBySet(lines);
    const out: SetCompletionRow[] = [];
    for (const [setName, catalog] of catalogBySet) {
      const owned = ownedBySet.get(setName);
      if (owned == null || catalog.length === 0) continue;
      // Owning only off-checklist cards (e.g. an unnumbered energy in a
      // numbered set — setChecklistRows) is not progress on the set. Checked
      // in "art" mode (whole checklist) so the base toggle alone never hides
      // a set whose owned cards are all secrets.
      if (mode !== "art" && setCompletion(setName, catalog, owned, "art").owned === 0) continue;
      const row = setCompletion(setName, catalog, owned, mode);
      if (mode === "art" && row.owned === 0) continue;
      out.push(row);
    }
    // Closest to done first — the sets a collector is most likely to act on.
    return out.sort((a, b) => b.pct - a.pct);
  }, [lines, catalogBySet, mode]);

  // Keyed on every row, not just the visible slice, so expanding the list
  // doesn't re-issue the lookup. `setName` IS the `card_set` value, which is
  // the PK of pokemon_set_images. A set with no image has no Map entry.
  const setCardSets = useMemo(() => rows.map((r) => r.setName), [rows]);
  const setImages = useSetImages(setCardSets);

  const visible = expanded ? rows : rows.slice(0, COLLAPSED_ROWS);
  const nearest = rows.find((row) => row.pct < 100 && row.remaining <= 15);

  return (
    <Section
      title="Set completion"
      control={
        <SegmentedToggle
          options={MODE_OPTIONS}
          value={mode}
          onChange={onModeChange}
          ariaLabel="Count completion against"
          size="sm"
        />
      }
      footer={
        rows.length === 0 ? null : (
          <>
            <ViewAllButton
              expanded={expanded}
              hiddenCount={rows.length - COLLAPSED_ROWS}
              onToggle={() => setExpanded((open) => !open)}
            />
            {nearest && (
              <span className="cg-cd-foot-note">
                {nearest.setName} is your closest set — {nearest.remaining} to go.
              </span>
            )}
          </>
        )
      }
    >
      {isLoading && rows.length === 0 ? (
        <SkeletonRows count={4} />
      ) : rows.length === 0 ? (
        <EmptyNote>
          Set completion appears once you own singles from a set. Sealed product isn&apos;t
          counted — it has no set checklist.
        </EmptyNote>
      ) : (
        <ul className="cg-cd-completion-grid">
          {visible.map((row) => (
            <li key={row.setName} className="cg-cd-completion-item">
              <div className="cg-cd-completion-head">
                <span className="cg-cd-completion-name">
                  {setImages.get(row.setName)?.symbolUrl && (
                    <img
                      src={setImages.get(row.setName)!.symbolUrl}
                      alt=""
                      aria-hidden
                      className="db-set-symbol"
                    />
                  )}
                  {row.setName}
                </span>
                <span className="cg-cd-completion-pct">{Math.round(row.pct)}%</span>
              </div>
              <MeterBar pct={row.pct} tone="accent" size="lg" />
              <p className="cg-cd-completion-meta">
                <Link
                  to={buildSetCompletionPath(seriesBySet.get(row.setName), row.setName)}
                  className="cg-cd-completion-link"
                >
                  {row.owned} of {row.total} · {row.remaining} to go →
                </Link>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
