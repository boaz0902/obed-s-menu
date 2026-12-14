export type InventoryDatePreset = "today" | "week" | "month" | "custom";

export type InventoryDateRange = {
  startDate: string;
  endDate: string;
};

export type QuickSaleLine = {
  productId: string;
  quantity: number;
};

export type InventoryTrackingType = "piece" | "weight" | "volume" | "serving" | "recipe";
export type InventoryBaseUnit = "piece" | "g" | "ml" | "serving";
export type InventorySaleMode = "standard" | "measured";

export type DirectInventoryConfig = {
  trackingType: Exclude<InventoryTrackingType, "recipe">;
  baseUnit: InventoryBaseUnit;
  saleMode: InventorySaleMode;
  standardQuantity: number;
};

export type RecipeInventoryLine = {
  inventoryItemId: string;
  quantityPerSale: number;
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
  allowFractional = false,
): QuickSaleLine[] {
  if (!productId || !Number.isFinite(quantity) || quantity < 0
    || (!allowFractional && !Number.isSafeInteger(quantity))) {
    throw new Error(allowFractional ? "Enter a valid sale quantity." : "Enter a whole-number sale quantity.");
  }
  if (!Number.isFinite(availableStock) || availableStock < 0 || quantity > availableStock) {
    throw new Error("Sale quantity cannot exceed available stock.");
  }
  if (quantity === 0) return lines.filter((line) => line.productId !== productId);

  const found = lines.some((line) => line.productId === productId);
  if (!found) return [...lines, { productId, quantity }];
  return lines.map((line) => line.productId === productId ? { ...line, quantity } : line);
}

export function toBaseInventoryQuantity(
  quantity: number,
  unit: string,
  expectedType?: Exclude<InventoryTrackingType, "recipe">,
): number {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error("Inventory quantity must be a non-negative number.");
  }
  const normalizedUnit = unit.trim().toLowerCase();
  const multiplier = normalizedUnit === "kg" || normalizedUnit === "kilogram" || normalizedUnit === "kilograms"
    ? 1000
    : normalizedUnit === "l" || normalizedUnit === "liter" || normalizedUnit === "liters" || normalizedUnit === "litre" || normalizedUnit === "litres"
      ? 1000
      : 1;
  const baseUnit = normalizedUnit === "kg" || normalizedUnit === "kilogram" || normalizedUnit === "kilograms"
    ? "g"
    : normalizedUnit === "l" || normalizedUnit === "liter" || normalizedUnit === "liters" || normalizedUnit === "litre" || normalizedUnit === "litres"
      ? "ml"
      : normalizedUnit;
  if (!["piece", "pieces", "pc", "pcs", "serving", "servings", "g", "gram", "grams", "ml", "milliliter", "milliliters", "millilitre", "millilitres"].includes(baseUnit)) {
    throw new Error("Use a supported inventory unit: piece, g/kg, ml/L, or serving.");
  }
  const actualType = ["piece", "pieces", "pc", "pcs"].includes(baseUnit)
    ? "piece"
    : ["serving", "servings"].includes(baseUnit)
      ? "serving"
      : ["g", "gram", "grams"].includes(baseUnit)
        ? "weight"
        : "volume";
  if (expectedType && expectedType !== actualType) {
    throw new Error("Inventory units do not match the stock item's tracking type.");
  }
  if (["piece", "pieces", "pc", "pcs", "serving", "servings"].includes(baseUnit) && !Number.isSafeInteger(quantity)) {
    throw new Error("Piece and serving quantities must be whole numbers.");
  }
  return quantity * multiplier;
}

export function calculateDirectConsumption(
  config: DirectInventoryConfig,
  saleQuantity: number,
): number {
  if (!Number.isFinite(saleQuantity) || saleQuantity <= 0
    || !Number.isFinite(config.standardQuantity) || config.standardQuantity <= 0) {
    throw new Error("Sale and standard quantities must be positive.");
  }
  const expectedUnit: InventoryBaseUnit = config.trackingType === "piece"
    ? "piece"
    : config.trackingType === "weight"
      ? "g"
      : config.trackingType === "volume"
        ? "ml"
        : "serving";
  if (config.baseUnit !== expectedUnit) {
    throw new Error("Inventory units do not match the product's tracking type.");
  }
  if (config.saleMode === "measured" && config.trackingType !== "weight" && config.trackingType !== "volume") {
    throw new Error("Measured sales require weight or volume inventory.");
  }
  if (config.saleMode === "standard" && !Number.isSafeInteger(saleQuantity)) {
    throw new Error("Standard sale quantities must be whole numbers.");
  }
  if (config.trackingType === "piece" && !Number.isSafeInteger(config.standardQuantity)) {
    throw new Error("Piece consumption per sale must be a whole number.");
  }
  return config.saleMode === "measured" ? saleQuantity : saleQuantity * config.standardQuantity;
}

export function calculateRecipeConsumption(
  recipe: RecipeInventoryLine[],
  saleQuantity: number,
): Map<string, number> {
  if (!Number.isSafeInteger(saleQuantity) || saleQuantity <= 0 || recipe.length === 0) {
    throw new Error("A recipe sale needs a positive whole quantity and at least one ingredient.");
  }
  const result = new Map<string, number>();
  for (const line of recipe) {
    if (!line.inventoryItemId || !Number.isFinite(line.quantityPerSale) || line.quantityPerSale <= 0
      || result.has(line.inventoryItemId)) {
      throw new Error("Recipe ingredients must be unique and have positive quantities.");
    }
    result.set(line.inventoryItemId, line.quantityPerSale * saleQuantity);
  }
  return result;
}

export function calculateGrossProfit(revenue: number, costOfGoodsSold: number): number {
  if (!Number.isFinite(revenue) || revenue < 0
    || !Number.isFinite(costOfGoodsSold) || costOfGoodsSold < 0) {
    throw new Error("Revenue and inventory cost must be non-negative amounts.");
  }
  return revenue - costOfGoodsSold;
}

export function validateInventoryAvailability(available: number, required: number): void {
  if (!Number.isFinite(available) || available < 0 || !Number.isFinite(required) || required < 0) {
    throw new Error("Inventory quantities must be finite and non-negative.");
  }
  if (required > available) {
    throw new Error("There is not enough stock for this sale.");
  }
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
