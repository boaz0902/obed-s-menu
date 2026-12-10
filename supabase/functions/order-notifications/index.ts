import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = requiredEnv("SUPABASE_URL");
const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
const webhookSecret = Deno.env.get("NOTIFICATION_WEBHOOK_SECRET");
const service = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

type WebhookNotification = {
  id: string;
  order_id: string | null;
  event_type: string;
};

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!webhookSecret || request.headers.get("x-notification-webhook-secret") !== webhookSecret) {
    return json({ error: "Unauthorized webhook." }, 401);
  }

  let event: { type?: string; record?: WebhookNotification };
  try {
    event = await request.json();
  } catch {
    return json({ error: "Invalid webhook payload." }, 400);
  }
  const notification = event.record;
  if (event.type !== "INSERT" || !notification || notification.event_type !== "incoming_order") {
    return json({ ignored: true });
  }
  if (!notification.order_id) return json({ error: "Incoming order notification has no order id." }, 400);

  const [{ data: order, error: orderError }, { data: settings, error: settingsError }] = await Promise.all([
    service.from("orders")
      .select("id,order_reference,customer_name,total")
      .eq("id", notification.order_id)
      .single(),
    service.from("notification_settings")
      .select("push_enabled,sms_enabled,sms_recipient")
      .eq("id", true)
      .single(),
  ]);
  if (orderError || settingsError || !order || !settings) {
    console.error("Could not load new-order notification data.", orderError?.message, settingsError?.message);
    return json({ error: "Could not load notification data." }, 500);
  }

  let failed = false;
  if (settings.push_enabled) {
    failed = await deliverPush(order) || failed;
  }
  if (settings.sms_enabled && settings.sms_recipient) {
    failed = await deliverSms(order, settings.sms_recipient) || failed;
  }

  if (failed) return json({ error: "One or more notification deliveries failed." }, 502);
  return json({ processed: true });
});

async function deliverPush(order: {
  id: string;
  order_reference: string;
  customer_name: string;
  total: number;
}): Promise<boolean> {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  if (!publicKey || !privateKey || !subject) {
    console.error("Push is enabled but VAPID secrets are incomplete.");
    return true;
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);

  const { data: subscriptions, error } = await service
    .from("admin_push_subscriptions")
    .select("id,endpoint,p256dh,auth");
  if (error) {
    console.error("Could not load push subscriptions.", error.message);
    return true;
  }

  const siteUrl = getPublicSiteUrl();
  if (!siteUrl) {
    console.error("Push is enabled but PUBLIC_SITE_URL is missing or invalid.");
    return true;
  }
  const payload = JSON.stringify({
    title: "A new order just arrived",
    body: `${order.customer_name} · ${order.order_reference} · ₱${Number(order.total).toFixed(2)}`,
    url: `${siteUrl}/admin/orders?orderRef=${encodeURIComponent(order.order_reference)}`,
    tag: `order-${order.id}`,
  });
  let failed = false;

  for (const subscription of subscriptions ?? []) {
    const recipientKey = await sha256(subscription.endpoint);
    if (!await claim(order.id, "push", recipientKey)) continue;
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload);
      await finish(order.id, "push", recipientKey, true);
    } catch (cause) {
      const error = cause as { statusCode?: number; message?: string };
      if (error.statusCode === 404 || error.statusCode === 410) {
        await service.from("admin_push_subscriptions").delete().eq("id", subscription.id);
      }
      const message = error.message ?? "Push provider rejected the notification.";
      console.error("Push delivery failed.", subscription.id, error.statusCode, message);
      await finish(order.id, "push", recipientKey, false, message);
      failed = true;
    }
  }
  return failed;
}

async function deliverSms(
  order: { id: string; order_reference: string; customer_name: string; total: number },
  recipient: string,
): Promise<boolean> {
  const apiKey = Deno.env.get("SEMAPHORE_API_KEY");
  const recipientKey = await sha256(recipient);
  if (!await claim(order.id, "sms", recipientKey)) return false;
  if (!apiKey) {
    await finish(order.id, "sms", recipientKey, false, "Semaphore API key is not configured.");
    return true;
  }

  try {
    const form = new URLSearchParams({
      apikey: apiKey,
      number: recipient,
      message: `Obed's Menu: New order ${order.order_reference} from ${order.customer_name}. Total ₱${Number(order.total).toFixed(2)}.`,
    });
    const response = await fetch("https://api.semaphore.co/api/v4/messages", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const result: unknown = await response.json();
    if (!response.ok || !semaphoreAccepted(result)) {
      throw new Error(`Semaphore rejected the request (HTTP ${response.status}).`);
    }
    await finish(order.id, "sms", recipientKey, true);
    return false;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Semaphore delivery failed.";
    console.error("Semaphore SMS delivery failed.", order.order_reference, message);
    await finish(order.id, "sms", recipientKey, false, message);
    return true;
  }
}

async function claim(orderId: string, channel: "push" | "sms", recipientKey: string): Promise<boolean> {
  const { data, error } = await service.rpc("claim_order_notification_delivery", {
    p_order_id: orderId,
    p_channel: channel,
    p_recipient_key: recipientKey,
  });
  if (error) throw new Error(`Could not claim ${channel} delivery: ${error.message}`);
  return data === true;
}

async function finish(
  orderId: string,
  channel: "push" | "sms",
  recipientKey: string,
  success: boolean,
  errorMessage?: string,
) {
  const { error } = await service.rpc("finish_order_notification_delivery", {
    p_order_id: orderId,
    p_channel: channel,
    p_recipient_key: recipientKey,
    p_success: success,
    p_error_message: errorMessage ?? null,
  });
  if (error) throw new Error(`Could not record ${channel} delivery: ${error.message}`);
}

function semaphoreAccepted(value: unknown): boolean {
  const statuses = Array.isArray(value) ? value : [value];
  return statuses.length > 0 && statuses.every((item) =>
    typeof item === "object"
      && item !== null
      && "status" in item
      && typeof item.status === "string"
      && ["queued", "pending", "sent"].includes(item.status.toLowerCase())
  );
}

function getPublicSiteUrl(): string | null {
  const value = Deno.env.get("PUBLIC_SITE_URL");
  if (!value) return null;
  try {
    const url = new URL(value);
    const secure = url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
    if (!secure || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing Edge Function secret: ${name}`);
  return value;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
