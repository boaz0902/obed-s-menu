import { describe, expect, it } from "vitest";
import { dedupeNotifications } from "./notifications";
import type { AdminNotification } from "./backend/api";

function notification(
  id: string,
  orderId: string,
  eventType: AdminNotification["event_type"],
): AdminNotification {
  return {
    id,
    order_id: orderId,
    admin_user_id: null,
    event_type: eventType,
    message: "New order",
    payload: { order_reference: orderId },
    read_at: null,
    created_at: "2026-12-10T00:00:00Z",
  };
}

describe("admin notification deduplication", () => {
  it("keeps a single incoming alert per order but preserves distinct status events", () => {
    const rows = [
      notification("incoming-a", "order-a", "incoming_order"),
      notification("incoming-a-copy", "order-a", "incoming_order"),
      notification("status-a", "order-a", "order_status_changed"),
      notification("incoming-b", "order-b", "incoming_order"),
    ];

    expect(dedupeNotifications(rows).map(({ id }) => id)).toEqual([
      "incoming-a",
      "status-a",
      "incoming-b",
    ]);
  });
});
