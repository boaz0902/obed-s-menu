# Obed's Menu

Mobile-first food ordering for Obed's Menu in Panabo City. The customer catalog and business settings load from Supabase; checkout creates orders through a database RPC that recalculates product and add-on prices and delivery charges on the server. Customers can pin a delivery location on the checkout map; coordinates are stored with the order for admins. Cash on delivery is the only payment method.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- A Supabase project for live ordering and admin access

## Install and run

```sh
npm install
npm run dev
npm test
npm run build
```

Copy `.env.example` to `.env.local` and set:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
VITE_GOOGLE_MAPS_API_KEY=YOUR_RESTRICTED_GOOGLE_MAPS_BROWSER_KEY
```

The Google Maps browser key is public in the built app; restrict it by HTTP referrer to your local development and production domains, and enable the Maps JavaScript API for its Google Cloud project. Google Maps may also require billing to be enabled. Never put a Supabase service-role key, VAPID private key, SMS key, or webhook secret in a `VITE_` variable or in this repository. Supabase still controls order submission; the map key alone does not grant database access.

## Supabase setup

1. Create a Supabase project. For local development, run `npx supabase init` once, then `npx supabase start`.
2. Apply the migrations in order with `npx supabase db reset` locally, or link the hosted project and run `npx supabase db push`:

   ```sh
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase db push
   ```

   The migrations create the required tables, sample catalog/settings, RLS policies, secure order RPCs, Realtime publication entries, admin workflows, product image storage, promotions, reusable product add-ons, and inventory tracking. Seed menu names, images, descriptions, and prices are examples; review and update them before launch.
3. Set `.env.local` to the project URL and publishable/anon key. For local Supabase, use the URL and anon key printed by `npx supabase status`.
4. Run database tests with `npx supabase test db` against the local Supabase stack.

For a hosted project without Docker, you can apply each SQL file in `supabase/migrations/` in filename order using the Dashboard SQL Editor. Run each migration only after the previous one succeeds. Dashboard-applied SQL is not added to the Supabase CLI migration history; do not later run `supabase db push` against that project unless its migration history has been reconciled.

The customer menu is public-read. Admins can create reusable flavor choices with names and extra-flavor prices, then assign them to individual products. Customers choose one included flavor in the cart drawer or cart page; any additional selected flavors are charged at their configured price per item. Checkout calls `create_order`, which accepts product IDs, quantities, flavor IDs, and map coordinates—not client totals—and validates assignments, coordinates, current prices, delivery fee, free-delivery eligibility, and order totals in PostgreSQL. Orders retain included/extra flavor name and price snapshots, as well as delivery coordinates. The business location on the home page uses the supplied Google Maps embed; checkout uses the Google Maps JavaScript API for its pin picker and browser-geolocation control. Delivery dates, operating days, hours, and slot alignment are validated again by the RPC. Order tracking uses a high-entropy private token; only its SHA-256 hash is stored. The token is placed in the URL fragment (not sent in HTTP requests), so customers should treat the confirmation tracking link as private.

## Admin accounts

Create the Owner and Partner accounts through Supabase Auth (invite/create the two users in the dashboard), and keep public self-registration disabled unless the business has a separate customer-auth use case. Do not build public admin registration into the app. After creating each Auth user, provision the roles in the Supabase SQL Editor using the exact email addresses:

```sql
insert into public.admin_users (user_id, role)
select id, 'owner'
from auth.users
where lower(email) = lower('owner@example.com');

insert into public.admin_users (user_id, role)
select id, 'partner'
from auth.users
where lower(email) = lower('partner@example.com');
```

The database permits only one account per role. Authenticated users cannot insert or update `admin_users`; the first Owner must be provisioned through a trusted dashboard/SQL-Editor path. The Owner can grant or revoke the Partner role through the `set_partner_admin` RPC after signing in. Both roles can manage orders and business settings. Product/category write policies are also limited to these roles.

The admin sign-in is at `/admin/login`. Admin routes verify the Supabase session and query the protected role record before rendering. The dashboard reports today's order metrics and completed-order sales; reports exclude orders that are not completed. Incoming orders and status changes use Supabase Realtime. Admins can accept, reject, cancel, and update orders, manage products, flavor choices, promotions, inventory purchases, and in-person sales, upload menu/banner images, and change operating and advance-ordering settings. Inventory tracks sellable product units, reserves stock for online orders, restores stock for rejected/cancelled orders, and calculates gross profit from weighted-average recorded purchase costs. In-person sales can be cancelled from the Inventory page to restore stock. Historical sales without recorded purchase costs do not contribute to gross profit; addon costs, delivery fees, and other operating expenses are not included. Product archival preserves order snapshots; sold-out items remain visible but cannot be added to a cart. Promotions are informational and do not alter product prices or order totals. The free-delivery threshold remains unset until the Owner configures it; the database enforces this role restriction.

## Order alerts and PWA

The admin header has an authenticated realtime inbox with an unread badge, customer name, order reference, total, and optional in-page sound. Selecting an incoming-order alert opens and highlights that order. The database already inserts the alert as part of the successful `create_order` transaction; the Phase 5 migration enriches that row and stores notification preferences, private push subscriptions, and idempotent delivery records. Returning to the foreground rechecks the admin session and reconnects Supabase Realtime.

The customer site and Obed's Admin are separate installs: the customer app starts at `/`, while the Admin app starts at `/admin/login` with its own manifest and icon. On iPhone, use Safari's Share → Add to Home Screen separately from `/` and `/admin/login`. The service worker supports app-shell caching and background push handling. Push and SMS are deliberately **off by default**. On iPhone, push subscription is available from the installed Admin Home Screen app, not an ordinary Safari tab. Push is sent to each device separately; subscriptions are private and can only be modified by the signed-in Owner or Partner through the authenticated Edge Function. SMS uses Semaphore's official `POST https://api.semaphore.co/api/v4/messages` endpoint. No SMS is sent until the Owner enables it after adding a real Semaphore API key and recipient number.

### Configure hosted Supabase notifications

1. Apply `supabase/migrations/20261211000000_notifications_pwa.sql` after the earlier migrations. Do not rerun earlier non-idempotent migrations that have already been applied.
2. Generate a VAPID public/private key pair (for example, with `npx web-push generate-vapid-keys`). In **Supabase Dashboard → Edge Functions → Secrets**, add:
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY` (server-only; never add this to a `VITE_` variable)
   - `VAPID_SUBJECT` (for example, a `mailto:` contact)
   - `PUBLIC_SITE_URL` (the deployed site origin, used for notification click-through)
   - `NOTIFICATION_WEBHOOK_SECRET` (a long random secret)
   - `SEMAPHORE_API_KEY` only after a Semaphore account is configured; SMS stays unavailable without it.

   Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Keep the service-role key server-side.
3. Deploy both functions:

   ```sh
   npx supabase functions deploy admin-push-subscriptions
   npx supabase functions deploy order-notifications
   ```

   The project config disables built-in JWT verification only for the database-webhook receiver. That endpoint independently requires the `x-notification-webhook-secret` header. The subscription-management function continues to require and verify the admin's Supabase JWT.
4. In **Database → Webhooks**, create an HTTP webhook for `public.notifications`, `INSERT` events, with URL `https://YOUR_PROJECT_REF.supabase.co/functions/v1/order-notifications`. Add the header `x-notification-webhook-secret` with the exact secret configured above. The function ignores non-incoming-order notifications.
5. Deploy the site over HTTPS, sign in as Owner or Partner, then go to **Admin → Settings → Order notifications**. Each account/device can subscribe separately. Use **Send test push** to verify device subscription and VAPID delivery independently of order webhooks. Only the Owner can enable global push or SMS settings; SMS also requires a valid Philippine recipient number and the configured Semaphore key.
6. To verify order alerts, use a test Supabase project and place a real test order after subscribing a device. Confirm one inbox item, one push per subscribed device, and—only if Semaphore is enabled—one SMS. If the test push arrives but the order push does not, check the `notifications` insert webhook and its secret/header from step 4. Semaphore messages can incur account charges. A webhook replay will not resend successful deliveries; failed deliveries can be retried without resending channels already recorded as sent.

Database checks in `supabase/tests/notifications_pwa.test.sql` cover default-off settings, private subscriptions, and server-only delivery claims. Run with `npx supabase test db` when a local Supabase/Postgres environment is available. Actual browser push and SMS delivery still require the hosted project, HTTPS, configured secrets, webhook, and real provider accounts.

## Vercel production deployment

The project is a Vite static site. `vercel.json` sends app routes to the SPA entry point and disables caching of `sw.js` so service-worker updates can be detected.

1. Run `npm ci`, `npm test`, and `npm run build`. Vite writes the deployable site to `dist/`.
2. Log in and link the Vercel project from this folder:

   ```sh
   npx vercel login
   npx vercel link
   ```

   Create/select a project named `obedmenu` if that name is available. Vercel's default domain is not guaranteed to match the project name; check **Project → Settings → Domains** after linking.
3. In **Project → Settings → Environment Variables**, set the following for **Production** (and Preview only if using a separate test Supabase project):

   | Variable | Value | Exposure |
   | --- | --- | --- |
   | `VITE_SUPABASE_URL` | `https://YOUR_PROJECT_REF.supabase.co` | Public, required |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable/anon key | Public, required |
   | `VITE_GOOGLE_MAPS_API_KEY` | Restricted browser key with Maps JavaScript API enabled | Public, required for customer location picker |

   These are Vite build-time variables and are included in browser assets. Restrict the Google Maps key to your production and preview domains and only the Maps JavaScript API. The Supabase publishable key and restricted Maps key are expected to be public; access control must come from RLS and server-side authorization. Never set the Supabase service-role key, VAPID private key, Semaphore key, or webhook secret as a Vercel `VITE_` variable. `.env.example` contains placeholders only; `.env.local` is ignored by git.
4. Deploy the production build:

   ```sh
   npx vercel --prod
   ```

   For redeployments after changing Vercel environment variables, trigger a new production build/deployment.
5. In **Supabase → Authentication → URL Configuration**, set **Site URL** to the final HTTPS domain and add that domain to the redirect URL allow list. Keep the Supabase project URL and publishable key aligned with the Vercel environment.
6. Apply any unapplied SQL migrations in filename order, once each. For hosted Dashboard SQL Editor setup, confirm each prior migration succeeded before running the next. The current migration sequence is:
   - `20250101000000_initial_schema.sql`
   - `20250101001000_seed_catalog.sql`
   - `20261210000000_admin_dashboard.sql`
   - `20261211000000_notifications_pwa.sql`
   - `20261212000000_product_addons.sql`
   - `20261213000000_cart_flavor_choices.sql`
   - `20261214000000_customer_delivery_location.sql`
   - `20261215000000_fix_order_jsonb_index.sql`
   - `20261216000000_inventory_tracking.sql`

   Do not rerun older migrations on a database where they already succeeded. Confirm RLS and Realtime publication settings, create/invite the Owner and Partner Auth users, and provision their `admin_users` roles using the Admin accounts instructions above. Update the example seeded products/prices before opening orders.
7. Deploy `admin-push-subscriptions` and `order-notifications` to the same Supabase project, set Edge Function secrets as described above, and create the `notifications` insert webhook. Push and SMS must remain unverified/off until a real test order confirms delivery.

### Stable ordering QR code

After Vercel assigns the final production domain, encode the site's root URL (for example, `https://obedmenu.vercel.app/` only if that exact domain is assigned to the project). The root route loads the current live menu, so product and price updates do not make the QR obsolete. Do not encode `localhost`, a preview deployment URL, a product-specific URL, or an order tracking link.

The final production URL has not been assigned in this workspace, so a production QR image is intentionally not generated yet. Once the domain is confirmed, generate and test a QR code containing that exact URL before printing it.

## Customer routes

- `/` — home, categories, and featured menu items
- `/menu` — live category-filtered menu
- `/cart` — cart and calculated order preview
- `/checkout` — customer details, scheduled delivery, and COD
- `/confirmation/:orderRef` — server-confirmed receipt
- `/track` — private-link order tracking

Business hours, delivery fee, free-delivery threshold, availability, timezone, operating days, and delivery slot interval live in `business_settings`. The initial values are 3:00 PM–7:00 PM, ₱15 delivery, no free-delivery threshold, `Asia/Manila`, and all seven days because weekly operating days have not been specified.

## Database checks

`supabase/tests/security.test.sql` checks RLS and table/function grants. `supabase/tests/order_creation.test.sql` checks server-side totals, included and paid flavor snapshots, map-coordinate persistence and validation, private tracking, and that order creation does not return customer PII. `supabase/tests/admin_features.test.sql` checks admin schema, report/storage permissions, and the unset free-delivery default. `supabase/tests/inventory.test.sql` checks inventory permissions, online stock reservation, cancellation restoration, cost snapshots, and oversell prevention. These tests run with `npx supabase test db`; live verification still requires applying the migrations to a configured Supabase project.

## Phase 6 readiness report

**Verified locally**

- `npm test`: 23 tests pass, covering cart/flavor pricing, stock-limited quantities, delivery coordinates, delivery scheduling and checkout validation, plus incoming-notification deduplication.
- `npm run build`: TypeScript and the Vite production build succeed.
- PWA manifest JSON, service-worker syntax, and production PWA assets were checked.
- Vercel SPA fallback and service-worker no-cache configuration are present.

**Not yet verified; required before launch**

- Responsive behavior and QR scanning on physical mobile devices.
- A real customer checkout/COD order, advance order, order tracking, and live database recalculation.
- Owner/Partner login, authorization denial cases, RLS/pgTAP tests, product/settings writes, and Realtime order updates on the hosted project.
- Push or SMS delivery from a real test order; these require deployed Edge Functions, VAPID/webhook secrets, HTTPS, and (for SMS) a configured Semaphore account.
- Vercel production deployment, final domain, and final-domain QR scan.

No production deployment or end-to-end notification delivery is claimed complete. The build currently emits a non-blocking advisory for a JavaScript chunk larger than 500 kB.
#   o b e d - s - m e n u  
 