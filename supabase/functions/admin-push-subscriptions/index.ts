import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = requiredEnv("SUPABASE_URL");
const serviceRoleKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
const service = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Sign in as an authorized admin." }, 401);
  const { data: { user }, error: authError } = await service.auth.getUser(token);
  if (authError || !user) return json({ error: "Your admin session is invalid or expired." }, 401);

  const { data: admin, error: roleError } = await service
    .from("admin_users")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle();
  if (roleError) return json({ error: "Could not verify admin authorization." }, 500);
  if (!admin || (admin.role !== "owner" && admin.role !== "partner")) {
    return json({ error: "Admin access is required." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: "A valid JSON request is required." }, 400);
  }

  switch (body.action) {
    case "settings":
      return await readSettings(admin.role);
    case "save-settings":
      return await saveSettings(admin.role, body);
    case "subscribe":
      return await saveSubscription(user.id, body.subscription);
    case "unsubscribe":
      return await removeSubscription(user.id, body.endpoint);
    case "test-push":
      return await sendTestPush(user.id);
    case "push-key": {
      const key = Deno.env.get("VAPID_PUBLIC_KEY");
      if (!key || !hasPushConfiguration()) {
        return json({ error: "Push notifications are not configured on the server." }, 503);
      }
      return json({ publicKey: key });
    }
    default:
      return json({ error: "Unsupported notification action." }, 400);
  }
});

async function sendTestPush(userId: string) {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  const siteUrl = getPublicSiteUrl();
  if (!publicKey || !privateKey || !subject || !siteUrl) {
    return json({ error: "Push notifications are not configured on the server." }, 503);
  }

  const { data: subscriptions, error } = await service
    .from("admin_push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("user_id", userId);
  if (error) return json({ error: "Could not load this admin account's push subscriptions." }, 500);
  if (!subscriptions?.length) {
    return json({ error: "Subscribe this device to push notifications before sending a test." }, 409);
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  const payload = JSON.stringify({
    title: "Obed's Menu push test",
    body: "Push notifications are working on this device.",
    url: `${siteUrl}/admin/settings`,
    tag: `push-test-${crypto.randomUUID()}`,
  });
  let sent = 0;
  let failed = false;
  for (const subscription of subscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload);
      sent += 1;
    } catch (cause) {
      const error = cause as { statusCode?: number; message?: string };
      if (error.statusCode === 404 || error.statusCode === 410) {
        const { error: deleteError } = await service
          .from("admin_push_subscriptions")
          .delete()
          .eq("id", subscription.id);
        if (deleteError) console.error("Could not remove an expired test-push subscription.", deleteError.message);
      }
      console.error("Test push delivery failed.", subscription.id, error.statusCode, error.message);
      failed = true;
    }
  }
  if (failed) {
    return json({ error: `Test push delivery failed for one or more devices (${sent} sent).` }, 502);
  }
  return json({ sent });
}

async function readSettings(role: "owner" | "partner") {
  const [
    { data: settings, error },
    { data: subscriptions, error: subscriptionError },
    { data: admins, error: adminsError },
  ] =
    await Promise.all([
      service.from("notification_settings").select("push_enabled,sms_enabled,sms_recipient").eq("id", true).single(),
      service.from("admin_push_subscriptions").select("user_id"),
      service.from("admin_users").select("user_id,role"),
    ]);
  if (error || subscriptionError || adminsError) return json({ error: "Could not load notification settings." }, 500);
  if (!settings) return json({ error: "Notification settings have not been initialized." }, 500);

  const roleByUser = new Map((admins ?? []).map((admin) => [admin.user_id, admin.role]));
  const counts = new Map<"owner" | "partner", number>([["owner", 0], ["partner", 0]]);
  for (const subscription of subscriptions ?? []) {
    const subscriptionRole = roleByUser.get(subscription.user_id);
    if (subscriptionRole === "owner" || subscriptionRole === "partner") {
      counts.set(subscriptionRole, (counts.get(subscriptionRole) ?? 0) + 1);
    }
  }

  return json({
    push_enabled: settings.push_enabled,
    sms_enabled: settings.sms_enabled,
    sms_recipient: role === "owner" ? settings.sms_recipient : null,
    push_configured: hasPushConfiguration(),
    sms_configured: Boolean(Deno.env.get("SEMAPHORE_API_KEY")),
    devices: [
      { role: "owner", count: counts.get("owner") ?? 0 },
      { role: "partner", count: counts.get("partner") ?? 0 },
    ],
  });
}

async function saveSettings(role: "owner" | "partner", body: Record<string, unknown>) {
  if (role !== "owner") return json({ error: "Only the Owner can change notification settings." }, 403);
  const pushEnabled = body.push_enabled;
  const smsEnabled = body.sms_enabled;
  const smsRecipient = typeof body.sms_recipient === "string"
    ? body.sms_recipient.trim().replace(/[ \t()-]/g, "")
    : "";
  if (typeof pushEnabled !== "boolean" || typeof smsEnabled !== "boolean") {
    return json({ error: "Notification switches must be enabled or disabled." }, 400);
  }
  if (pushEnabled && !hasPushConfiguration()) {
    return json({ error: "Configure the VAPID keys, VAPID_SUBJECT, and PUBLIC_SITE_URL in Supabase Edge Function secrets before enabling push." }, 400);
  }
  if (smsEnabled && !Deno.env.get("SEMAPHORE_API_KEY")) {
    return json({ error: "Add the Semaphore API key to Supabase Edge Function secrets before enabling SMS." }, 400);
  }
  if (smsRecipient && !/^(\+639\d{9}|09\d{9})$/.test(smsRecipient)) {
    return json({ error: "Enter a Philippine mobile number in 09XXXXXXXXX or +639XXXXXXXXX format." }, 400);
  }
  if (smsEnabled && !smsRecipient) {
    return json({ error: "Enter a Philippine mobile number in 09XXXXXXXXX or +639XXXXXXXXX format." }, 400);
  }

  const { data, error } = await service
    .from("notification_settings")
    .update({
      push_enabled: pushEnabled,
      sms_enabled: smsEnabled,
      sms_recipient: smsRecipient || null,
    })
    .eq("id", true)
    .select("push_enabled,sms_enabled,sms_recipient")
    .single();
  if (error) return json({ error: "Could not save notification settings." }, 500);
  return json(data);
}

async function saveSubscription(userId: string, value: unknown) {
  if (!isRecord(value)
    || typeof value.endpoint !== "string"
    || !isPushServiceEndpoint(value.endpoint)
    || !isRecord(value.keys)
    || typeof value.keys.p256dh !== "string"
    || typeof value.keys.auth !== "string") {
    return json({ error: "The browser provided an invalid push subscription." }, 400);
  }
  const { data: existing, error: lookupError } = await service
    .from("admin_push_subscriptions")
    .select("user_id")
    .eq("endpoint", value.endpoint)
    .maybeSingle();
  if (lookupError) return json({ error: "Could not verify the existing device subscription." }, 500);
  if (existing && existing.user_id !== userId) {
    return json({ error: "This browser subscription belongs to the other admin account. Unsubscribe it there first." }, 409);
  }
  const { error } = await service.from("admin_push_subscriptions").upsert({
    user_id: userId,
    endpoint: value.endpoint,
    p256dh: value.keys.p256dh,
    auth: value.keys.auth,
  }, { onConflict: "endpoint" });
  if (error) return json({ error: "Could not save this device's push subscription." }, 500);
  return json({ subscribed: true });
}

async function removeSubscription(userId: string, endpoint: unknown) {
  if (typeof endpoint !== "string" || !isPushServiceEndpoint(endpoint)) {
    return json({ error: "The browser provided an invalid push endpoint." }, 400);
  }
  const { data: existing, error: lookupError } = await service
    .from("admin_push_subscriptions")
    .select("user_id")
    .eq("endpoint", endpoint)
    .maybeSingle();
  if (lookupError) return json({ error: "Could not verify this device's push subscription." }, 500);
  if (existing && existing.user_id !== userId) {
    return json({ error: "This browser subscription belongs to the other admin account. Remove it from that account first." }, 403);
  }
  const { error } = await service
    .from("admin_push_subscriptions")
    .delete()
    .eq("user_id", userId)
    .eq("endpoint", endpoint);
  if (error) return json({ error: "Could not remove this device's push subscription." }, 500);
  return json({ subscribed: false });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPushServiceEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && (!url.port || url.port === "443")
      && (
        host === "fcm.googleapis.com"
        || host === "updates.push.services.mozilla.com"
        || host === "web.push.apple.com"
        || host.endsWith(".notify.windows.com")
      );
  } catch {
    return false;
  }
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

function hasPushConfiguration(): boolean {
  return Boolean(
    Deno.env.get("VAPID_PUBLIC_KEY")
    && Deno.env.get("VAPID_PRIVATE_KEY")
    && Deno.env.get("VAPID_SUBJECT")
    && getPublicSiteUrl()
  );
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing Edge Function secret: ${name}`);
  return value;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
