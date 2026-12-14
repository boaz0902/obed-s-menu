import type { Product, ProductAddon } from "./data";

export type CartItem = {
  product: Product;
  quantity: number;
  includedAddon: ProductAddon | null;
  extraAddons: ProductAddon[];
};

export type OrderingConfig = {
  timezone: string;
  openingMinute: number;
  closingMinute: number;
  deliveryFee: number;
  slotIntervalMinutes: number;
  operatingDays: number[];
  advanceOrderingEnabled: boolean;
};

export const orderingConfig: OrderingConfig = {
  timezone: "Asia/Manila",
  openingMinute: 15 * 60,
  closingMinute: 19 * 60,
  deliveryFee: 15,
  slotIntervalMinutes: 30,
  operatingDays: [0, 1, 2, 3, 4, 5, 6],
  advanceOrderingEnabled: true,
};

export type OrderTotals = {
  subtotal: number;
  deliveryFee: number;
  total: number;
  qualifiesForFreeDelivery: boolean;
  amountUntilFreeDelivery: number | null;
};

export type DeliverySlot = { date: string; time: string };

export type CheckoutDraft = {
  fullName: string;
  mobile: string;
  address: string;
  purokLandmark: string;
  deliveryLatitude: number | null;
  deliveryLongitude: number | null;
  notes: string;
  deliveryDate: string;
  deliveryTime: string;
};

export type CheckoutField = keyof CheckoutDraft | "cart" | "location";
export type CheckoutErrors = Partial<Record<CheckoutField, string>>;

export function calculateOrderTotals(
  cart: CartItem[],
  freeDeliveryThreshold: number | null = null,
  deliveryFeeAmount: number = orderingConfig.deliveryFee,
): OrderTotals {
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const subtotal = cart.reduce(
    (total, item) =>
      total +
      (item.product.price + item.extraAddons.reduce((sum, addon) => sum + addon.price, 0)) *
        item.quantity,
    0,
  );
  const hasThreshold =
    freeDeliveryThreshold !== null &&
    Number.isFinite(freeDeliveryThreshold) &&
    freeDeliveryThreshold >= 0;
  const qualifiesForFreeDelivery =
    itemCount > 0 && hasThreshold && subtotal >= freeDeliveryThreshold;
  const deliveryFee =
    itemCount === 0 || qualifiesForFreeDelivery ? 0 : deliveryFeeAmount;

  return {
    subtotal,
    deliveryFee,
    total: subtotal + deliveryFee,
    qualifiesForFreeDelivery,
    amountUntilFreeDelivery:
      hasThreshold && itemCount > 0 && !qualifiesForFreeDelivery
        ? freeDeliveryThreshold - subtotal
        : null,
  };
}

export function parseFreeDeliveryThreshold(value: string): number | null {
  if (!value.trim()) return null;
  const threshold = Number(value);
  return Number.isFinite(threshold) && threshold >= 0 ? threshold : null;
}

export function updateCartQuantity(
  cart: CartItem[],
  product: Product,
  change: number,
  includedAddon: ProductAddon | null = null,
  extraAddons: ProductAddon[] = [],
): CartItem[] {
  const cleanedExtras = extraAddons.filter((addon) => addon.id !== includedAddon?.id);
  const key = getCartItemKey({ product, quantity: 1, includedAddon, extraAddons: cleanedExtras });
  const existing = cart.find((item) => getCartItemKey(item) === key);
  if (!existing) {
    if (change <= 0) return cart;
    const alreadyInCart = cart
      .filter((item) => item.product.id === product.id)
      .reduce((total, item) => total + item.quantity, 0);
    const available = product.inventoryTracked
      ? Math.max(0, (product.stockQuantity ?? 0) - alreadyInCart)
      : 99;
    const quantity = Math.min(change, available, 99);
    return quantity > 0
      ? [...cart, { product, quantity, includedAddon, extraAddons: cleanedExtras }]
      : cart;
  }

  const alreadyInCart = cart
    .filter((item) => item.product.id === product.id)
    .reduce((total, item) => total + item.quantity, 0);
  const maximumQuantity = product.inventoryTracked
    ? Math.max(0, (product.stockQuantity ?? 0) - alreadyInCart + existing.quantity)
    : 99;
  return cart
    .map((item) =>
      getCartItemKey(item) === key
        ? { ...item, quantity: Math.min(maximumQuantity, item.quantity + change) }
        : item,
    )
    .filter((item) => item.quantity > 0);
}

export function getCartItemKey(item: CartItem): string {
  const included = item.includedAddon?.id ?? "";
  const extras = item.extraAddons.map((addon) => addon.id).sort().join(",");
  return `${item.product.id}:${included}:${extras}`;
}

export function updateCartFlavorChoices(
  cart: CartItem[],
  cartItemKey: string,
  includedAddon: ProductAddon | null,
  extraAddons: ProductAddon[],
): CartItem[] {
  const item = cart.find((line) => getCartItemKey(line) === cartItemKey);
  if (!item) return cart;

  const cleanedExtras = extraAddons.filter((addon) => addon.id !== includedAddon?.id);
  const updated = { ...item, includedAddon, extraAddons: cleanedExtras };
  const updatedKey = getCartItemKey(updated);
  return cart.reduce<CartItem[]>((next, line) => {
    if (line === item) {
      const duplicate = cart.find((other) => other !== item && getCartItemKey(other) === updatedKey);
      if (duplicate) {
        next.push({ ...duplicate, quantity: duplicate.quantity + item.quantity });
      } else {
        next.push(updated);
      }
    } else if (getCartItemKey(line) !== updatedKey) {
      next.push(line);
    }
    return next;
  }, []);
}

export function hasMissingIncludedAddon(cart: CartItem[]): boolean {
  return cart.some((item) => (item.product.addons?.length ?? 0) > 0 && item.includedAddon === null);
}

export function removeCartItem(cart: CartItem[], cartItemKey: string): CartItem[] {
  return cart.filter((item) => getCartItemKey(item) !== cartItemKey);
}

export function getManilaDateTime(
  now: Date = new Date(),
  timezone = orderingConfig.timezone,
) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const date = `${value("year")}-${value("month")}-${value("day")}`;
  const minuteOfDay = Number(value("hour")) * 60 + Number(value("minute"));

  return { date, minuteOfDay };
}

export function getAvailableDeliveryTimes(
  date: string,
  now: Date = new Date(),
  config: OrderingConfig = orderingConfig,
): string[] {
  if (!isCalendarDate(date)) return [];

  const today = getManilaDateTime(now, config.timezone);
  if (date < today.date || !isOperatingDay(date, config)) return [];
  if (!config.advanceOrderingEnabled && date > today.date) return [];

  let firstMinute = config.openingMinute;
  if (date === today.date) {
    if (today.minuteOfDay >= config.closingMinute) return [];
    const minutesSinceOpening = Math.max(0, today.minuteOfDay - config.openingMinute);
    firstMinute = Math.max(
      firstMinute,
      config.openingMinute +
        Math.ceil(minutesSinceOpening / config.slotIntervalMinutes) *
        config.slotIntervalMinutes,
    );
  }

  const times: string[] = [];
  for (
    let minute = firstMinute;
    minute + config.slotIntervalMinutes <= config.closingMinute;
    minute += config.slotIntervalMinutes
  ) {
    times.push(formatTimeValue(minute));
  }
  return times;
}

export function getNextAvailableDeliverySlot(
  now: Date = new Date(),
  config: OrderingConfig = orderingConfig,
): DeliverySlot {
  const today = getManilaDateTime(now, config.timezone);
  for (let offset = 0; offset < 370; offset += 1) {
    const date = addCalendarDays(today.date, offset);
    const time = getAvailableDeliveryTimes(date, now, config)[0];
    if (time) return { date, time };
  }
  throw new Error("No delivery slots are configured in the upcoming year.");
}

export function isValidDeliverySlot(
  date: string,
  time: string,
  now: Date = new Date(),
  config: OrderingConfig = orderingConfig,
): boolean {
  return getAvailableDeliveryTimes(date, now, config).includes(time);
}

export function formatDeliveryDate(date: string): string {
  if (!isCalendarDate(date)) return date;
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
}

export function formatDeliveryTime(
  time: string,
  slotIntervalMinutes = orderingConfig.slotIntervalMinutes,
): string {
  const [hour, minute] = time.split(":").map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return time;
  const suffix = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  const endMinute = minute + slotIntervalMinutes;
  const endHour = hour + Math.floor(endMinute / 60);
  const normalizedEndMinute = endMinute % 60;
  const endSuffix = endHour >= 12 ? "PM" : "AM";
  const displayEndHour = endHour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, "0")} ${suffix} – ${displayEndHour}:${String(normalizedEndMinute).padStart(2, "0")} ${endSuffix}`;
}

export function formatOperatingHours(config: OrderingConfig = orderingConfig): string {
  return `${formatClock(config.openingMinute)} — ${formatClock(config.closingMinute)}`;
}

export function formatClock(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour >= 12 ? "PM" : "AM"}`;
}

export function validateCheckoutDraft(
  draft: CheckoutDraft,
  itemCount: number,
  now: Date = new Date(),
  config: OrderingConfig = orderingConfig,
): CheckoutErrors {
  const errors: CheckoutErrors = {};
  if (draft.fullName.trim().length < 2) {
    errors.fullName = "Please enter your full name.";
  }
  if (!isValidPhilippineMobile(draft.mobile)) {
    errors.mobile = "Enter a valid PH mobile number, such as 0917 123 4567.";
  }
  if (!draft.address.trim()) errors.address = "Please enter your delivery address.";
  if (!draft.purokLandmark.trim()) {
    errors.purokLandmark = "Please add your purok or a nearby landmark.";
  }
  if (!isValidDeliveryCoordinates(draft.deliveryLatitude, draft.deliveryLongitude)) {
    errors.location = "Pin your delivery location on the map.";
  }
  if (draft.notes.trim().length > 500) {
    errors.notes = "Keep your order note under 500 characters.";
  }
  if (!isCalendarDate(draft.deliveryDate)) {
    errors.deliveryDate = "Choose a valid delivery date.";
  } else if (draft.deliveryDate < getManilaDateTime(now, config.timezone).date) {
    errors.deliveryDate = "A past delivery date is not available.";
  }
  if (!draft.deliveryTime) {
    errors.deliveryTime = "Choose an available delivery time.";
  } else if (
    !isValidDeliverySlot(draft.deliveryDate, draft.deliveryTime, now, config)
  ) {
    errors.deliveryTime = "That delivery time is no longer available.";
  }
  if (itemCount <= 0) errors.cart = "Add at least one item before checkout.";
  return errors;
}

export function isValidPhilippineMobile(value: string): boolean {
  const normalized = value.replace(/[\s()-]/g, "");
  return /^(09\d{9}|\+639\d{9})$/.test(normalized);
}

export function isValidDeliveryCoordinates(
  latitude: number | null,
  longitude: number | null,
): boolean {
  return latitude !== null &&
    longitude !== null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isOperatingDay(date: string, config: OrderingConfig): boolean {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return config.operatingDays.some((day) => day === weekday);
}

function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function formatTimeValue(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
