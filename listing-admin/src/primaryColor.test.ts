/**
 * The six colours: tokens.css, primaryColor.ts and the inline script in
 * index.html must agree, and every text pair must reach AA (4.5) in light and
 * dark. The contrast half resolves the real tokens.css, cascade and var()s
 * included, so a hand edit there fails here.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  applyPrimaryColor,
  DEFAULT_PRIMARY_COLOR,
  getPrimaryColor,
  initPrimaryColor,
  PRIMARY_COLOR_STORAGE_KEY,
  PRIMARY_COLORS,
  primaryHasLightInk,
  usePrimaryColor,
  type PrimaryColor,
} from "./primaryColor";

const css = readFileSync(resolve(__dirname, "ui/tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const html = readFileSync(resolve(__dirname, "../index.html"), "utf8");

const THEME_STORAGE_KEY = "listing-admin-theme"; // theme.ts

type Theme = "light" | "dark";
type Where = "page" | "block" | "surface";

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({
  selectors: sel.split(",").map((s) => s.trim()),
  decls: [...body.matchAll(/(--cx-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()] as const),
}));

/** Custom properties that end up on <html>, or on a block or surface inside it. */
function tokens(primary: PrimaryColor, theme: Theme, where: Where): (name: string) => string {
  const layer = (suffix: "" | ".cx-on-block" | ".cx-surface") => {
    const won = new Map<string, { value: string; weight: number }>();
    for (const { selectors, decls } of rules) {
      for (const selector of selectors) {
        const m = /^(html)?(:root)?((?:\[[^\]]+\])*)\s*(\.cx-[\w-]+)?$/.exec(selector);
        if (!m || (m[4] ?? "") !== suffix) continue;
        const attrs = [...m[3].matchAll(/\[data-(\w+)="(\w+)"\]/g)];
        if (!attrs.every(([, k, v]) => v === (k === "theme" ? theme : primary))) continue;
        const weight = (m[1] ? 1 : 0) + 10 * (attrs.length + (m[2] ? 1 : 0) + (m[4] ? 1 : 0));
        for (const [name, value] of decls) {
          if (weight >= (won.get(name)?.weight ?? -1)) won.set(name, { value, weight });
        }
      }
    }
    return won;
  };
  const root = layer("");
  const own = where === "page" ? root : layer(where === "block" ? ".cx-on-block" : ".cx-surface");
  // A var() resolves on the element that declares it.
  const resolveIn = (name: string, scope: typeof root): string => {
    const hit = scope.get(name) ?? root.get(name);
    if (!hit) throw new Error(`${name} is not set`);
    const ref = /^var\((--[\w-]+)\)$/.exec(hit.value);
    return ref ? resolveIn(ref[1], scope.has(name) ? scope : root) : hit.value;
  };
  return (name) => resolveIn(name, own);
}

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`not a colour: ${hex}`);
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAGE_PAIRS = [
  ...["--cx-ink", "--cx-muted", "--cx-link", "--cx-up", "--cx-danger"].flatMap((fg) =>
    ["--cx-bg", "--cx-raised", "--cx-tint"].map((bg) => [fg, bg]),
  ),
  ["--cx-ink", "--cx-track"],
  ["--cx-on-fill", "--cx-fill"],
];
const BLOCK_PAIRS = [
  ["--cx-ink", "--cx-block"],
  ["--cx-muted", "--cx-block"],
  ["--cx-ink", "--cx-block-inset"],
  ["--cx-muted", "--cx-block-inset"],
  ["--cx-ink", "--cx-block-pill"],
  ["--cx-link", "--cx-block"],
  ["--cx-up", "--cx-block"],
  ["--cx-danger", "--cx-block"],
  ["--cx-btn-ink", "--cx-btn"],
  ["--cx-on-fill", "--cx-fill"],
];

const cases = PRIMARY_COLORS.flatMap(({ id }) =>
  (["light", "dark"] as const).map((theme) => [id, theme] as const),
);

describe("contrast (WCAG AA)", () => {
  it.each(cases)("%s, %s", (id, theme) => {
    const low: string[] = [];
    const check = (where: Where, pairs: string[][]) => {
      const get = tokens(id, theme, where);
      for (const [fg, bg] of pairs) {
        const ratio = contrast(get(fg), get(bg));
        if (ratio < 4.5) low.push(`${where}: ${fg} on ${bg} is ${ratio.toFixed(2)}`);
      }
    };
    check("page", PAGE_PAIRS);
    check("surface", PAGE_PAIRS);
    check("block", BLOCK_PAIRS);
    // The focus ring is not text: 3:1 is the bar.
    for (const [where, bg] of [["page", "--cx-bg"], ["block", "--cx-block"]] as const) {
      const get = tokens(id, theme, where);
      expect(contrast(get("--cx-focus"), get(bg))).toBeGreaterThanOrEqual(3);
    }
    expect(low).toEqual([]);
  });
});

describe("one palette in three places", () => {
  it.each(PRIMARY_COLORS.map((c) => [c.id, c] as const))("%s matches tokens.css", (id, c) => {
    const get = tokens(id, "light", "page");
    expect(get("--cx-block")).toBe(c.block);
    expect(get("--cx-on-block")).toBe(c.onBlock);
  });

  function boot(stored: Record<string, string>) {
    localStorage.clear();
    for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
    document.head.innerHTML = '<meta name="theme-color" content="" />';
    const script = /<script>([\s\S]*?data\w*[\s\S]*?)<\/script>/.exec(html);
    if (!script) throw new Error("no inline script in index.html");
    new Function(script[1])();
    const { theme, primary } = document.documentElement.dataset;
    return {
      theme,
      primary,
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    };
  }

  it.each(PRIMARY_COLORS.map((c) => [c.id, c.block]))("index.html paints a stored %s", (id, block) => {
    expect(boot({ [PRIMARY_COLOR_STORAGE_KEY]: id, [THEME_STORAGE_KEY]: "dark" })).toMatchObject({
      primary: id,
      theme: "dark",
      meta: block,
    });
  });

  it.each(["", "chartreuse", "constructor"])("index.html ignores a bad stored value (%s)", (bad) => {
    expect(boot({ [PRIMARY_COLOR_STORAGE_KEY]: bad }).primary).toBe(DEFAULT_PRIMARY_COLOR);
  });
});

describe("storage and events", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.primary;
  });

  it("starts on the default without storing it", () => {
    expect(initPrimaryColor()).toBe("cobalt");
    expect(document.documentElement.dataset.primary).toBe("cobalt");
    expect(localStorage.getItem(PRIMARY_COLOR_STORAGE_KEY)).toBeNull();
  });

  it("applies, stores and tells every hook, in this tab and from another", () => {
    initPrimaryColor();
    const a = renderHook(() => usePrimaryColor());
    const b = renderHook(() => usePrimaryColor());
    act(() => a.result.current[1]("aqua"));
    expect(localStorage.getItem(PRIMARY_COLOR_STORAGE_KEY)).toBe("aqua");
    expect([a.result.current[0], b.result.current[0]]).toEqual(["aqua", "aqua"]);
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: PRIMARY_COLOR_STORAGE_KEY, newValue: "violet" }),
      );
    });
    expect(b.result.current[0]).toBe("violet");
    expect(getPrimaryColor()).toBe("violet");
  });

  it("still paints when storage is blocked", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    applyPrimaryColor("raspberry");
    expect(getPrimaryColor()).toBe("raspberry");
    spy.mockRestore();
  });

  it("knows which blocks take white text", () => {
    expect(PRIMARY_COLORS.filter((c) => primaryHasLightInk(c.id)).map((c) => c.id)).toEqual([
      "cobalt",
      "violet",
      "raspberry",
    ]);
  });
});
