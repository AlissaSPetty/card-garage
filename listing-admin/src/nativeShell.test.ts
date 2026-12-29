import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ name: "web" }));
const browserOpen = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => platform.name,
    isNativePlatform: () => platform.name !== "web",
  },
}));
vi.mock("@capacitor/browser", () => ({ Browser: { open: browserOpen } }));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({})) } }));
vi.mock("@capacitor/splash-screen", () => ({ SplashScreen: { hide: vi.fn(async () => {}) } }));
const setStyle = vi.hoisted(() => vi.fn(async (_: { style: string }) => {}));
vi.mock("@capacitor/status-bar", () => ({
  StatusBar: { setStyle },
  Style: { Dark: "DARK", Light: "LIGHT" },
}));

import { externalUrlFor, initNativeShell } from "./nativeShell";
import { applyPrimaryColor } from "./primaryColor";
import { DEFAULT_PUBLIC_APP_URL } from "./nativePlatform";

beforeEach(() => {
  browserOpen.mockClear();
});

afterEach(() => {
  platform.name = "web";
  document.documentElement.className = "";
});

describe("externalUrlFor (native)", () => {
  beforeEach(() => {
    platform.name = "ios";
  });

  it("opens another origin in the in-app browser", () => {
    expect(externalUrlFor("https://www.ebay.com/itm/123", false)).toBe(
      "https://www.ebay.com/itm/123",
    );
  });

  it("leaves in-app routes alone", () => {
    expect(externalUrlFor("/card/abc", false)).toBeNull();
  });

  it("maps a same-origin new-window link to the public web app", () => {
    expect(externalUrlFor("/legal/TERMS_OF_SERVICE.md", true)).toBe(
      `${DEFAULT_PUBLIC_APP_URL}/legal/TERMS_OF_SERVICE.md`,
    );
  });

  it("does not hijack mailto: or tel:", () => {
    expect(externalUrlFor("mailto:hi@example.com", true)).toBeNull();
    expect(externalUrlFor("tel:+15555555555", false)).toBeNull();
  });
});

describe("initNativeShell", () => {
  it("does nothing on the web", () => {
    initNativeShell();
    expect(document.documentElement.classList.contains("cg-native")).toBe(false);
  });

  it("tags <html> and routes external link clicks to the in-app browser on iOS", () => {
    platform.name = "ios";
    initNativeShell();
    expect(document.documentElement.classList.contains("cg-native")).toBe(true);
    expect(document.documentElement.classList.contains("cg-native-ios")).toBe(true);

    const a = document.createElement("a");
    a.href = "https://www.ebay.com/itm/999";
    a.target = "_blank";
    a.textContent = "View on eBay";
    document.body.appendChild(a);
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(browserOpen).toHaveBeenCalledWith({ url: "https://www.ebay.com/itm/999" });

    expect(window.open("https://www.ebay.com/sch/foo", "_blank")).toBeNull();
    expect(browserOpen).toHaveBeenLastCalledWith({ url: "https://www.ebay.com/sch/foo" });
    a.remove();
  });

  it("keeps the status bar text readable on the colour block, and follows a change", async () => {
    platform.name = "ios";
    applyPrimaryColor("cobalt");
    initNativeShell();
    // Style.Dark is Capacitor's name for "dark background, light text".
    await vi.waitFor(() => expect(setStyle).toHaveBeenLastCalledWith({ style: "DARK" }));
    applyPrimaryColor("bubblegum");
    await vi.waitFor(() => expect(setStyle).toHaveBeenLastCalledWith({ style: "LIGHT" }));
    localStorage.clear();
  });
});
