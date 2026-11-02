import { afterEach, describe, expect, it, vi } from "vitest";

const platform = vi.hoisted(() => ({ name: "web" }));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    getPlatform: () => platform.name,
    isNativePlatform: () => platform.name !== "web",
  },
}));

import {
  DEFAULT_PUBLIC_APP_URL,
  appPlatform,
  isNativeApp,
  isNativeIOS,
  publicAppOrigin,
  purchasesAllowed,
} from "./nativePlatform";

afterEach(() => {
  platform.name = "web";
  vi.unstubAllEnvs();
});

describe("platform detection", () => {
  it("reports the web outside a native shell", () => {
    expect(appPlatform()).toBe("web");
    expect(isNativeApp()).toBe(false);
    expect(isNativeIOS()).toBe(false);
  });

  it("reports iOS inside the Capacitor iOS shell", () => {
    platform.name = "ios";
    expect(appPlatform()).toBe("ios");
    expect(isNativeApp()).toBe(true);
    expect(isNativeIOS()).toBe(true);
  });

  it("treats an unknown platform string as the web", () => {
    platform.name = "electron";
    expect(appPlatform()).toBe("web");
  });

  it("does not call Android iOS", () => {
    platform.name = "android";
    expect(isNativeApp()).toBe(true);
    expect(isNativeIOS()).toBe(false);
  });
});

describe("purchasesAllowed (App Store 3.1.1)", () => {
  it("allows purchase UI on the web", () => {
    expect(purchasesAllowed()).toBe(true);
  });

  it("hides purchase UI on iOS", () => {
    platform.name = "ios";
    expect(purchasesAllowed()).toBe(false);
  });
});

describe("publicAppOrigin", () => {
  it("is the current origin on the web", () => {
    expect(publicAppOrigin()).toBe(window.location.origin);
  });

  it("never returns the capacitor:// origin on native — falls back to production", () => {
    platform.name = "ios";
    vi.stubEnv("VITE_PUBLIC_APP_URL", "");
    expect(publicAppOrigin()).toBe(DEFAULT_PUBLIC_APP_URL);
  });

  it("uses VITE_PUBLIC_APP_URL on native, trailing slash stripped", () => {
    platform.name = "ios";
    vi.stubEnv("VITE_PUBLIC_APP_URL", "https://app.example.com/");
    expect(publicAppOrigin()).toBe("https://app.example.com");
  });

  it("refuses a non-https VITE_PUBLIC_APP_URL on native", () => {
    platform.name = "ios";
    vi.stubEnv("VITE_PUBLIC_APP_URL", "capacitor://localhost");
    expect(publicAppOrigin()).toBe(DEFAULT_PUBLIC_APP_URL);
  });
});
