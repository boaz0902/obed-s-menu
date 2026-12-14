import { describe, expect, it } from "vitest";
import { products } from "./data";
import {
  calculateOrderTotals,
  getAvailableDeliveryTimes,
  getManilaDateTime,
  getNextAvailableDeliverySlot,
  getCartItemKey,
  hasMissingIncludedAddon,
  isValidDeliveryCoordinates,
  isValidDeliverySlot,
  orderingConfig,
  parseFreeDeliveryThreshold,
  removeCartItem,
  updateCartQuantity,
  updateCartFlavorChoices,
  validateCheckoutDraft,
  type CheckoutDraft,
  type OrderingConfig,
} from "./ordering";

const duringBusinessHours = new Date("2026-12-10T07:18:00.000Z");
const beforeOpening = new Date("2026-12-10T05:30:00.000Z");
const afterClosing = new Date("2026-12-10T11:05:00.000Z");
const cartLine = (product = products[0], quantity = 1) => ({
  product,
  quantity,
  includedAddon: null,
  extraAddons: [],
});

describe("cart calculations", () => {
  it("adds a ₱15 delivery fee by default", () => {
    const totals = calculateOrderTotals([cartLine()]);
    expect(totals).toEqual({
      subtotal: 89,
      deliveryFee: 15,
      total: 104,
      qualifiesForFreeDelivery: false,
      amountUntilFreeDelivery: null,
    });
  });

  it("waives delivery at the configured threshold and calculates the remaining amount", () => {
    const cart = [cartLine(products[0], 2)];
    expect(calculateOrderTotals(cart, 200).amountUntilFreeDelivery).toBe(22);
    expect(calculateOrderTotals(cart, 178)).toMatchObject({
      subtotal: 178,
      deliveryFee: 0,
      total: 178,
      qualifiesForFreeDelivery: true,
    });
  });

  it("calculates totals across multiple product lines", () => {
    const totals = calculateOrderTotals([
      cartLine(products[0], 2),
      cartLine(products[1]),
    ]);
    expect(totals).toMatchObject({
      subtotal: 253,
      deliveryFee: 15,
      total: 268,
    });

  });

  it("uses the current configured delivery fee when no free-delivery threshold is set", () => {
    expect(calculateOrderTotals([cartLine()], null, 25)).toMatchObject({
      subtotal: 89,
      deliveryFee: 25,
      total: 114,
    });
  });

  it("does not charge for an empty cart", () => {
    expect(calculateOrderTotals([], 0)).toMatchObject({
      subtotal: 0,
      deliveryFee: 0,
      total: 0,
      qualifiesForFreeDelivery: false,
    });
  });

  it("removes a line when its quantity reaches zero", () => {
    const cart = [cartLine()];
    expect(updateCartQuantity(cart, products[0], -1)).toEqual([]);
  });

  it("increments quantities and supports removing a whole line", () => {
    const cart = [cartLine()];
    expect(updateCartQuantity(cart, products[0], 1)[0].quantity).toBe(2);
    expect(removeCartItem(cart, getCartItemKey(cart[0]))).toEqual([]);
  });

  it("does not let a tracked product exceed the available stock across flavor variants", () => {
    const tracked = { ...products[0], inventoryTracked: true, stockQuantity: 2 };
    const flavor = { id: "cheese", name: "Cheese", price: 0 };
    const first = updateCartQuantity([], tracked, 2, null, []);
    const second = updateCartQuantity(first, tracked, 1, flavor, []);

    expect(first[0].quantity).toBe(2);
    expect(second).toEqual(first);
    expect(updateCartQuantity([], { ...tracked, stockQuantity: 0 }, 1)).toEqual([]);
  });

  it("parses an optional free-delivery threshold without accepting invalid values", () => {
    expect(parseFreeDeliveryThreshold("250")).toBe(250);
    expect(parseFreeDeliveryThreshold("")).toBeNull();
    expect(parseFreeDeliveryThreshold("-1")).toBeNull();
    expect(parseFreeDeliveryThreshold("not a number")).toBeNull();
  });

  it("includes one chosen flavor and charges extra flavors per unit", () => {
    const cheese = { id: "cheese", name: "Cheese", price: 20 };
    const chili = { id: "chili", name: "Extra chili", price: 10 };
    const withCheese = updateCartQuantity([], products[0], 1, cheese, []);
    const withExtra = updateCartFlavorChoices(withCheese, getCartItemKey(withCheese[0]), cheese, [chili]);
    const differentFlavor = updateCartQuantity(withExtra, products[0], 1, chili, []);

    expect(withExtra).toHaveLength(1);
    expect(calculateOrderTotals(withExtra)).toMatchObject({
      subtotal: 99,
      deliveryFee: 15,
      total: 114,
    });
    expect(differentFlavor).toHaveLength(2);
    expect(updateCartQuantity(withExtra, products[0], 1, cheese, [chili])[0].quantity).toBe(2);
  });

  it("requires a flavor for products with choices and merges identical flavor configurations", () => {
    const flavoredProduct = { ...products[0], addons: [{ id: "salt", name: "Salt", price: 0 }] };
    const missingChoice = [cartLine(flavoredProduct)];
    expect(hasMissingIncludedAddon(missingChoice)).toBe(true);

    const salt = flavoredProduct.addons[0];
    const selected = updateCartFlavorChoices(
      missingChoice,
      getCartItemKey(missingChoice[0]),
      salt,
      [],
    );
    expect(hasMissingIncludedAddon(selected)).toBe(false);
    expect(updateCartQuantity(selected, flavoredProduct, 1, salt, [salt])[0]).toMatchObject({
      quantity: 2,
      extraAddons: [],
    });
  });
});

describe("delivery schedule", () => {
  it("interprets dates and hours in Asia/Manila", () => {
    expect(getManilaDateTime(duringBusinessHours)).toEqual({
      date: "2026-12-10",
      minuteOfDay: 15 * 60 + 18,
    });
  });

  it("offers today's first window before opening and the next window during service", () => {
    expect(getAvailableDeliveryTimes("2026-12-10", beforeOpening)[0]).toBe("15:00");
    expect(getAvailableDeliveryTimes("2026-12-10", duringBusinessHours)[0]).toBe("15:30");
  });

  it("aligns slots to configured opening hours rather than midnight", () => {
    const config: OrderingConfig = {
      timezone: "Asia/Manila",
      openingMinute: 16 * 60 + 10,
      closingMinute: 18 * 60 + 10,
      deliveryFee: 15,
      slotIntervalMinutes: 30,
      operatingDays: [0, 1, 2, 3, 4, 5, 6],
      advanceOrderingEnabled: true,
    };
    const now = new Date("2026-12-10T08:20:00.000Z");
    expect(getAvailableDeliveryTimes("2026-12-10", now, config)).toEqual([
      "16:40",
      "17:10",
      "17:40",
    ]);
  });

  it("moves after-hours orders to the next operating day", () => {
    expect(getNextAvailableDeliverySlot(afterClosing)).toEqual({
      date: "2026-12-11",
      time: "15:00",
    });
  });

  it("does not offer future dates when advance ordering is disabled", () => {
    const config: OrderingConfig = {
      ...orderingConfig,
      advanceOrderingEnabled: false,
    };
    expect(getAvailableDeliveryTimes("2026-12-10", beforeOpening, config)).toContain("15:00");
    expect(getAvailableDeliveryTimes("2026-12-11", beforeOpening, config)).toEqual([]);
  });

  it("rejects past dates, invalid dates, and times outside an available window", () => {
    expect(getAvailableDeliveryTimes("2026-12-09", duringBusinessHours)).toEqual([]);
    expect(getAvailableDeliveryTimes("2026-02-30", duringBusinessHours)).toEqual([]);
    expect(isValidDeliverySlot("2026-12-10", "15:00", duringBusinessHours)).toBe(false);
    expect(isValidDeliverySlot("2026-12-10", "19:00", duringBusinessHours)).toBe(false);
    expect(isValidDeliverySlot("2026-12-10", "15:30", duringBusinessHours)).toBe(true);
  });
});

describe("checkout validation", () => {
  const validDraft: CheckoutDraft = {
    fullName: "Jamie Customer",
    mobile: "0917 123 4567",
    address: "12 Main Street",
    purokLandmark: "Purok 1, near the chapel",
    notes: "",
    deliveryDate: "2026-12-10",
    deliveryTime: "15:30",
    deliveryLatitude: 7.316744899887704,
    deliveryLongitude: 125.6889968161894,
  };

  it("accepts a complete checkout with a Philippine mobile number and valid slot", () => {
    expect(validateCheckoutDraft(validDraft, 1, duringBusinessHours)).toEqual({});
  });

  it("requires a valid pinned map location", () => {
    expect(isValidDeliveryCoordinates(7.3167, 125.689)).toBe(true);
    expect(isValidDeliveryCoordinates(null, null)).toBe(false);
    expect(isValidDeliveryCoordinates(91, 125.689)).toBe(false);
    expect(validateCheckoutDraft({
      ...validDraft,
      deliveryLatitude: null,
      deliveryLongitude: null,
    }, 1, duringBusinessHours).location).toBeTruthy();
  });

  it("rejects missing contact and address fields, invalid phone numbers, and empty carts", () => {
    const errors = validateCheckoutDraft(
      { ...validDraft, fullName: "", mobile: "123", address: "", purokLandmark: "" },
      0,
      duringBusinessHours,
    );
    expect(errors).toMatchObject({
      fullName: expect.any(String),
      mobile: expect.any(String),
      address: expect.any(String),
      purokLandmark: expect.any(String),
      cart: expect.any(String),
    });
  });

  it("rejects a past delivery date and a stale or invalid time", () => {
    const errors = validateCheckoutDraft(
      { ...validDraft, deliveryDate: "2026-12-09", deliveryTime: "20:00" },
      1,
      duringBusinessHours,
    );
    expect(errors.deliveryDate).toBeTruthy();
    expect(errors.deliveryTime).toBeTruthy();
  });

  it("accepts a normalized +63 number and limits order notes", () => {
    expect(validateCheckoutDraft({ ...validDraft, mobile: "+63 917-123-4567" }, 1, duringBusinessHours)).toEqual({});
    expect(validateCheckoutDraft({ ...validDraft, notes: "n".repeat(501) }, 1, duringBusinessHours).notes).toBeTruthy();
  });
});
