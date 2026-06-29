import { parseFindingSoldBody } from "../../supabase/functions/_shared/listing/finding_sold_parse";

function item(priceUsd: string, endTime?: string) {
  return {
    sellingStatus: [{ convertedCurrentPrice: [{ "@currencyId": "USD", __value__: priceUsd }] }],
    ...(endTime ? { listingInfo: [{ endTime: [endTime] }] } : {}),
  };
}

function gradedItem(priceUsd: string, title: string, itemId?: string, endTime?: string) {
  return {
    ...item(priceUsd, endTime),
    title: [title],
    ...(itemId ? { itemId: [itemId] } : {}),
  };
}

function successBody(items: unknown[]) {
  return JSON.stringify({
    findCompletedItemsResponse: [{
      ack: ["Success"],
      searchResult: [{ "@count": String(items.length), item: items }],
    }],
  });
}

describe("parseFindingSoldBody", () => {
  it("treats HTML error pages as retryable errors, not empties", () => {
    const result = parseFindingSoldBody(
      '<!DOCTYPE html><html lang="en"><head><title>Error Page | eBay</title></head></html>',
    );
    expect(result.kind).toBe("error");
    if (result.kind === "error") {
      expect(result.reason).toContain("finding_non_json_response");
    }
  });

  it("treats ack=Failure (rate limiting) as a retryable error, not an empty", () => {
    const body = JSON.stringify({
      findCompletedItemsResponse: [{
        ack: ["Failure"],
        errorMessage: [{
          error: [{
            errorId: ["10001"],
            message: ["Service call has exceeded the number of times the operation is allowed to be called"],
          }],
        }],
      }],
    });
    const result = parseFindingSoldBody(body);
    expect(result.kind).toBe("error");
    if (result.kind === "error") {
      expect(result.reason).toContain("finding_ack_failure");
      expect(result.reason).toContain("10001");
    }
  });

  it("treats a missing findCompletedItemsResponse as an error", () => {
    expect(parseFindingSoldBody("{}").kind).toBe("error");
  });

  it("treats ack=Success with zero items as a verified clean empty", () => {
    const result = parseFindingSoldBody(successBody([]));
    expect(result).toEqual({ kind: "empty", ack: "success" });
  });

  it("aggregates sold items: average, min, max, most recent first (EndTimeSoonest)", () => {
    const body = successBody([
      item("12.00", "2026-06-09T15:30:00.000Z"),
      item("8.00", "2026-06-08T10:00:00.000Z"),
      item("10.00", "2026-06-07T09:00:00.000Z"),
    ]);
    const result = parseFindingSoldBody(body);
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.averageCents).toBe(1000);
      expect(result.sampleSize).toBe(3);
      expect(result.minCents).toBe(800);
      expect(result.maxCents).toBe(1200);
      expect(result.mostRecentSoldCents).toBe(1200);
      expect(result.mostRecentSoldEndAt).toBe("2026-06-09T15:30:00.000Z");
    }
  });

  it("accepts ack=Warning as a valid response", () => {
    const body = JSON.stringify({
      findCompletedItemsResponse: [{
        ack: ["Warning"],
        searchResult: [{ "@count": "1", item: [item("5.50")] }],
      }],
    });
    const result = parseFindingSoldBody(body);
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.averageCents).toBe(550);
      expect(result.mostRecentSoldEndAt).toBeNull();
    }
  });

  it("separates graded listings and parses their ebay_item_id", () => {
    const body = successBody([
      item("10.00", "2026-06-09T15:30:00.000Z"),
      gradedItem("250.00", "Charizard Base Set PSA 10", "1234567890", "2026-06-08T10:00:00.000Z"),
    ]);
    const result = parseFindingSoldBody(body);
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      // Graded item excluded from the ungraded average.
      expect(result.sampleSize).toBe(1);
      expect(result.averageCents).toBe(1000);
      expect(result.gradedItems).toEqual([
        {
          grading_company: "PSA",
          grade: "10",
          price_cents: 25000,
          sold_at: "2026-06-08T10:00:00.000Z",
          ebay_item_id: "1234567890",
        },
      ]);
    }
  });

  it("yields a null ebay_item_id when the graded item carries no itemId", () => {
    const body = successBody([
      item("10.00"),
      gradedItem("99.00", "Pikachu CGC 9.5"),
    ]);
    const result = parseFindingSoldBody(body);
    expect(result.kind).toBe("data");
    if (result.kind === "data") {
      expect(result.gradedItems).toHaveLength(1);
      expect(result.gradedItems[0].ebay_item_id).toBeNull();
    }
  });

  it("skips malformed or out-of-range prices and empties out when none are valid", () => {
    const body = successBody([item(""), item("-2.00"), item("2000000.00")]);
    const result = parseFindingSoldBody(body);
    expect(result).toEqual({ kind: "empty", ack: "success" });
  });
});
