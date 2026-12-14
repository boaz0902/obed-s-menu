import { describe, expect, it } from "vitest";
import {
  calculateDirectConsumption,
  calculateGrossProfit,
  calculateRecipeConsumption,
  calculateQuickSaleSubtotal,
  getInventoryDateRange,
  setQuickSaleQuantity,
  toBaseInventoryQuantity,
  validateInventoryAvailability,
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
    const lines = setQuickSaleQuantity([], "siomai", 45, 50);
    const updated = setQuickSaleQuantity(lines, "fries", 2, 8);

    expect(updated).toEqual([
      { productId: "siomai", quantity: 45 },
      { productId: "fries", quantity: 2 },
    ]);
    expect(calculateQuickSaleSubtotal(updated, new Map([
      ["siomai", 5],
      ["fries", 50],
    ]))).toBe(325);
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

  it("supports fractional measured quantities while keeping pieces whole", () => {
    expect(setQuickSaleQuantity([], "fries", 0.275, 1, true)).toEqual([
      { productId: "fries", quantity: 0.275 },
    ]);
    expect(() => setQuickSaleQuantity([], "siomai", 1.5, 10)).toThrow("whole-number");
    expect(() => setQuickSaleQuantity([], "fries", 1.1, 1, true)).toThrow("cannot exceed available stock");
  });
});

describe("universal inventory calculations", () => {
  it.each([
    ["weight", "g", 250, "g", 250],
    ["weight", "kg", 0.25, "g", 250],
    ["volume", "L", 0.5, "ml", 500],
    ["piece", "pcs", 7, "piece", 7],
    ["serving", "servings", 3, "serving", 3],
  ])("converts %s unit quantities without crossing dimensions", (_type, unit, quantity, _base, expected) => {
    expect(toBaseInventoryQuantity(Number(quantity), String(unit))).toBe(expected);
  });

  it("calculates direct consumption independently for all supported stock types", () => {
    expect(calculateDirectConsumption({
      trackingType: "piece",
      baseUnit: "piece",
      saleMode: "standard",
      standardQuantity: 1,
    }, 7)).toBe(7);
    expect(calculateDirectConsumption({
      trackingType: "weight",
      baseUnit: "g",
      saleMode: "standard",
      standardQuantity: 125,
    }, 2)).toBe(250);
    expect(calculateDirectConsumption({
      trackingType: "weight",
      baseUnit: "g",
      saleMode: "measured",
      standardQuantity: 125,
    }, 0.275)).toBe(0.275);
    expect(calculateDirectConsumption({
      trackingType: "volume",
      baseUnit: "ml",
      saleMode: "standard",
      standardQuantity: 350,
    }, 2)).toBe(700);
    expect(calculateDirectConsumption({
      trackingType: "serving",
      baseUnit: "serving",
      saleMode: "standard",
      standardQuantity: 1,
    }, 3)).toBe(3);
    expect(() => calculateDirectConsumption({
      trackingType: "weight",
      baseUnit: "piece",
      saleMode: "standard",
      standardQuantity: 100,
    }, 1)).toThrow("do not match");
    expect(() => toBaseInventoryQuantity(1, "L", "weight")).toThrow("do not match");
  });

  it("multiplies recipe quantities and calculates gross profit from actual COGS", () => {
    expect(calculateRecipeConsumption([
      { inventoryItemId: "potato", quantityPerSale: 120 },
      { inventoryItemId: "oil", quantityPerSale: 8 },
    ], 3)).toEqual(new Map([
      ["potato", 360],
      ["oil", 24],
    ]));
    expect(calculateGrossProfit(150, 100)).toBe(50);
    expect(() => calculateRecipeConsumption([], 1)).toThrow("at least one ingredient");
    expect(() => validateInventoryAvailability(10, 11)).toThrow("not enough stock");
    expect(() => validateInventoryAvailability(10, 10)).not.toThrow();
  });
});
