export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type Table<Row, Insert = Partial<Row>, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type BusinessSettingsRow = {
  id: boolean;
  business_name: string;
  contact_number: string | null;
  location: string;
  opening_time: string;
  closing_time: string;
  timezone: string;
  delivery_fee: number;
  free_delivery_threshold: number | null;
  is_available: boolean;
  advance_ordering_enabled: boolean;
  operating_days: number[];
  slot_interval_minutes: number;
  updated_at: string;
};

export type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  note: string;
  image_url: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ProductRow = {
  id: string;
  category_id: string;
  slug: string;
  name: string;
  description: string;
  price: number;
  image_url: string;
  badge: string | null;
  sort_order: number;
  is_active: boolean;
  is_available: boolean;
  stock_quantity: number;
  inventory_tracked: boolean;
  inventory_unit: string;
  purchase_unit: string;
  low_stock_threshold: number;
  created_at: string;
  updated_at: string;
};

export type InventoryProductCostRow = {
  product_id: string;
  average_unit_cost: number;
  updated_at: string;
};

export type InventoryItemRow = {
  id: string;
  product_id: string | null;
  name: string;
  tracking_type: "piece" | "weight" | "volume" | "serving";
  base_unit: "piece" | "g" | "ml" | "serving";
  quantity_on_hand: number;
  low_stock_threshold: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ProductInventoryConfigRow = {
  product_id: string;
  inventory_mode: "none" | "direct" | "recipe";
  inventory_item_id: string | null;
  sale_mode: "standard" | "measured";
  standard_quantity: number;
  price_per_base_unit: number | null;
  updated_at: string;
};

export type ProductRecipeLineRow = {
  product_id: string;
  inventory_item_id: string;
  quantity_per_sale: number;
  created_at: string;
};

export type UniversalInventoryPurchaseRow = {
  id: string;
  inventory_item_id: string;
  legacy_purchase_id: string | null;
  base_unit: "piece" | "g" | "ml" | "serving";
  pack_count: number | null;
  purchase_unit: string;
  quantity: number | null;
  unit_cost: number | null;
  total_cost: number;
  remaining_quantity: number;
  remaining_cost: number;
  purchase_date: string;
  supplier: string;
  notes: string;
  counted_at: string | null;
  created_by: string | null;
  created_at: string;
};

export type UniversalInventoryMovementRow = {
  id: string;
  inventory_item_id: string;
  movement_type: "purchase" | "sale" | "sale_cancelled" | "adjustment";
  quantity_delta: number;
  purchase_id: string | null;
  sale_item_id: string | null;
  adjustment_id: string | null;
  inventory_unit: string;
  note: string;
  cost_amount: number;
  created_by: string | null;
  created_at: string;
};

export type InventoryPurchaseRow = {
  id: string;
  product_id: string;
  pack_count: number | null;
  purchase_unit: string;
  quantity: number | null;
  unit_cost: number | null;
  total_cost: number;
  remaining_quantity: number;
  remaining_cost: number;
  purchase_date: string;
  supplier: string;
  notes: string;
  counted_at: string | null;
  created_by: string | null;
  created_at: string;
};

export type InventorySaleRow = {
  id: string;
  source: "online" | "in_person";
  order_id: string | null;
  customer_name: string;
  status: "pending" | "completed" | "cancelled";
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
};

export type InventorySaleItemRow = {
  id: string;
  sale_id: string;
  order_item_id: string | null;
  product_id: string | null;
  product_name: string;
  inventory_unit: string;
  quantity: number;
  unit_price: number;
  unit_cost: number | null;
  cost_total: number | null;
  line_total: number;
  stock_decremented: boolean;
  created_at: string;
};

export type InventoryAdjustmentRow = {
  id: string;
  product_id: string;
  quantity: number;
  reason: "damaged" | "spoiled" | "missing" | "other";
  notes: string;
  cost_total: number;
  created_by: string | null;
  created_at: string;
};

export type InventoryMovementRow = {
  id: string;
  product_id: string;
  movement_type: "purchase" | "sale" | "sale_cancelled" | "adjustment";
  quantity_delta: number;
  purchase_id: string | null;
  sale_item_id: string | null;
  adjustment_id: string | null;
  inventory_unit: string;
  note: string;
  cost_amount: number;
  created_by: string | null;
  created_at: string;
};

export type InventorySaleCostAllocationRow = {
  sale_item_id: string;
  purchase_id: string;
  quantity: number;
  cost_amount: number;
  created_at: string;
};

export type InventoryAdjustmentCostAllocationRow = {
  adjustment_id: string;
  purchase_id: string;
  quantity: number;
  cost_amount: number;
  created_at: string;
};

export type AddonOptionRow = {
  id: string;
  name: string;
  price: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type OrderStatus =
  | "pending"
  | "accepted"
  | "preparing"
  | "ready_for_delivery"
  | "out_for_delivery"
  | "completed"
  | "rejected"
  | "cancelled";

export type OrderRow = {
  id: string;
  order_reference: string;
  customer_id: string | null;
  customer_name: string;
  customer_mobile: string;
  delivery_address: string;
  purok_landmark: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  order_notes: string;
  delivery_date: string;
  delivery_time: string;
  slot_interval_minutes: number;
  timezone: string;
  scheduled_at: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  discount: number;
  total: number;
  payment_method: "Cash on Delivery";
  tracking_token_hash: string;
  accepted_at: string | null;
  rejected_at: string | null;
  preparing_at: string | null;
  ready_for_delivery_at: string | null;
  out_for_delivery_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  status_updated_at: string;
  created_at: string;
  updated_at: string;
};

export type OrderItemRow = {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  product_image_url: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  addons: {
    id: string;
    name: string;
    price: number;
    included?: boolean;
    extra_price?: number;
  }[];
  created_at: string;
};

export type PromotionRow = {
  id: string;
  title: string;
  description: string;
  offer_label: string | null;
  image_url: string | null;
  call_to_action: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<{
        user_id: string;
        full_name: string | null;
        phone: string | null;
        created_at: string;
        updated_at: string;
      }>;
      admin_users: Table<{
        user_id: string;
        role: "owner" | "partner";
        created_at: string;
      }>;
      categories: Table<CategoryRow>;
      products: Table<ProductRow>;
      inventory_product_costs: Table<InventoryProductCostRow>;
      inventory_items: Table<InventoryItemRow>;
      product_inventory_config: Table<ProductInventoryConfigRow>;
      product_recipe_lines: Table<ProductRecipeLineRow>;
      inventory_item_purchases: Table<UniversalInventoryPurchaseRow>;
      inventory_item_movements: Table<UniversalInventoryMovementRow>;
      inventory_purchases: Table<InventoryPurchaseRow>;
      inventory_sales: Table<InventorySaleRow>;
      inventory_sale_items: Table<InventorySaleItemRow>;
      inventory_sale_cost_allocations: Table<InventorySaleCostAllocationRow>;
      inventory_adjustments: Table<InventoryAdjustmentRow>;
      inventory_adjustment_cost_allocations: Table<InventoryAdjustmentCostAllocationRow>;
      inventory_movements: Table<InventoryMovementRow>;
      addon_options: Table<AddonOptionRow>;
      product_addons: Table<{
        product_id: string;
        addon_id: string;
        created_at: string;
      }>;
      business_settings: Table<BusinessSettingsRow>;
      orders: Table<OrderRow>;
      order_items: Table<OrderItemRow>;
      promotions: Table<PromotionRow>;
      notifications: Table<{
        id: string;
        order_id: string | null;
        admin_user_id: string | null;
        event_type: "incoming_order" | "order_status_changed";
        message: string;
        payload: Json;
        read_at: string | null;
        created_at: string;
      }>;
      notification_settings: Table<{
        id: boolean;
        push_enabled: boolean;
        sms_enabled: boolean;
        sms_recipient: string | null;
        updated_at: string;
      }>;
      admin_push_subscriptions: Table<{
        id: string;
        user_id: string;
        endpoint: string;
        p256dh: string;
        auth: string;
        created_at: string;
        updated_at: string;
      }>;
      order_notification_deliveries: Table<{
        id: string;
        order_id: string;
        channel: "push" | "sms";
        recipient_key: string;
        status: "sending" | "sent" | "failed";
        attempt_count: number;
        error_message: string | null;
        sent_at: string | null;
        updated_at: string;
      }>;
    };
    Views: Record<string, never>;
    Functions: {
      create_order: {
        Args: {
          p_customer: Json;
          p_items: Json;
          p_delivery_date: string;
          p_delivery_time: string;
          p_order_notes?: string;
        };
        Returns: Json;
      };
      track_order: {
        Args: { p_order_reference: string; p_tracking_token: string };
        Returns: Json;
      };
      set_partner_admin: {
        Args: { p_user_id: string; p_enabled: boolean };
        Returns: undefined;
      };
      set_product_addons: {
        Args: { p_product_id: string; p_addon_ids: string[] };
        Returns: undefined;
      };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      is_owner: { Args: Record<string, never>; Returns: boolean };
      configure_product_inventory: {
        Args: {
          p_product_id: string;
          p_tracking_type: string;
          p_base_unit?: string | null;
          p_sale_mode?: string;
          p_standard_quantity?: number;
          p_price_per_base_unit?: number | null;
          p_low_stock_threshold?: number;
          p_recipe?: Json;
        };
        Returns: undefined;
      };
      create_inventory_item: {
        Args: { p_name: string; p_tracking_type: string; p_low_stock_threshold?: number };
        Returns: string;
      };
      update_inventory_item_details: {
        Args: {
          p_inventory_item_id: string;
          p_name: string;
          p_low_stock_threshold: number;
          p_is_active?: boolean;
        };
        Returns: undefined;
      };
      record_universal_inventory_purchase: {
        Args: {
          p_inventory_item_id: string;
          p_total_cost: number;
          p_actual_quantity?: number | null;
          p_pack_count?: number | null;
          p_purchase_date?: string;
          p_purchase_unit?: string;
          p_supplier?: string;
          p_notes?: string;
        };
        Returns: string;
      };
      count_universal_inventory_purchase: {
        Args: { p_purchase_id: string; p_actual_quantity: number };
        Returns: undefined;
      };
      record_universal_inventory_adjustment: {
        Args: {
          p_inventory_item_id: string;
          p_quantity: number;
          p_reason: string;
          p_notes?: string;
        };
        Returns: string;
      };
      admin_dashboard_summary: { Args: Record<string, never>; Returns: Json };
      record_inventory_purchase: {
        Args: {
          p_product_id: string;
          p_total_cost: number;
          p_actual_quantity?: number | null;
          p_pack_count?: number | null;
          p_purchase_date?: string;
          p_purchase_unit?: string | null;
          p_supplier?: string;
          p_notes?: string;
        };
        Returns: InventoryPurchaseRow;
      };
      count_inventory_purchase: {
        Args: { p_purchase_id: string; p_actual_quantity: number };
        Returns: InventoryPurchaseRow;
      };
      record_inventory_adjustment: {
        Args: {
          p_product_id: string;
          p_quantity: number;
          p_reason: string;
          p_notes?: string;
        };
        Returns: string;
      };
      record_in_person_sale: {
        Args: { p_items: Json; p_customer_name?: string };
        Returns: string;
      };
      cancel_in_person_sale: { Args: { p_sale_id: string }; Returns: undefined };
      admin_inventory_summary: {
        Args: { p_start_date: string; p_end_date: string };
        Returns: Json;
      };
      claim_order_notification_delivery: {
        Args: { p_order_id: string; p_channel: string; p_recipient_key: string };
        Returns: boolean;
      };
      finish_order_notification_delivery: {
        Args: {
          p_order_id: string;
          p_channel: string;
          p_recipient_key: string;
          p_success: boolean;
          p_error_message?: string | null;
        };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
