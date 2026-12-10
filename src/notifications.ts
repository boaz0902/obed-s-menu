import type { AdminNotification } from "./backend/api";

export function dedupeNotifications(rows: AdminNotification[]): AdminNotification[] {
  const seenIds = new Set<string>();
  const seenIncomingOrders = new Set<string>();
  return rows.filter((row) => {
    if (seenIds.has(row.id)) return false;
    seenIds.add(row.id);
    if (row.event_type === "incoming_order" && row.order_id) {
      if (seenIncomingOrders.has(row.order_id)) return false;
      seenIncomingOrders.add(row.order_id);
    }
    return true;
  });
}
