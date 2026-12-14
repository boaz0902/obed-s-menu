export type InventoryDatePreset = "today" | "week" | "month" | "custom";

export type InventoryDateRange = {
  startDate: string;
  endDate: string;
};

export type QuickSaleLine = {
  productId: string;
  quantity: number;
};

export function getInventoryDateRange(
  preset: InventoryDatePreset,
  today: string,
  customRange: InventoryDateRange = { startDate: today, endDate: today },
): InventoryDateRange {
  if (!isDate(today)) throw new Error("Choose a valid report date.");
  if (preset === "today") return { startDate: today, endDate: today };
  if (preset === "week") {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const daysSinceMonday = (weekday + 6) % 7;
    return { startDate: addDays(today, -daysSinceMonday), endDate: today };
  }
  if (preset === "month") {
    return { startDate: `${today.slice(0, 7)}-01`, endDate: today };
  }
  if (!isDate(customRange.startDate) || !isDate(customRange.endDate)) {
    throw new Error("Choose a valid custom date range.");
  }
  if (customRange.startDate > customRange.endDate) {
    throw new Error("The start date must be on or before the end date.");
  }
  return customRange;
}

export function setQuickSaleQuantity(
  lines: QuickSaleLine[],
  productId: string,
  quantity: number,
  availableStock: number,
): QuickSaleLine[] {
  if (!productId || !Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error("Enter a whole-number sale quantity.");
  }
  if (!Number.isSafeInteger(availableStock) || availableStock < 0 || quantity > availableStock) {
    throw new Error("Sale quantity cannot exceed available stock.");
  }
  if (quantity === 0) return lines.filter((line) => line.productId !== productId);

  const found = lines.some((line) => line.productId === productId);
  if (!found) return [...lines, { productId, quantity }];
  return lines.map((line) => line.productId === productId ? { ...line, quantity } : line);
}

export function calculateQuickSaleSubtotal(
  lines: QuickSaleLine[],
  productPrices: ReadonlyMap<string, number>,
): number {
  return lines.reduce((subtotal, line) => {
    const price = productPrices.get(line.productId);
    if (price === undefined || !Number.isFinite(price) || price < 0) {
      throw new Error("A product price is unavailable for this sale.");
    }
    return subtotal + price * line.quantity;
  }, 0);
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
