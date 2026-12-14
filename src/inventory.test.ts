import { describe, expect, it } from "vitest";
import {
  calculateQuickSaleSubtotal,
  getInventoryDateRange,
  setQuickSaleQuantity,
} from "./inventory";

describe("inventory reporting dates", () => {
  it("uses Monday through today for the current week and validates custom ranges", () => {
    expect(getInventoryDateRange("week", "2026-12-16")).toEqual({
      startDate: "2026-12-14",
      endDate: "2026-12-16",
    });
    expect(getInventoryDateRange("custom", "2026-12-16", {
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    })).toEqual({ startDate: "2026-12-01", endDate: "2026-12-10" });
    expect(() => getInventoryDateRange("custom", "2026-12-16", {
      startDate: "2026-12-11",
      endDate: "2026-12-10",
    })).toThrow("start date must be on or before the end date");
  });
});

describe("quick-sale cart", () => {
  it("supports custom multi-product quantities and computes their subtotal", () => {
    const lines = setQuickSaleQuantity([], "siomai", 25, 50);
    const updated = setQuickSaleQuantity(lines, "fries", 2, 8);

    expect(updated).toEqual([
      { productId: "siomai", quantity: 25 },
      { productId: "fries", quantity: 2 },
    ]);
    expect(calculateQuickSaleSubtotal(updated, new Map([
      ["siomai", 5],
      ["fries", 50],
    ]))).toBe(225);
  });

  it("removes a zero-quantity line and refuses non-whole or oversold quantities", () => {
    const lines = [{ productId: "siomai", quantity: 3 }];
    expect(setQuickSaleQuantity(lines, "siomai", 0, 50)).toEqual([]);
    expect(() => setQuickSaleQuantity(lines, "siomai", 1.5, 50)).toThrow();
    expect(() => setQuickSaleQuantity(lines, "siomai", 51, 50)).toThrow("cannot exceed available stock");
  });

  it("rejects prices missing from the catalog when calculating a sale", () => {
    expect(() => calculateQuickSaleSubtotal(
      [{ productId: "missing", quantity: 1 }],
      new Map(),
    )).toThrow("product price is unavailable");
  });
});
