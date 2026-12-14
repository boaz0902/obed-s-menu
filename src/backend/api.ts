import {
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
  type User,
} from "@supabase/supabase-js";
import type { Category, Product, ProductAddon } from "../data";
import type { CartItem, CheckoutDraft } from "../ordering";
import type {
  BusinessSettingsRow,
  AddonOptionRow,
  CategoryRow,
  InventoryPurchaseRow,
  InventorySaleItemRow,
  InventorySaleRow,
  Json,
  OrderItemRow,
  OrderRow,
  OrderStatus,
  PromotionRow,
  ProductRow,
} from "./database.types";
import { getSupabaseClient } from "./supabase";

export type Catalog = {
  categories: Category[];
  products: Product[];
};

export type OrderItemSummary = {
  productId: string;
  name: string;
  image: string;
  unitPrice: number;
  quantity: number;
  addons: { name: string; price: number; included: boolean }[];
};

export type OrderSummary = {
  reference: string;
  status: OrderStatus;
  deliveryDate: string;
  deliveryTime: string;
  slotIntervalMinutes: number;
  timezone: string;
  subtotal: number;
  deliveryFee: number;
  discount: number;
  total: number;
  paymentMethod: "Cash on Delivery";
  items: OrderItemSummary[];
};

export type CreatedOrder = OrderSummary & { trackingToken: string };
export type AdminProduct = ProductRow & { addon_ids: string[]; average_unit_cost: number };
export type AdminInventorySale = InventorySaleRow & { items: InventorySaleItemRow[] };
export type AdminInventorySummary = {
  tracked_products: number;
  units_in_stock: number;
  completed_sales: number;
  tracked_cost_of_goods: number;
  gross_profit: number;
  purchase_spend: number;
  pending_online_orders: number;
};
export type ProductInput = Pick<
  ProductRow,
  "category_id" | "name" | "description" | "price" | "image_url" | "badge" | "is_active" | "is_available"
> & { id?: string; slug?: string; addon_ids?: string[] };
export type AddonOptionInput = Pick<AddonOptionRow, "name" | "price" | "is_active"> & { id?: string };
export type PromotionInput = Pick<
  PromotionRow,
  "title" | "description" | "offer_label" | "image_url" | "call_to_action" | "sort_order" | "is_active"
> & { id?: string };
export type SalesPoint = { date: string; sales: number };
export type MonthlySalesPoint = { month: string; sales: number };
export type AdminDashboardSummary = {
  today_total_orders: number;
  today_sales: number;
  pending_orders: number;
  preparing_orders: number;
  completed_orders: number;
  scheduled_advance_orders: number;
  daily_sales: SalesPoint[];
  monthly_sales: MonthlySalesPoint[];
  current_month_sales: number;
};

export type AdminOrder = OrderRow & { items: OrderItemRow[] };
export type AdminNotification = {
  id: string;
  order_id: string | null;
  admin_user_id: string | null;
  event_type: "incoming_order" | "order_status_changed";
  message: string;
  payload: Json;
  read_at: string | null;
  created_at: string;
};
export type NotificationAdminSettings = {
  push_enabled: boolean;
  sms_enabled: boolean;
  sms_recipient: string | null;
  push_configured: boolean;
  sms_configured: boolean;
  devices: { role: "owner" | "partner"; count: number }[];
};

export const orderStatuses: OrderStatus[] = [
  "pending",
  "accepted",
  "preparing",
  "ready_for_delivery",
  "out_for_delivery",
  "completed",
  "rejected",
  "cancelled",
];

export async function fetchCatalog(): Promise<Catalog> {
  const client = getSupabaseClient();
  const [categoryResult, productResult, addonResult, productAddonResult] = await Promise.all([
    client
      .from("categories")
      .select("id, name, slug, note, image_url, sort_order")
      .eq("is_active", true)
      .order("sort_order"),
    client
      .from("products")
      .select("id, category_id, name, description, price, image_url, badge, sort_order, is_available, inventory_tracked, stock_quantity")
      .eq("is_active", true)
      .order("sort_order"),
    client
      .from("addon_options")
      .select("id, name, price")
      .eq("is_active", true)
      .order("name"),
    client.from("product_addons").select("product_id, addon_id"),
  ]);
  if (categoryResult.error) throw new Error(categoryResult.error.message);
  if (productResult.error) throw new Error(productResult.error.message);
  if (addonResult.error) throw new Error(addonResult.error.message);
  if (productAddonResult.error) throw new Error(productAddonResult.error.message);

  const categoryRows = categoryResult.data as Pick<
    CategoryRow,
    "id" | "name" | "slug" | "note" | "image_url" | "sort_order"
  >[];
  const categoryById = new Map(categoryRows.map((category) => [category.id, category]));
  const addonById = new Map(
    (addonResult.data as Pick<AddonOptionRow, "id" | "name" | "price">[]).map((addon) => [
      addon.id,
      { id: addon.id, name: addon.name, price: addon.price } satisfies ProductAddon,
    ]),
  );
  const addonsByProduct = new Map<string, ProductAddon[]>();
  for (const link of productAddonResult.data) {
    const addon = addonById.get(link.addon_id);
    if (!addon) continue;
    const current = addonsByProduct.get(link.product_id) ?? [];
    current.push(addon);
    addonsByProduct.set(link.product_id, current);
  }
  const categories: Category[] = categoryRows.map((category, index) => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    note: category.note,
    number: String(index + 1).padStart(2, "0"),
    image: category.image_url,
  }));
  const products: Product[] = (productResult.data as Pick<
    ProductRow,
    | "id"
    | "category_id"
    | "name"
    | "description"
    | "price"
    | "image_url"
    | "badge"
    | "is_available"
    | "inventory_tracked"
    | "stock_quantity"
  >[]).flatMap((product) => {
    const category = categoryById.get(product.category_id);
    if (!category) return [];
    return [{
      id: product.id,
      name: product.name,
      category: category.name,
      description: product.description,
      price: product.price,
      image: product.image_url,
      isAvailable: product.is_available && (!product.inventory_tracked || product.stock_quantity > 0),
      inventoryTracked: product.inventory_tracked,
      stockQuantity: product.stock_quantity,
      ...(addonsByProduct.has(product.id) ? { addons: addonsByProduct.get(product.id) } : {}),
      ...(product.badge ? { badge: product.badge } : {}),
    }];
  });
  return { categories, products };
}

export async function fetchCurrentPromotions(): Promise<PromotionRow[]> {
  const { data, error } = await getSupabaseClient()
    .from("promotions")
    .select("*")
    .eq("is_active", true)
    .order("sort_order")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchAdminProducts(): Promise<AdminProduct[]> {
  const client = getSupabaseClient();
  const { data, error } = await client
    .from("products")
    .select("*")
    .order("is_active", { ascending: false })
    .order("sort_order")
    .order("name");
  if (error) throw new Error(error.message);
  const [addonResult, costResult] = await Promise.all([
    client.from("product_addons").select("product_id, addon_id"),
    client.from("inventory_product_costs").select("product_id, average_unit_cost"),
  ]);
  if (addonResult.error) throw new Error(addonResult.error.message);
  if (costResult.error) throw new Error(costResult.error.message);
  const addonIdsByProduct = new Map<string, string[]>();
  for (const link of addonResult.data) {
    const current = addonIdsByProduct.get(link.product_id) ?? [];
    current.push(link.addon_id);
    addonIdsByProduct.set(link.product_id, current);
  }
  const averageCostByProduct = new Map(
    costResult.data.map((cost) => [cost.product_id, cost.average_unit_cost]),
  );
  return data.map((product) => ({
    ...product,
    addon_ids: addonIdsByProduct.get(product.id) ?? [],
    average_unit_cost: averageCostByProduct.get(product.id) ?? 0,
  }));
}

export async function fetchInventoryHistory(limit = 100): Promise<{
  purchases: InventoryPurchaseRow[];
  sales: AdminInventorySale[];
}> {
  const client = getSupabaseClient();
  const [purchaseResult, salesResult] = await Promise.all([
    client.from("inventory_purchases").select("*").order("created_at", { ascending: false }).limit(limit),
    client.from("inventory_sales").select("*").order("created_at", { ascending: false }).limit(limit),
  ]);
  if (purchaseResult.error) throw new Error(purchaseResult.error.message);
  if (salesResult.error) throw new Error(salesResult.error.message);
  if (!salesResult.data.length) return { purchases: purchaseResult.data, sales: [] };

  const { data: items, error: itemsError } = await client
    .from("inventory_sale_items")
    .select("*")
    .in("sale_id", salesResult.data.map((sale) => sale.id));
  if (itemsError) throw new Error(itemsError.message);
  const itemsBySale = new Map<string, InventorySaleItemRow[]>();
  for (const item of items) {
    const current = itemsBySale.get(item.sale_id) ?? [];
    current.push(item);
    itemsBySale.set(item.sale_id, current);
  }
  return {
    purchases: purchaseResult.data,
    sales: salesResult.data.map((sale) => ({ ...sale, items: itemsBySale.get(sale.id) ?? [] })),
  };
}

export async function fetchAdminInventorySummary(): Promise<AdminInventorySummary> {
  const { data, error } = await getSupabaseClient().rpc("admin_inventory_summary");
  if (error) throw new Error(error.message);
  if (!isRecord(data)) throw new Error("The server returned an invalid inventory summary.");
  return {
    tracked_products: readNumber(data, "tracked_products"),
    units_in_stock: readNumber(data, "units_in_stock"),
    completed_sales: readNumber(data, "completed_sales"),
    tracked_cost_of_goods: readNumber(data, "tracked_cost_of_goods"),
    gross_profit: readNumber(data, "gross_profit"),
    purchase_spend: readNumber(data, "purchase_spend"),
    pending_online_orders: readNumber(data, "pending_online_orders"),
  };
}

export async function recordInventoryPurchase(input: {
  productId: string;
  quantity: number;
  unitCost: number;
  supplier: string;
}): Promise<InventoryPurchaseRow> {
  const { data, error } = await getSupabaseClient().rpc("record_inventory_purchase", {
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_unit_cost: input.unitCost,
    p_supplier: input.supplier,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function recordInPersonSale(input: {
  productId: string;
  quantity: number;
  customerName: string;
}): Promise<void> {
  const { error } = await getSupabaseClient().rpc("record_in_person_sale", {
    p_product_id: input.productId,
    p_quantity: input.quantity,
    p_customer_name: input.customerName,
  });
  if (error) throw new Error(error.message);
}

export async function cancelInPersonSale(saleId: string): Promise<void> {
  const { error } = await getSupabaseClient().rpc("cancel_in_person_sale", { p_sale_id: saleId });
  if (error) throw new Error(error.message);
}

export async function saveAdminProduct(input: ProductInput): Promise<AdminProduct> {
  const client = getSupabaseClient();
  const slug = input.slug ?? `${slugify(input.name)}-${crypto.randomUUID().slice(0, 8)}`;
  const values = {
    category_id: input.category_id,
    slug,
    name: input.name.trim(),
    description: input.description.trim(),
    price: input.price,
    image_url: input.image_url.trim(),
    badge: input.badge?.trim() || null,
    is_active: input.is_active,
    is_available: input.is_available,
  };
  const result = input.id
    ? await client.from("products").update(values).eq("id", input.id).select("*").single()
    : await client.from("products").insert(values).select("*").single();
  if (result.error) throw new Error(result.error.message);
  const { error: addonsError } = await client.rpc("set_product_addons", {
    p_product_id: result.data.id,
    p_addon_ids: input.addon_ids ?? [],
  });
  if (addonsError) throw new Error(addonsError.message);
  const { data: cost, error: costError } = await client
    .from("inventory_product_costs")
    .select("average_unit_cost")
    .eq("product_id", result.data.id)
    .maybeSingle();
  if (costError) throw new Error(costError.message);
  return {
    ...result.data,
    addon_ids: input.addon_ids ?? [],
    average_unit_cost: cost?.average_unit_cost ?? 0,
  };
}

export async function fetchAdminAddonOptions(): Promise<AddonOptionRow[]> {
  const { data, error } = await getSupabaseClient()
    .from("addon_options")
    .select("*")
    .order("is_active", { ascending: false })
    .order("name");
  if (error) throw new Error(error.message);
  return data;
}

export async function saveAdminAddonOption(input: AddonOptionInput): Promise<AddonOptionRow> {
  const client = getSupabaseClient();
  const values = {
    name: input.name.trim(),
    price: input.price,
    is_active: input.is_active,
  };
  const result = input.id
    ? await client.from("addon_options").update(values).eq("id", input.id).select("*").single()
    : await client.from("addon_options").insert(values).select("*").single();
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function uploadProductImage(
  file: File,
  folder: "products" | "promotions" = "products",
): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    throw new Error("Choose a JPG, PNG, or WebP image.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Product images must be 5 MB or smaller.");
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  const path = `${folder}/${crypto.randomUUID()}-${safeName}`;
  const bucket = getSupabaseClient().storage.from("product-images");
  const { error } = await bucket.upload(path, file, {
    cacheControl: "3600",
    contentType: file.type,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return bucket.getPublicUrl(path).data.publicUrl;
}

export async function fetchAdminPromotions(): Promise<PromotionRow[]> {
  const { data, error } = await getSupabaseClient()
    .from("promotions")
    .select("*")
    .order("sort_order")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data;
}

export async function saveAdminPromotion(input: PromotionInput): Promise<PromotionRow> {
  const client = getSupabaseClient();
  const values = {
    title: input.title.trim(),
    description: input.description.trim(),
    offer_label: input.offer_label?.trim() || null,
    image_url: input.image_url?.trim() || null,
    call_to_action: input.call_to_action.trim() || "Find your favorites",
    sort_order: input.sort_order,
    is_active: input.is_active,
  };
  const result = input.id
    ? await client.from("promotions").update(values).eq("id", input.id).select("*").single()
    : await client.from("promotions").insert(values).select("*").single();
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function fetchAdminDashboardSummary(): Promise<AdminDashboardSummary> {
  const { data, error } = await getSupabaseClient().rpc("admin_dashboard_summary");
  if (error) throw new Error(error.message);
  if (!isRecord(data) || !Array.isArray(data.daily_sales) || !Array.isArray(data.monthly_sales)) {
    throw new Error("The server returned an invalid dashboard summary.");
  }
  return {
    today_total_orders: readNumber(data, "today_total_orders"),
    today_sales: readNumber(data, "today_sales"),
    pending_orders: readNumber(data, "pending_orders"),
    preparing_orders: readNumber(data, "preparing_orders"),
    completed_orders: readNumber(data, "completed_orders"),
    scheduled_advance_orders: readNumber(data, "scheduled_advance_orders"),
    current_month_sales: readNumber(data, "current_month_sales"),
    daily_sales: data.daily_sales.map((point) => {
      if (!isRecord(point)) throw new Error("The server returned an invalid daily sales point.");
      return { date: readString(point, "date"), sales: readNumber(point, "sales") };
    }),
    monthly_sales: data.monthly_sales.map((point) => {
      if (!isRecord(point)) throw new Error("The server returned an invalid monthly sales point.");
      return { month: readString(point, "month"), sales: readNumber(point, "sales") };
    }),
  };
}

export async function fetchBusinessSettings(): Promise<BusinessSettingsRow> {
  const { data, error } = await getSupabaseClient()
    .from("business_settings")
    .select("*")
    .eq("id", true)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function saveBusinessSettings(
  changes: Partial<Omit<BusinessSettingsRow, "id" | "updated_at">>,
): Promise<BusinessSettingsRow> {
  const { data, error } = await getSupabaseClient()
    .from("business_settings")
    .update(changes)
    .eq("id", true)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function submitOrder(
  cart: CartItem[],
  draft: CheckoutDraft,
): Promise<CreatedOrder> {
  const { data, error } = await getSupabaseClient().rpc("create_order", {
    p_customer: {
      full_name: draft.fullName.trim(),
      mobile: draft.mobile.trim(),
      address: draft.address.trim(),
      purok_landmark: draft.purokLandmark.trim(),
      delivery_location: {
        latitude: draft.deliveryLatitude,
        longitude: draft.deliveryLongitude,
      },
    },
    p_items: cart.map(({ product, quantity, includedAddon, extraAddons }) => ({
      product_id: product.id,
      quantity,
      included_addon_id: includedAddon?.id ?? null,
      extra_addon_ids: extraAddons.map((addon) => addon.id).sort(),
    })),
    p_delivery_date: draft.deliveryDate,
    p_delivery_time: draft.deliveryTime,
    p_order_notes: draft.notes.trim(),
  });
  if (error) throw new Error(error.message);
  const order = parseOrderSummary(data, true);
  if (!("trackingToken" in order)) {
    throw new Error("The server did not return a secure order tracking link.");
  }
  return order;
}

export async function trackOrder(
  reference: string,
  trackingToken: string,
): Promise<OrderSummary> {
  const { data, error } = await getSupabaseClient().rpc("track_order", {
    p_order_reference: reference.trim(),
    p_tracking_token: trackingToken,
  });
  if (error) throw new Error(error.message);
  return parseOrderSummary(data, false);
}

export async function fetchAdminRole(userId: string): Promise<"owner" | "partner" | null> {
  const { data, error } = await getSupabaseClient()
    .from("admin_users")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.role ?? null;
}

export async function fetchAdminOrders(limit = 100): Promise<AdminOrder[]> {
  const client = getSupabaseClient();
  const { data: orders, error: ordersError } = await client
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (ordersError) throw new Error(ordersError.message);
  if (!orders.length) return [];

  const { data: items, error: itemsError } = await client
    .from("order_items")
    .select("*")
    .in("order_id", orders.map((order) => order.id));
  if (itemsError) throw new Error(itemsError.message);
  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of items) {
    const current = itemsByOrder.get(item.order_id) ?? [];
    current.push(item);
    itemsByOrder.set(item.order_id, current);
  }
  return orders.map((order) => ({ ...order, items: itemsByOrder.get(order.id) ?? [] }));
}

export async function fetchAdminNotifications(limit = 30): Promise<AdminNotification[]> {
  const { data, error } = await getSupabaseClient()
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data as AdminNotification[];
}

export async function markAdminNotificationRead(id: string): Promise<void> {
  const { error } = await getSupabaseClient()
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .is("read_at", null);
  if (error) throw new Error(error.message);
}

export async function invokeAdminNotificationFunction<T>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await getSupabaseClient().functions.invoke<T>("admin-push-subscriptions", {
    body: { action, ...payload },
  });
  if (error) throw new Error(await describeFunctionError(error));
  if (data === null) throw new Error("The notification service returned an empty response.");
  return data;
}

async function describeFunctionError(error: Error): Promise<string> {
  if (error instanceof FunctionsFetchError) {
    const cause = error.context instanceof Error ? ` ${error.context.message}` : "";
    return `Could not reach the admin-push-subscriptions Edge Function.${cause} Verify it is deployed to the same Supabase project configured in the app, then check browser Network/CORS errors.`;
  }
  if (error instanceof FunctionsHttpError || error instanceof FunctionsRelayError) {
    const response = error.context;
    if (response instanceof Response) {
      const detail = await readFunctionErrorResponse(response);
      return `${error.message} (HTTP ${response.status})${detail ? `: ${detail}` : ""}`;
    }
  }
  return error.message;
}

async function readFunctionErrorResponse(response: Response): Promise<string> {
  try {
    const body: unknown = await response.clone().json();
    if (isRecord(body)) {
      const message = body.error ?? body.message;
      if (typeof message === "string") return message;
    }
    return "";
  } catch {
    try {
      return (await response.clone().text()).slice(0, 500);
    } catch {
      return "";
    }
  }
}

export async function updateAdminOrderStatus(
  orderId: string,
  status: OrderStatus,
): Promise<OrderRow> {
  const { data, error } = await getSupabaseClient()
    .from("orders")
    .update({ status })
    .eq("id", orderId)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function signInAdmin(email: string, password: string): Promise<User> {
  const { data, error } = await getSupabaseClient().auth.signInWithPassword({
    email,
    password,
  });
  if (error) throw new Error(error.message);
  return data.user;
}

function parseOrderSummary(value: unknown, includeToken: true): CreatedOrder;
function parseOrderSummary(value: unknown, includeToken: false): OrderSummary;
function parseOrderSummary(value: unknown, includeToken: boolean): OrderSummary | CreatedOrder {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw new Error("The server returned an invalid order response.");
  }
  const reference = readString(value, "order_reference");
  const status = readString(value, "status");
  const deliveryDate = readString(value, "delivery_date");
  const deliveryTime = readString(value, "delivery_time");
  const paymentMethod = readString(value, "payment_method");
  if (!orderStatuses.includes(status as OrderStatus) || paymentMethod !== "Cash on Delivery") {
    throw new Error("The server returned an invalid order response.");
  }
  const items = value.items.map((item) => {
    if (!isRecord(item)) throw new Error("The server returned an invalid order item.");
    const addonsValue = item.addons ?? [];
    if (!Array.isArray(addonsValue)) throw new Error("The server returned an invalid order add-on list.");
    const addons = addonsValue.map((addon) => {
      if (!isRecord(addon)) throw new Error("The server returned an invalid order add-on.");
      return {
        name: readString(addon, "name"),
        price: readNumber(addon, "price"),
        included: addon.included === true,
      };
    });
    return {
      productId: readString(item, "product_id"),
      name: readString(item, "product_name"),
      image: readString(item, "product_image_url"),
      unitPrice: readNumber(item, "unit_price"),
      quantity: readNumber(item, "quantity"),
      addons,
    };
  });
  const summary: OrderSummary = {
    reference,
    status: status as OrderStatus,
    deliveryDate,
    deliveryTime: deliveryTime.slice(0, 5),
    slotIntervalMinutes: readNumber(value, "slot_interval_minutes"),
    timezone: readString(value, "timezone"),
    subtotal: readNumber(value, "subtotal"),
    deliveryFee: readNumber(value, "delivery_fee"),
    discount: readNumber(value, "discount"),
    total: readNumber(value, "total"),
    paymentMethod: "Cash on Delivery",
    items,
  };
  if (!includeToken) return summary;
  return { ...summary, trackingToken: readString(value, "tracking_token") };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: Record<string, unknown>, key: string): string {
  const field = value[key];
  if (typeof field !== "string" || field.length === 0) {
    throw new Error("The server returned an incomplete order response.");
  }
  return field;
}

function readNumber(value: Record<string, unknown>, key: string): number {
  const field = value[key];
  if (typeof field !== "number" || !Number.isFinite(field)) {
    throw new Error("The server returned an incomplete order response.");
  }
  return field;
}

function slugify(value: string): string {
  const slug = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) throw new Error("Product name must contain letters or numbers.");
  return slug;
}
