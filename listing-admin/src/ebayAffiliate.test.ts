import { afterEach, describe, expect, it, vi } from "vitest";
import { ebayAffiliateUrl } from "./ebayAffiliate";

const native = vi.hoisted(() => ({ on: false }));
vi.mock("./nativePlatform", () => ({ isNativeApp: () => native.on }));
afterEach(() => {
  native.on = false;
});

describe("ebayAffiliateUrl", () => {
  it("adds our campaign and the place to a bare listing link", () => {
    expect(ebayAffiliateUrl("https://www.ebay.com/itm/123", "deals")).toBe(
      "https://www.ebay.com/itm/123?mkevt=1&mkcid=1&mkrid=711-53200-19255-0&campid=5339297039&toolid=10001&customid=deals",
    );
  });

  it("keeps what is already on the link, and replaces old tracking", () => {
    const url = new URL(
      ebayAffiliateUrl("https://www.ebay.com/itm/123?_skw=Sawk+049%2F086&amdata=enc%3AAQ%2Bx%3D&campid=999", "card"),
    );
    expect(url.searchParams.get("_skw")).toBe("Sawk 049/086");
    expect(url.searchParams.get("amdata")).toBe("enc:AQ+x=");
    expect(url.searchParams.getAll("campid")).toEqual(["5339297039"]);
  });

  it("leaves anything that isn't an ebay.com link alone", () => {
    for (const u of ["https://www.ebay.de/itm/1", "https://ebay.com.evil.test/itm/1", "not a url", ""]) {
      expect(ebayAffiliateUrl(u, "home")).toBe(u);
    }
  });

  it("adds no tracking in the iPhone app", () => {
    native.on = true;
    expect(ebayAffiliateUrl("https://www.ebay.com/itm/123", "home")).toBe("https://www.ebay.com/itm/123");
  });
});
