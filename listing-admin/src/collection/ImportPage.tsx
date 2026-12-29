import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { collectionKeyPart, useActiveCollection } from "../activeCollection";
import { collectionWriteGate } from "../collectionWriteGate";
import { importCollectionRows } from "../csvImport/importCollectionRows";
import { matchSealedCsvRow, matchSinglesCsvRow } from "../csvImport/matchCsvRowToCard";
import { parseMixedCsvRows, singlesCsvTemplate } from "../csvImport/parseCollectionCsv";
import { tcgcsvPricesForFinish, tcgPrimaryCents } from "../catalogTile";
import { stripTrailingCardNumber } from "../catalogTile";
import { setDisplayName } from "../setKinds";
import { userCollectionQueryKey } from "../useCollection";
import { useCollectionCapabilities } from "../useCollectionCapabilities";
import { useIsOperator } from "../useIsOperator";
import { useSubscriptionTier } from "../useSubscriptionTier";
import {
  BackTrail,
  BoxTile,
  Btn,
  CardTile,
  Checkbox,
  Hero,
  IconUpload,
  ListRow,
  Meter,
  Note,
  Page,
  SectionHead,
  Sheet,
  TileGrid,
  formatMoney,
} from "../ui";
import { countCopies, countSentence, plural } from "./collectionView";
import { saveCsv } from "./saveCsv";
import {
  applyImportErrors,
  matchFailed,
  needsHelp,
  pickedCard,
  problemWords,
  ready,
  rowSummary,
  toImportRow,
  type ImportRow,
} from "./importRows";
import "./collection.css";

type Step = "pick" | "matching" | "review" | "saving" | "done";

/** Cards and boxes from one CSV file: pick it, check the matches, add them. */
export default function ImportPage({ session }: { session: Session }) {
  const userId = session.user.id;
  const qc = useQueryClient();
  const active = useActiveCollection(userId);
  const { tier } = useSubscriptionTier(userId);
  const { isOperator } = useIsOperator(userId);
  const caps = useCollectionCapabilities(active.collection, tier, isOperator);
  const gate = collectionWriteGate(caps, caps.canImport, active.collection?.name);
  // The server refuses purchase rows in a shared binder, so say it before anyone
  // sorts out a long file. Unknown membership is let through, as everywhere.
  const inBinder = active.collection != null && !active.isPersonal;
  const blocked = gate.blocked || inBinder;

  const [step, setStep] = useState<Step>("pick");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [fileError, setFileError] = useState<string | null>(null);
  const [asking, setAsking] = useState(0);
  const [seeAll, setSeeAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // A file picked while another is still being matched wins.
  const run = useRef(0);

  const patch = (index: number, next: Partial<ImportRow>) =>
    setRows((all) => all.map((r) => (r.index === index ? { ...r, ...next } : r)));

  async function readFile(file: File) {
    const mine = ++run.current;
    setFileError(null);
    let parsed: ImportRow[];
    try {
      parsed = parseMixedCsvRows(await file.text()).map(toImportRow);
    } catch {
      parsed = [];
    }
    if (mine !== run.current) return;
    if (parsed.length === 0) {
      setFileError("We couldn’t find any rows in that file. Is it saved as a CSV?");
      return;
    }
    setStep("matching");
    setProgress({ done: 0, total: parsed.length });
    const matched: ImportRow[] = [];
    for (const row of parsed) {
      if (row.parseError) matched.push(row);
      else {
        try {
          const match =
            row.kind === "box"
              ? await matchSealedCsvRow({ name: row.name })
              : await matchSinglesCsvRow({ name: row.name, set: row.set, cardNumber: row.cardNumber });
          matched.push({ ...row, match, included: match.status !== "not_found" });
        } catch {
          matched.push(matchFailed(row));
        }
      }
      if (mine !== run.current) return;
      setProgress({ done: matched.length, total: parsed.length });
    }
    setRows(matched);
    setAsking(0);
    setSeeAll(false);
    setStep("review");
  }

  async function save() {
    if (blocked) return;
    // Kept as it was at the tap: results come back by position in this list.
    const batch = rows.filter(ready);
    if (batch.length === 0) return;
    setStep("saving");
    setProgress({ done: 0, total: batch.length });
    const outcome = await importCollectionRows(
      userId,
      batch.map((r) => ({
        cardId: pickedCard(r)!.id,
        cardType: r.kind === "box" ? "Normal" : (r.finish as string),
        quantity: r.quantity!,
        priceCents: r.priceCents === "invalid" ? null : r.priceCents,
        acquiredAt: r.acquiredAt,
      })),
      { onProgress: (done, total) => setProgress({ done, total }), target: active },
    );
    // Saved rows are marked, so trying again can never add them twice.
    setRows((all) => applyImportErrors(all, batch, outcome.errors));
    setStep("done");
    void qc.invalidateQueries({ queryKey: userCollectionQueryKey(userId, active.collectionId) });
    void qc.invalidateQueries({
      queryKey: ["portfolio-valuation-lots", userId, collectionKeyPart(active.collectionId)],
    });
  }

  useEffect(() => {
    if (step !== "saving") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [step]);

  const startOver = () => {
    run.current++;
    setRows([]);
    setFileError(null);
    setStep("pick");
  };

  const trail = <BackTrail crumbs={[{ label: "Collection", to: "/collection" }]} />;
  const picker = (label: string, variant: "primary" | "outline") => (
    <>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="cx-sr"
        tabIndex={-1}
        aria-label="CSV file"
        disabled={blocked}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so the same file can be picked again after a fix.
          e.target.value = "";
          if (file) void readFile(file);
        }}
      />
      <Btn
        block
        variant={variant}
        icon={<IconUpload size={22} />}
        disabled={blocked}
        onClick={() => input.current?.click()}
      >
        {label}
      </Btn>
    </>
  );

  if (step === "matching" || step === "saving") {
    const saving = step === "saving";
    const meter = (
      <div className="co-gap" role="status">
        <Meter
          value={progress.done}
          max={progress.total}
          label={saving ? "Rows added" : "Rows checked"}
          left={`${progress.done} of ${plural(progress.total, "row")}`}
        />
      </div>
    );
    return (
      <Page
        narrow
        hero={
          <Hero
            narrow
            trail={trail}
            title={saving ? "Adding your cards" : "Finding your cards"}
            sub={saving ? undefined : "This takes a moment for a long file."}
          >
            {!saving && meter}
          </Hero>
        }
      >
        {/* Leaving halfway loses track of which rows were added. */}
        <Sheet open={saving} canClose={false} onClose={() => {}} title="Adding your cards" sub="Keep this page open.">
          {meter}
        </Sheet>
      </Page>
    );
  }

  if (step === "review") {
    const help = rows.filter(needsHelp);
    const readyRows = rows.filter((r) => pickedCard(r) && !r.parseError);
    const missing = rows.filter((r) => r.parseError || r.match?.status === "not_found");
    const count = rows.filter(ready).length;
    const undecided = help.filter((r) => !r.manualCardId && !r.skipped).length;
    const current = help[Math.min(asking, help.length - 1)];
    const next = help[(asking + 1) % Math.max(1, help.length)];
    return (
      <Page
        narrow
        hero={
          <Hero
            narrow
            trail={trail}
            title={`${plural(rows.length, "row")} found`}
            sub={[
              `${count} ready`,
              undecided > 0 ? `${undecided} ${undecided === 1 ? "needs" : "need"} your help` : null,
              missing.length > 0 ? `${missing.length} not found` : null,
            ]
              .filter(Boolean)
              .join(", ")}
          >
            <Btn block className="co-gap" disabled={count === 0 || blocked} onClick={() => void save()}>
              Add {count} to {active.collection?.name ?? "My Collection"}
            </Btn>
          </Hero>
        }
      >
        {current && (
          <section>
            <SectionHead title="Which one is it?" sub={rowSummary(current)} />
            <TileGrid>
              {(current.match?.status === "ambiguous" ? current.match.candidates : []).map((c) => {
                const Tile = current.kind === "box" ? BoxTile : CardTile;
                return (
                  <div key={c.id} className="co-pick">
                    <Tile
                      name={stripTrailingCardNumber(c.name, c.card_number)}
                      imageUrl={c.image_url}
                      seed={c.id}
                      owned={current.manualCardId === c.id}
                      sub={[c.card_set && setDisplayName(c.card_set), c.card_number].filter(Boolean).join(", ")}
                    />
                    <button
                      type="button"
                      className="co-pick-btn"
                      aria-pressed={current.manualCardId === c.id}
                      aria-label={`Pick ${[stripTrailingCardNumber(c.name, c.card_number), c.card_set && setDisplayName(c.card_set), c.card_number].filter(Boolean).join(", ")}`}
                      onClick={() => patch(current.index, { manualCardId: c.id, included: true, skipped: false })}
                    />
                  </div>
                );
              })}
              <button
                type="button"
                className="co-skip"
                aria-pressed={current.skipped}
                onClick={() => {
                  patch(current.index, { manualCardId: null, included: false, skipped: true });
                }}
              >
                {current.skipped ? "Skipped" : "Skip it"}
              </button>
            </TileGrid>
            {help.length > 1 && next && (
              <Btn variant="quiet" block onClick={() => setAsking((asking + 1) % help.length)}>
                Next: row {next.fileRow}
              </Btn>
            )}
          </section>
        )}
        {missing.length > 0 && (
          <section>
            <SectionHead title="Not found" />
            {missing.map((r) => (
              <ListRow key={r.index} title={r.name || "No name"} sub={`Row ${r.fileRow}. ${problemWords(r)}`} />
            ))}
          </section>
        )}
        {readyRows.length > 0 && (
          <section>
            <SectionHead
              title="Ready"
              sub="Untick anything you want to leave out"
              right={
                readyRows.length > 5 ? (
                  <button type="button" className="cx-link" aria-expanded={seeAll} onClick={() => setSeeAll(!seeAll)}>
                    {seeAll ? "Show less" : `See all ${readyRows.length}`}
                  </button>
                ) : undefined
              }
            />
            {(seeAll ? readyRows : readyRows.slice(0, 5)).map((r) => (
              <div key={r.index} className="co-ready">
                <Checkbox checked={r.included} onChange={(included) => patch(r.index, { included })}>
                  <b>{stripTrailingCardNumber(pickedCard(r)!.name, pickedCard(r)!.card_number)}</b>
                  <span className="co-line co-quiet">
                    {[
                      r.finish,
                      pickedCard(r)!.card_set && setDisplayName(pickedCard(r)!.card_set!),
                      pickedCard(r)!.card_number,
                      typeof r.priceCents === "number" ? `paid ${formatMoney(r.priceCents)}` : null,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </Checkbox>
                <b>×{r.quantity}</b>
              </div>
            ))}
          </section>
        )}
        <Btn variant="quiet" block className="co-gap" onClick={startOver}>
          Pick a different file
        </Btn>
      </Page>
    );
  }

  if (step === "done") {
    const added = rows.filter((r) => r.imported);
    const left = rows.filter((r) => !r.imported);
    const failed = left.filter((r) => r.importError);
    const copies = countCopies(added.map((r) => ({ isSealed: r.kind === "box", quantity: r.quantity ?? 0 })));
    const values = added.map((r) => {
      const c = pickedCard(r)!;
      const price = r.finish ? tcgcsvPricesForFinish(c.tcgplayer_prices_by_finish, r.finish) : null;
      const each = price ? tcgPrimaryCents(price) : (c.tcgplayer_price_cents ?? null);
      return each == null ? 0 : each * (r.quantity ?? 0);
    });
    const worth = values.reduce((s, v) => s + v, 0);
    return (
      <Page
        narrow
        hero={
          <Hero
            narrow
            trail={trail}
            title={added.length > 0 ? `${plural(added.length, "row")} added` : "Nothing was added"}
            sub={
              added.length > 0
                ? `${countSentence(copies)}${worth > 0 ? `, worth about ${formatMoney(worth)}` : ""}`
                : undefined
            }
          >
            <Btn block className="co-gap" to="/collection">
              See your collection
            </Btn>
          </Hero>
        }
      >
        {left.length > 0 && (
          <section>
            <SectionHead
              title="Not added"
              sub={`${plural(left.length, "row")}. Fix them in your file, or add them by hand.`}
              right={
                failed.length > 0 ? (
                  <button type="button" className="cx-link" onClick={() => void save()}>
                    Try again
                  </button>
                ) : undefined
              }
            />
            {left.map((r) => (
              <ListRow key={r.index} title={r.name || "No name"} sub={problemWords(r)} right={`Row ${r.fileRow}`} />
            ))}
          </section>
        )}
        <Btn variant="outline" block className="co-gap" onClick={startOver}>
          Import another file
        </Btn>
      </Page>
    );
  }

  return (
    <Page
      narrow
      hero={
        <Hero narrow trail={trail} title="Bring in your cards" sub="Import a spreadsheet saved as a CSV file">
          <div className="co-gap">{picker("Choose a file", "primary")}</div>
          {fileError && (
            <p className="cx-error" role="alert">
              {fileError}
            </p>
          )}
        </Hero>
      }
    >
      {blocked && (
        <Note role="status">
          {gate.note ??
            "Spreadsheets go into My Collection for now. Switch to it at the top of the page, then come back."}
        </Note>
      )}
      <SectionHead title="What to include" />
      <ListRow title="Name" sub="Needed" />
      <ListRow title="Set and card number" sub="Needed for cards. Leave them blank for a box or pack" />
      <ListRow title="Version" sub="Normal, Holo or Reverse Holo. Leave it blank for a box or pack" />
      <ListRow title="Quantity" sub="We’ll use 1 if it’s blank" />
      <ListRow title="Price paid and date" sub="Optional. Write the date like 2025-03-31" />
      <p className="co-foot">
        Name your columns name, set, card_number, finish, quantity, price_paid and date_acquired. The blank file
        already has them.
      </p>
      <Btn
        variant="outline"
        block
        className="co-gap"
        onClick={() => void saveCsv(singlesCsvTemplate(), "card-garage-import.csv")}
      >
        Download a blank file
      </Btn>
    </Page>
  );
}
