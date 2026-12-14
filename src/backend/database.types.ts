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
  created_at: string;
  updated_at: string;
};

export type InventoryProductCostRow = {
  product_id: string;
  average_unit_cost: number;
  updated_at: string;
};

export type InventoryPurchaseRow = {
  id: string;
  product_id: string;
  quantity: number;
  unit_cost: number;
  supplier: string;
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
  cancelled_at: string | null;
};

export type InventorySaleItemRow = {
  id: string;
  sale_id: string;
  order_item_id: string | null;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  unit_cost: number | null;
  line_total: number;
  stock_decremented: boolean;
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
      inventory_purchases: Table<InventoryPurchaseRow>;
      inventory_sales: Table<InventorySaleRow>;
      inventory_sale_items: Table<InventorySaleItemRow>;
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
      admin_dashboard_summary: { Args: Record<string, never>; Returns: Json };
      record_inventory_purchase: {
        Args: {
          p_product_id: string;
          p_quantity: number;
          p_unit_cost: number;
          p_supplier?: string;
        };
        Returns: InventoryPurchaseRow;
      };
      record_in_person_sale: {
        Args: { p_product_id: string; p_quantity: number; p_customer_name?: string };
        Returns: string;
      };
      cancel_in_person_sale: { Args: { p_sale_id: string }; Returns: undefined };
      admin_inventory_summary: { Args: Record<string, never>; Returns: Json };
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
