import { useEffect, useId, useState, type ReactNode } from "react";
import { SEALED_CATEGORY_CHIPS, type SealedHotTab } from "./catalogFilters";
import { setDisplayName } from "./setKinds";
import type { SeriesGroup } from "./seriesGroups";
import { Btn, Chip, ChipRow, Field, IconSets, Segmented, Select, Sheet } from "./ui";
import "./sets.css";

/** Plain data, so it can live in the URL. Empty strings and lists mean "no filter". */
export type CatalogFilters = {
  show: "all" | "cards" | "boxes";
  /** Series group key ("me", "sv", "mc"). */
  series: string;
  cardSet: string;
  /** Kind of box, from the sealed catalog's own categories. */
  boxType: SealedHotTab;
  rarity: string[];
  cardNumber: string;
  owned: "all" | "have" | "missing";
  trend: "any" | "up" | "down";
};

export const NO_FILTERS: CatalogFilters = {
  show: "all",
  series: "",
  cardSet: "",
  boxType: "all",
  rarity: [],
  cardNumber: "",
  owned: "all",
  trend: "any",
};

export type FilterSection = keyof CatalogFilters;

/** What the pickers can offer. `useSetsDirectory()` gives `series` and `sets`. */
export type FilterOptions = {
  series?: readonly SeriesGroup[];
  sets?: readonly { cardSet: string; seriesKey: string }[];
  rarities?: readonly { rarity: string; cardCount: number }[];
};

const CARD_ONLY: readonly FilterSection[] = ["rarity", "cardNumber", "trend"];

/** Sections that apply to what is being shown: no rarity for boxes, no box type for cards. */
export function visibleSections(
  sections: readonly FilterSection[],
  show: CatalogFilters["show"],
): FilterSection[] {
  return sections.filter((s) =>
    s === "boxType" ? show === "boxes" : !(show === "boxes" && CARD_ONLY.includes(s)),
  );
}

/** How many of `sections` are on. Each rarity counts on its own, like the chips. */
export function countFilters(f: CatalogFilters, sections: readonly FilterSection[]): number {
  return visibleSections(sections, f.show).reduce((n, s) => {
    if (s === "rarity") return n + f.rarity.length;
    if (s === "cardNumber") return n + (f.cardNumber.trim() ? 1 : 0);
    return n + (f[s] !== NO_FILTERS[s] ? 1 : 0);
  }, 0);
}

export type FilterChip = { key: string; label: string; next: CatalogFilters };

/** The filters that are on, as removable chips. `next` is the filters without that one. */
export function filterChips(
  f: CatalogFilters,
  sections: readonly FilterSection[],
  options: FilterOptions = {},
): FilterChip[] {
  const has = (s: FilterSection) => visibleSections(sections, f.show).includes(s);
  const out: FilterChip[] = [];
  if (has("series") && f.series) {
    const label = options.series?.find((g) => g.groupKey === f.series)?.displayName ?? f.series;
    out.push({ key: "series", label, next: { ...f, series: "" } });
  }
  if (has("cardSet") && f.cardSet) {
    out.push({ key: "cardSet", label: setDisplayName(f.cardSet), next: { ...f, cardSet: "" } });
  }
  if (has("boxType") && f.boxType !== "all") {
    const label = SEALED_CATEGORY_CHIPS.find((c) => c.key === f.boxType)?.title ?? f.boxType;
    out.push({ key: "boxType", label, next: { ...f, boxType: "all" } });
  }
  if (has("rarity")) {
    for (const r of f.rarity) {
      out.push({ key: `rarity:${r}`, label: r, next: { ...f, rarity: f.rarity.filter((x) => x !== r) } });
    }
  }
  if (has("cardNumber") && f.cardNumber.trim()) {
    out.push({ key: "cardNumber", label: `Number ${f.cardNumber.trim()}`, next: { ...f, cardNumber: "" } });
  }
  if (has("owned") && f.owned !== "all") {
    out.push({ key: "owned", label: f.owned === "have" ? "Have" : "Missing", next: { ...f, owned: "all" } });
  }
  if (has("trend") && f.trend !== "any") {
    out.push({
      key: "trend",
      label: f.trend === "up" ? "Going up" : "Going down",
      next: { ...f, trend: "any" },
    });
  }
  return out;
}

/** Applied filters under the Filters button. Renders nothing when none are on. */
export function FilterChips({
  value,
  onChange,
  sections,
  options,
}: {
  value: CatalogFilters;
  onChange: (next: CatalogFilters) => void;
  sections: readonly FilterSection[];
  options?: FilterOptions;
}) {
  const chips = filterChips(value, sections, options);
  if (chips.length === 0) return null;
  return (
    <ChipRow label="Filters that are on">
      {chips.map((c) => (
        <Chip key={c.key} onRemove={() => onChange(c.next)} removeLabel={`Remove ${c.label}`}>
          {c.label}
        </Chip>
      ))}
    </ChipRow>
  );
}

/** "27 cards", "About 28,000 cards" (big totals are the database's estimate). */
export function countLabel(n: number, one: string, many = `${one}s`): string {
  if (n > 1000) return `About ${(Math.round(n / 1000) * 1000).toLocaleString("en-US")} ${many}`;
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

function showLabel(count: number | null | undefined, show: CatalogFilters["show"]): string {
  const [one, many] =
    show === "cards" ? ["card", "cards"] : show === "boxes" ? ["box", "boxes"] : ["result", "results"];
  // Above a page of results the total is only the database's guess, and it can be thousands out.
  if (count == null || count > 1000) return `Show ${many}`;
  if (count === 0) return `No ${many} match`;
  return `Show ${countLabel(count, one, many)}`;
}

/**
 * The one filter sheet, for cards and boxes, used by Sets, Every card, Boxes and Search.
 * Changes apply straight away, so the page behind can count; the button only closes.
 * `sections` picks what is offered; card-only parts hide themselves while boxes are shown.
 */
export function FilterSheet({
  open,
  onClose,
  value,
  onChange,
  onClear,
  sections,
  options = {},
  count,
}: {
  open: boolean;
  onClose: () => void;
  value: CatalogFilters;
  onChange: (next: CatalogFilters) => void;
  /** Defaults to turning off every one of `sections` except `show`. */
  onClear?: () => void;
  sections: readonly FilterSection[];
  options?: FilterOptions;
  /** For "Show 27 cards". null while it is still counting. */
  count?: number | null;
}) {
  const set = (patch: Partial<CatalogFilters>) => onChange({ ...value, ...patch });
  const visible = visibleSections(sections, value.show);
  const clear =
    onClear ??
    (() => {
      const off: Partial<CatalogFilters> = {};
      for (const s of sections) if (s !== "show") Object.assign(off, { [s]: NO_FILTERS[s] });
      set(off);
    });
  const on = countFilters(value, sections.filter((s) => s !== "show")) > 0;

  const body: Record<FilterSection, () => ReactNode> = {
    show: () => (
      <Group key="show" label="Show">
        <Segmented
          label="Show"
          value={value.show}
          onChange={(show) => set({ show })}
          options={[
            { value: "all", label: "Everything" },
            { value: "cards", label: "Cards" },
            { value: "boxes", label: "Boxes" },
          ]}
        />
      </Group>
    ),
    boxType: () => (
      <Group key="boxType" label="Type">
        <ChipRow label="Type">
          {SEALED_CATEGORY_CHIPS.map((c) => (
            <Chip
              key={c.key}
              pressed={value.boxType === c.key}
              onClick={() => set({ boxType: value.boxType === c.key ? "all" : c.key })}
            >
              {c.title}
            </Chip>
          ))}
        </ChipRow>
      </Group>
    ),
    series: () => (
      <SeriesPicker
        key="series"
        groups={options.series ?? []}
        value={value.series}
        onChange={(series) => set({ series, cardSet: "" })}
      />
    ),
    cardSet: () => (
      <SetPicker
        key="cardSet"
        sets={options.sets ?? []}
        series={value.series}
        value={value.cardSet}
        onChange={(cardSet) => set({ cardSet })}
      />
    ),
    rarity: () => (
      <RarityPicker
        key="rarity"
        options={options.rarities ?? []}
        value={value.rarity}
        onChange={(rarity) => set({ rarity })}
      />
    ),
    cardNumber: () => (
      <NumberField key="cardNumber" value={value.cardNumber} onChange={(cardNumber) => set({ cardNumber })} />
    ),
    owned: () => (
      <Group key="owned" label="In your collection">
        <Segmented
          label="In your collection"
          value={value.owned}
          onChange={(owned) => set({ owned })}
          options={[
            { value: "all", label: "All" },
            { value: "have", label: "Have" },
            { value: "missing", label: "Missing" },
          ]}
        />
      </Group>
    ),
    trend: () => (
      <Group key="trend" label="Price today">
        <Segmented
          label="Price today"
          value={value.trend}
          onChange={(trend) => set({ trend })}
          options={[
            { value: "any", label: "Any" },
            { value: "up", label: "Going up" },
            { value: "down", label: "Going down" },
          ]}
        />
      </Group>
    ),
  };
  const order: FilterSection[] = [
    "show", "boxType", "series", "cardSet", "rarity", "cardNumber", "owned", "trend",
  ];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Filters"
      right={
        on ? (
          <button type="button" className="cx-link cx-head-link" onClick={clear}>
            Clear all
          </button>
        ) : undefined
      }
    >
      {order.filter((s) => visible.includes(s)).map((s) => body[s]())}
      <div className="hs-sheet-foot">
        <Btn block onClick={onClose}>
          {showLabel(count, value.show)}
        </Btn>
      </div>
    </Sheet>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="hs-filter">
      <h3 className="hs-filter-label">{label}</h3>
      {children}
    </div>
  );
}

const NEWEST_SERIES = 3;

/** The three newest eras, then "Older sets" and "Promos and specials", which open up. */
function SeriesPicker({
  groups,
  value,
  onChange,
}: {
  groups: readonly SeriesGroup[];
  value: string;
  onChange: (next: string) => void;
}) {
  const main = groups.filter((g) => g.tier === "main");
  const newest = main.slice(0, NEWEST_SERIES);
  const more = {
    older: main.slice(NEWEST_SERIES),
    promos: groups.filter((g) => g.tier === "secondary"),
  };
  const [opened, setOpened] = useState<keyof typeof more | null>(null);
  if (groups.length === 0) return null;
  const holds = (k: keyof typeof more) => more[k].some((g) => g.groupKey === value);
  const shown = opened ?? (holds("older") ? "older" : holds("promos") ? "promos" : null);
  const chip = (g: SeriesGroup) => (
    <Chip
      key={g.groupKey}
      pressed={g.groupKey === value}
      onClick={() => onChange(g.groupKey === value ? "" : g.groupKey)}
    >
      {g.displayName}
    </Chip>
  );
  const opener = (k: keyof typeof more, label: string) =>
    more[k].length > 0 && (
      <button
        type="button"
        className="cx-chip"
        aria-expanded={shown === k}
        aria-pressed={holds(k)}
        onClick={() => {
          if (holds(k)) onChange("");
          setOpened(shown === k ? null : k);
        }}
      >
        {label}
      </button>
    );
  return (
    <Group label="Series">
      <ChipRow label="Series">
        {newest.map(chip)}
        {opener("older", "Older sets")}
        {opener("promos", "Promos and specials")}
      </ChipRow>
      {shown && (
        <div className="hs-filter-more">
          <ChipRow label={shown === "older" ? "Older sets" : "Promos and specials"}>
            {more[shown].map(chip)}
          </ChipRow>
        </div>
      )}
    </Group>
  );
}

/** The phone's own picker: 200 names scroll better there than in anything we could draw. */
export function SetPicker({
  sets,
  series,
  value,
  onChange,
}: {
  sets: NonNullable<FilterOptions["sets"]>;
  series: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const id = useId();
  const list = series ? sets.filter((s) => s.seriesKey === series) : sets;
  const known = !value || list.some((s) => s.cardSet === value);
  return (
    <div className="cx-field">
      <label className="cx-field-label" htmlFor={id}>
        Set
      </label>
      <div className="cx-field-box">
        <IconSets size={22} />
        <Select id={id} className="hs-select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Any set</option>
          {!known && <option value={value}>{setDisplayName(value)}</option>}
          {list.map((s) => (
            <option key={s.cardSet} value={s.cardSet}>
              {setDisplayName(s.cardSet)}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/** Rarest first, the way people hunt. Anything not here follows, most common first. */
const RARITY_ORDER = [
  "Special Illustration Rare",
  "Illustration Rare",
  "Ultra Rare",
  "Rare",
  "Uncommon",
  "Common",
];

function RarityPicker({
  options,
  value,
  onChange,
}: {
  options: NonNullable<FilterOptions["rarities"]>;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [all, setAll] = useState(false);
  if (options.length === 0) return null;
  const names = options.map((o) => o.rarity);
  const first = RARITY_ORDER.filter((r) => names.includes(r));
  const rest = names.filter((r) => !first.includes(r));
  const shown = all ? [...first, ...rest] : [...first, ...rest.filter((r) => value.includes(r))];
  const hidden = first.length + rest.length - shown.length;
  return (
    <Group label="Rarity">
      <ChipRow label="Rarity">
        {shown.map((r) => (
          <Chip
            key={r}
            pressed={value.includes(r)}
            onClick={() => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r])}
          >
            {r}
          </Chip>
        ))}
        {hidden > 0 && (
          <button type="button" className="cx-link hs-filter-all" onClick={() => setAll(true)}>
            {hidden} more
          </button>
        )}
      </ChipRow>
    </Group>
  );
}

const NUMBER_DELAY_MS = 300;

/** Waits for a pause in typing, so each digit is not its own search. */
function NumberField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onChange(text), NUMBER_DELAY_MS);
    return () => clearTimeout(t);
    // Only typing restarts the wait; a new `onChange` each render must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <Field
      label="Card number"
      placeholder="Like 4 or 102/88"
      autoComplete="off"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onChange(text)}
    />
  );
}
