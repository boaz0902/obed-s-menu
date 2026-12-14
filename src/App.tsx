import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Archive,
  BarChart3,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  ChevronDown,
  Clock3,
  ImagePlus,
  LogOut,
  MapPin,
  Menu as MenuIcon,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { formatPrice, type Product, type ProductAddon } from "./data";
import { LocationPicker } from "./LocationPicker";
import { dedupeNotifications } from "./notifications";
import {
  fetchAdminOrders,
  fetchAdminDashboardSummary,
  fetchAdminInventorySummary,
  fetchAdminAddonOptions,
  fetchAdminNotifications,
  fetchAdminProducts,
  fetchInventoryHistory,
  fetchAdminPromotions,
  fetchAdminRole,
  invokeAdminNotificationFunction,
  markAdminNotificationRead,
  orderStatuses,
  saveAdminProduct,
  saveAdminAddonOption,
  saveAdminPromotion,
  cancelInPersonSale,
  recordInPersonSale,
  recordInventoryPurchase,
  signInAdmin,
  submitOrder,
  trackOrder,
  updateAdminOrderStatus,
  uploadProductImage,
  type AdminDashboardSummary,
  type AdminInventorySummary,
  type AdminProduct,
  type AdminOrder,
  type AdminNotification,
  type AdminInventorySale,
  type NotificationAdminSettings,
  type OrderSummary,
} from "./backend/api";
import { useBackend } from "./backend/BackendContext";
import type {
  AddonOptionRow,
  BusinessSettingsRow,
  InventoryPurchaseRow,
  OrderStatus,
  PromotionRow,
} from "./backend/database.types";
import { getSupabaseClient, isSupabaseConfigured } from "./backend/supabase";
import {
  calculateOrderTotals,
  formatClock,
  formatDeliveryDate,
  formatOperatingHours,
  formatDeliveryTime,
  hasMissingIncludedAddon,
  getAvailableDeliveryTimes,
  getManilaDateTime,
  getNextAvailableDeliverySlot,
  orderingConfig,
  parseFreeDeliveryThreshold,
  removeCartItem,
  getCartItemKey,
  updateCartFlavorChoices,
  updateCartQuantity,
  validateCheckoutDraft,
  type CartItem,
  type CheckoutDraft,
  type CheckoutErrors,
  type OrderTotals,
} from "./ordering";
import type { Session } from "@supabase/supabase-js";

type CartLine = CartItem;
type AdminPage = "Dashboard" | "Orders" | "Products" | "Inventory" | "Promotions" | "Settings";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type InstallAppContextValue = {
  canInstall: boolean;
  installed: boolean;
  installError: string;
  install: () => Promise<void>;
};

const InstallAppContext = createContext<InstallAppContextValue>({
  canInstall: false,
  installed: false,
  installError: "",
  install: async () => {},
});

const reveal = {
  hidden: { opacity: 0, y: 22 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } },
};

function App() {
  const { status, error, catalog, promotions, settings, ordering } = useBackend();
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() =>
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  const [installError, setInstallError] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const location = useLocation();
  const closeCartDrawer = useCallback(() => setCartDrawerOpen(false), []);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setInstalled(true);
      setInstallError("");
    };
    window.addEventListener("beforeinstallprompt", handleInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      setInstallError("");
      if (choice.outcome === "accepted") setInstalled(true);
    } catch (cause) {
      setInstallError(cause instanceof Error ? cause.message : "Could not open the installation prompt.");
    }
  }, [installPrompt]);

  const count = cart.reduce((total, item) => total + item.quantity, 0);
  const threshold = settings.free_delivery_threshold;
  const totals = calculateOrderTotals(cart, threshold, settings.delivery_fee);

  const addToCart = (product: Product) => addProductToCart(product, null, []);

  const addProductToCart = (
    product: Product,
    includedAddon: ProductAddon | null,
    extraAddons: ProductAddon[],
  ) => {
    setCart((current) => updateCartQuantity(current, product, 1, includedAddon, extraAddons));
    setCartDrawerOpen(true);
  };

  const changeQuantity = (cartItemKey: string, change: number) =>
    setCart((current) => {
      const item = current.find((line) => getCartItemKey(line) === cartItemKey);
      return item
        ? updateCartQuantity(current, item.product, change, item.includedAddon, item.extraAddons)
        : current;
    });

  const changeCartFlavorChoices = (
    cartItemKey: string,
    includedAddon: ProductAddon | null,
    extraAddons: ProductAddon[],
  ) => setCart((current) => updateCartFlavorChoices(current, cartItemKey, includedAddon, extraAddons));

  const removeItem = (cartItemKey: string) =>
    setCart((current) => removeCartItem(current, cartItemKey));

  const isAdmin = location.pathname.startsWith("/admin");

  useEffect(() => {
    const manifestLink = document.querySelector<HTMLLinkElement>("#app-manifest");
    const touchIconLink = document.querySelector<HTMLLinkElement>("#app-touch-icon");
    const appleTitle = document.querySelector<HTMLMetaElement>("#apple-mobile-web-app-title");
    if (!manifestLink || !touchIconLink || !appleTitle) {
      throw new Error("The app installation metadata is missing from the document head.");
    }

    manifestLink.href = isAdmin ? "/admin-manifest.webmanifest" : "/manifest.webmanifest";
    touchIconLink.href = isAdmin ? "/icons/obed-admin-180.png" : "/icons/obed-menu-180.png";
    appleTitle.content = isAdmin ? "Admin" : "Obed's Menu";
    document.title = isAdmin ? "Obed's Admin" : "Obed's Menu — A little something special";
  }, [isAdmin]);

  return (
    <InstallAppContext.Provider value={{
      canInstall: Boolean(installPrompt),
      installed,
      installError,
      install,
    }}>
    <div className={isAdmin ? "app admin-app" : "app"}>
      <ScrollToTop />
      <InstallAppPrompt />
      {!isAdmin && (
        <>
          <Header
            count={count}
            cartOpen={cartDrawerOpen}
            mobileMenu={mobileMenu}
            onToggleMenu={() => setMobileMenu((open) => !open)}
            onCloseMenu={() => setMobileMenu(false)}
            onOpenCart={() => setCartDrawerOpen(true)}
          />
          {status !== "ready" && (
            <div className={`backend-notice ${status === "error" ? "error-notice" : ""}`} role="status">
              {status === "unconfigured"
                ? "Preview menu only — Supabase is not configured, so orders cannot be submitted."
                : status === "loading"
                  ? "Connecting to the live menu…"
                  : `The live menu is unavailable. ${error}`}
            </div>
          )}
          {status === "ready" && !settings.is_available && (
            <div className="backend-notice" role="status">Online ordering is temporarily unavailable.</div>
          )}
          <CartDrawer
            open={cartDrawerOpen}
            onClose={closeCartDrawer}
            cart={cart}
            totals={totals}
            threshold={threshold}
            onChangeQuantity={changeQuantity}
            onRemove={removeItem}
            onFlavorChoicesChange={changeCartFlavorChoices}
          />
        </>
      )}
      <Routes>
        <Route
          path="/"
          element={
            <Home
              addToCart={addToCart}
              threshold={threshold}
              products={catalog.products}
              categories={catalog.categories}
              ordering={ordering}
              settings={settings}
              promotion={promotions[0]}
            />
          }
        />
        <Route
          path="/menu"
          element={<MenuPage addToCart={addToCart} products={catalog.products} categories={catalog.categories} />}
        />
        <Route
          path="/cart"
          element={
            <CartPage
              cart={cart}
              totals={totals}
              threshold={threshold}
              onChangeQuantity={changeQuantity}
              onRemove={removeItem}
              onFlavorChoicesChange={changeCartFlavorChoices}
            />
          }
        />
        <Route
          path="/checkout"
          element={
            <CheckoutPage
              cart={cart}
              totals={totals}
              threshold={threshold}
              ordering={ordering}
              backendReady={status === "ready" && settings.is_available}
              onOrderPlaced={() => setCart([])}
            />
          }
        />
        <Route path="/track" element={<TrackingPage ordering={ordering} />} />
        <Route path="/confirmation/:orderRef" element={<OrderConfirmationPage />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route path="/admin/*" element={<AdminRoute />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </div>
    </InstallAppContext.Provider>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}

function InstallAppPrompt() {
  const { canInstall, installed, installError, install } = useContext(InstallAppContext);
  const { pathname } = useLocation();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [canInstall]);
  if (!canInstall || installed || pathname.startsWith("/admin") || dismissed) return null;
  return (
    <aside className="pwa-install-banner" aria-label="Install Obed's Menu">
      <span className="pwa-install-icon"><Smartphone size={17} /></span>
      <span><b>Take us with you</b><small>{installError || "Install Obed's Menu on this device."}</small></span>
      <button type="button" className="pwa-install-action" onClick={() => void install()}>Install</button>
      <button type="button" className="pwa-install-dismiss" aria-label="Dismiss install prompt" onClick={() => setDismissed(true)}><X size={15} /></button>
    </aside>
  );
}

function Header({
  count,
  cartOpen,
  mobileMenu,
  onToggleMenu,
  onCloseMenu,
  onOpenCart,
}: {
  count: number;
  cartOpen: boolean;
  mobileMenu: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onOpenCart: () => void;
}) {
  const nav = [
    { to: "/", text: "Home" },
    { to: "/menu", text: "The menu" },
    { to: "/track", text: "Track order" },
  ];
  return (
    <header className="site-header">
      <div className="header-inner">
        <Link to="/" className="brand" aria-label="Obed's Menu home" onClick={onCloseMenu}>
          <span className="brand-mark">o<span>.</span></span>
          <span className="brand-name">obed&apos;s <i>menu</i></span>
        </Link>
        <nav className={mobileMenu ? "main-nav nav-open" : "main-nav"} aria-label="Main navigation">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              onClick={onCloseMenu}
              className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}
            >
              {item.text}
            </NavLink>
          ))}
          <Link className="mobile-cart-link" to="/cart" onClick={onCloseMenu}>
            Your bag {count > 0 && <span>{count}</span>}
          </Link>
        </nav>
        <div className="header-actions">
          <button
            type="button"
            className="cart-button"
            aria-label={`Open shopping bag, ${count} items`}
            aria-controls="cart-drawer"
            aria-expanded={cartOpen}
            onClick={onOpenCart}
          >
            <ShoppingBag size={17} strokeWidth={1.6} />
            <span>Bag</span>
            <b>{count.toString().padStart(2, "0")}</b>
          </button>
          <button
            className="menu-toggle"
            type="button"
            aria-label={mobileMenu ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenu}
            onClick={onToggleMenu}
          >
            {mobileMenu ? <X size={21} /> : <MenuIcon size={21} />}
          </button>
        </div>
      </div>
    </header>
  );
}

function CartDrawer({
  open,
  onClose,
  cart,
  totals,
  threshold,
  onChangeQuantity,
  onRemove,
  onFlavorChoicesChange,
}: {
  open: boolean;
  onClose: () => void;
  cart: CartLine[];
  totals: OrderTotals;
  threshold: number | null;
  onChangeQuantity: (id: string, change: number) => void;
  onRemove: (id: string) => void;
  onFlavorChoicesChange: (
    id: string,
    includedAddon: ProductAddon | null,
    extraAddons: ProductAddon[],
  ) => void;
}) {
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      const dialog = document.getElementById("cart-drawer");
      const focusable = dialog?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="cart-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.aside
            id="cart-drawer"
            className="cart-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cart-drawer-title"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.28, ease: "easeOut" }}
          >
            <header className="cart-drawer-header">
              <div><span className="eyebrow">YOUR LITTLE COLLECTION</span><h2 id="cart-drawer-title">Your bag <span>({cart.reduce((sum, item) => sum + item.quantity, 0)})</span></h2></div>
              <button type="button" className="drawer-close" aria-label="Close shopping bag" onClick={onClose} autoFocus><X size={19} /></button>
            </header>
            {cart.length === 0 ? (
              <div className="drawer-empty"><ShoppingBag size={34} strokeWidth={1.2} /><h3>A little empty in here.</h3><p>Find something delicious to make it yours.</p><Link className="button button-gold" to="/menu" onClick={onClose}>Browse the menu <ArrowRight size={15} /></Link></div>
            ) : (
              <>
                {hasMissingIncludedAddon(cart) && <p className="cart-flavor-required" role="status">Choose one included flavor for each item before checkout.</p>}
                <div className="cart-drawer-items">
                  {cart.map((item) => {
                    const { product, quantity, extraAddons } = item;
                    const cartItemKey = getCartItemKey(item);
                    const unitPrice = product.price + extraAddons.reduce((sum, addon) => sum + addon.price, 0);
                    return (
                      <article className="drawer-line" key={cartItemKey}>
                        <img src={product.image} alt="" />
                        <div className="drawer-line-info">
                          <span className="product-category">{product.category}</span>
                          <b>{product.name}</b>
                          <strong>{formatPrice(unitPrice * quantity)}</strong>
                          <CartFlavorControls
                            item={item}
                            onChange={(included, extras) => onFlavorChoicesChange(cartItemKey, included, extras)}
                          />
                          <div className="quantity-control"><button type="button" aria-label={`Remove one ${product.name}`} onClick={() => onChangeQuantity(cartItemKey, -1)}><Minus size={12} /></button><span>{quantity}</span><button type="button" aria-label={`Add one ${product.name}`} onClick={() => onChangeQuantity(cartItemKey, 1)}><Plus size={12} /></button></div>
                        </div>
                        <button type="button" className="remove-line" aria-label={`Remove ${product.name} from bag`} onClick={() => onRemove(cartItemKey)}><Trash2 size={15} /></button>
                      </article>
                    );
                  })}
                </div>
                <div className="cart-drawer-bottom">
                  <OrderTotalsSummary totals={totals} threshold={threshold} />
                  <Link className="button button-outline button-full" to="/cart" onClick={onClose}>View your bag</Link>
                  <Link className="button button-gold button-full" to={hasMissingIncludedAddon(cart) ? "/cart" : "/checkout"} onClick={onClose}>
                    {hasMissingIncludedAddon(cart) ? "Choose flavors in your bag" : "Continue to checkout"} <ArrowRight size={15} />
                  </Link>
                  <p>Cash on delivery only · Pay when it arrives</p>
                </div>
              </>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function CartFlavorControls({
  item,
  onChange,
}: {
  item: CartLine;
  onChange: (includedAddon: ProductAddon | null, extraAddons: ProductAddon[]) => void;
}) {
  const options = item.product.addons ?? [];
  if (options.length === 0) return null;

  const includedId = item.includedAddon?.id ?? "";
  const extraIds = new Set(item.extraAddons.map((addon) => addon.id));
  const extraOptions = options.filter((addon) => addon.id !== includedId);

  return (
    <div className="cart-flavor-controls">
      <fieldset className="cart-flavor-group">
        <legend>Choose 1 flavor <span>included</span></legend>
        {options.map((addon) => (
          <label key={`included-${addon.id}`}>
            <input
              type="radio"
              name={`included-flavor-${getCartItemKey(item)}`}
              checked={includedId === addon.id}
              onChange={() => onChange(
                addon,
                item.extraAddons.filter((extra) => extra.id !== addon.id),
              )}
            />
            <span>{addon.name}</span>
          </label>
        ))}
        {!item.includedAddon && <small className="cart-flavor-prompt">Choose one flavor to continue.</small>}
      </fieldset>
      {extraOptions.length > 0 && (
        <fieldset className="cart-flavor-group cart-extra-flavors">
          <legend>Add extra flavors</legend>
          {extraOptions.map((addon) => (
            <label key={`extra-${addon.id}`}>
              <input
                type="checkbox"
                checked={extraIds.has(addon.id)}
                onChange={(event) => onChange(
                  item.includedAddon,
                  event.target.checked
                    ? [...item.extraAddons, addon]
                    : item.extraAddons.filter((extra) => extra.id !== addon.id),
                )}
              />
              <span>{addon.name}</span>
              <b>+{formatPrice(addon.price)}</b>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

function OrderTotalsSummary({
  totals,
  threshold,
}: {
  totals: OrderTotals;
  threshold: number | null;
}) {
  const { settings } = useBackend();
  return (
    <div className="drawer-summary">
      <div className="summary-row"><span>Subtotal</span><b>{formatPrice(totals.subtotal)}</b></div>
      <div className="summary-row"><span>Delivery</span><b>{totals.deliveryFee === 0 ? "Free" : formatPrice(totals.deliveryFee)}</b></div>
      <div className="summary-total"><span>Total</span><b>{formatPrice(totals.total)}</b></div>
      {totals.qualifiesForFreeDelivery ? (
        <p className="free-delivery-message">You&apos;ve unlocked free delivery.</p>
      ) : threshold !== null && totals.amountUntilFreeDelivery !== null ? (
        <p className="free-delivery-message">Add {formatPrice(totals.amountUntilFreeDelivery)} more for free delivery.</p>
      ) : (
        <p className="free-delivery-message">A flat {formatPrice(settings.delivery_fee)} delivery fee applies.</p>
      )}
    </div>
  );
}

function Home({
  addToCart,
  threshold,
  products,
  categories,
  ordering,
  settings,
  promotion,
}: {
  addToCart: (product: Product) => void;
  threshold: number | null;
  products: Product[];
  categories: { id: string; name: string; note: string; number: string; image: string }[];
  ordering: typeof orderingConfig;
  settings: BusinessSettingsRow;
  promotion?: PromotionRow;
}) {
  const navigate = useNavigate();
  const featured = products.slice(0, 3);
  return (
    <main>
      <section className="hero">
        <div className="hero-grain" />
        <div className="hero-copy">
          <motion.div initial="hidden" animate="visible" variants={reveal}>
            <span className="eyebrow"><span className="eyebrow-line" /> A little something special</span>
            <h1>Good food.<br /><em>Good mood.</em></h1>
            <p className="hero-description">
              Your neighborhood favorites, made fresh and delivered with a little extra love.
            </p>
            <div className="hero-buttons">
              <Link to="/menu" className="button button-gold">
                Explore the menu <ArrowUpRight size={16} />
              </Link>
              <a className="text-link" href="#story">Our little story <ArrowDown size={14} /></a>
            </div>
            <div className="hero-meta">
              <span><MapPin size={14} /> Panabo City, Davao del Norte</span>
              <span className="meta-divider" />
              <span><Clock3 size={14} /> Hours, {formatOperatingHours(ordering)}</span>
            </div>
          </motion.div>
        </div>
        <motion.div
          className="hero-visual"
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1, ease: "easeOut" }}
        >
          <div className="hero-image" role="img" aria-label="Freshly served golden french fries" />
          <div className="hero-image-shade" />
          <div className="hero-stamp"><span>MADE FRESH</span><b>with love</b><span>SMALL BATCH · PANABO CITY</span></div>
          <div className="hero-note">
            <span className="note-star">✳</span>
            <span>From our kitchen<br /><i>to your table.</i></span>
          </div>
          <span className="hero-index">01 — 04</span>
        </motion.div>
        <div className="hero-bottom-line"><span>YOUR LOCAL COMFORT, ELEVATED</span><span>SCROLL TO DISCOVER ↓</span></div>
      </section>

      <section className="ticker" aria-label="Delivery information">
        <div className="ticker-track">
          {[0, 1, 2, 3].map((item) => (
            <span key={item}>A GOOD BITE GOES A LONG WAY <b>✳</b> {formatPrice(settings.delivery_fee)} DELIVERY, ALWAYS <b>✳</b></span>
          ))}
        </div>
      </section>

      <section className="section menu-preview" id="menu-preview">
        <SectionHeading kicker="A few local favorites" title={<>Made for the<br /><em>in-between moments.</em></>} linkText="View all goodness" linkTo="/menu" />
        <div className="product-grid">
          {featured.map((product, index) => (
            <ProductCard key={product.id} product={product} index={index} onAdd={addToCart} />
          ))}
        </div>
      </section>

      <section className="category-section">
        <div className="section category-inner">
          <SectionHeading kicker="Find your kind of comfort" title={<>A little bit of<br /><em>everything.</em></>} />
          <div className="category-grid">
            {categories.map((category) => (
              <Link
                to={`/menu?category=${encodeURIComponent(category.name)}`}
                className="category-card"
                key={category.name}
              >
                <span className="category-number">{category.number}</span>
                <div className="category-image" style={{ backgroundImage: `url("${category.image}")` }} />
                <span className="category-caption">{category.note}<ArrowUpRight size={15} /></span>
                <h3>{category.name}</h3>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {promotion && (
        <section
          className="special-section"
          style={promotion.image_url ? { backgroundImage: `linear-gradient(90deg, rgba(17,17,15,.94), rgba(17,17,15,.68)), url("${promotion.image_url}")` } : undefined}
        >
          <div className="special-mark"><Sparkles size={24} strokeWidth={1.2} /></div>
          <div>
            <span className="eyebrow"><span className="eyebrow-line" /> {promotion.offer_label || "A little something extra"}</span>
            <h2>{promotion.title}</h2>
            <p>{promotion.description}</p>
          </div>
          <Link to="/menu" className="button button-outline">{promotion.call_to_action} <ArrowUpRight size={15} /></Link>
          <span className="special-aside">A LITTLE OBED&apos;S SPECIAL</span>
        </section>
      )}

      <section className="offer-section">
        <div className="offer-image" />
        <div className="offer-copy">
          <span className="eyebrow"><span className="eyebrow-line" /> A little something extra</span>
          <Sparkles className="offer-sparkle" size={21} />
          <h2>More joy.<br /><em>Less delivery.</em></h2>
          <p>Every good order deserves a little extra. A flat {formatPrice(settings.delivery_fee)} delivery fee, right to your door.</p>
          {threshold !== null ? (
            <p className="offer-note">Spend {formatPrice(threshold)} or more for complimentary delivery.</p>
          ) : (
            <p className="offer-note">A free-delivery minimum is coming soon. Good things take a little time.</p>
          )}
          <Link className="text-link" to="/menu">Find your favorites <ArrowRight size={15} /></Link>
        </div>
      </section>

      <section className="section how-section" id="story">
        <SectionHeading kicker="Simple as can be" title={<>A good day is<br /><em>three steps away.</em></>} />
        <div className="steps-grid">
          {[
            ["01", "Pick your favorites", "A little crispy, a little savory. Make it your kind of order."],
            ["02", "We make it fresh", "Your order is prepared with care, just for you."],
            ["03", "Enjoy the good stuff", "We bring it to your door. You bring the appetite."],
          ].map(([number, title, description]) => (
            <motion.article className="step-card" key={number} variants={reveal} initial="hidden" whileInView="visible" viewport={{ once: true, amount: 0.4 }}>
              <span>{number}</span><div className="step-rule" /><h3>{title}</h3><p>{description}</p>
            </motion.article>
          ))}
        </div>
      </section>

      <section className="visit-section">
        <div className="visit-content">
          <span className="eyebrow"><span className="eyebrow-line" /> Right here in your neighborhood</span>
          <h2>A small place<br />with a <em>big heart.</em></h2>
          <p>{settings.location}</p>
          <div className="visit-hours"><Clock3 size={16} /><span>Operating hours<br /><b>{formatOperatingHours(ordering)}</b></span></div>
          <button className="button button-outline" onClick={() => navigate("/menu")}>Order a little joy <ArrowUpRight size={16} /></button>
        </div>
        <div className="visit-map">
          <iframe
            title="Obed's Menu location in Purok 1, Salvacion, Panabo City"
            src="https://www.google.com/maps/embed?pb=!4v1796923795876!6m8!1m7!1ssO4tjbnrN6zZ7oAFXq6gGg!2m2!1d7.316744899887704!2d125.6889968161894!3f18.520061402005254!4f-6.155217447504924!5f0.7820865974627469"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      </section>

      <Footer />
    </main>
  );
}

function SectionHeading({
  kicker,
  title,
  linkText,
  linkTo,
}: {
  kicker: string;
  title: React.ReactNode;
  linkText?: string;
  linkTo?: string;
}) {
  return (
    <div className="section-heading">
      <div><span className="eyebrow"><span className="eyebrow-line" /> {kicker}</span><h2>{title}</h2></div>
      {linkText && linkTo && <Link className="text-link heading-link" to={linkTo}>{linkText} <ArrowRight size={15} /></Link>}
    </div>
  );
}

function ProductCard({
  product,
  index,
  onAdd,
}: {
  product: Product;
  index: number;
  onAdd: (product: Product) => void;
}) {
  return (
    <motion.article
      className="product-card"
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.2 }}
      variants={{ ...reveal, visible: { ...reveal.visible, transition: { ...reveal.visible.transition, delay: index * 0.1 } } }}
    >
      <div className="product-image-wrap">
        <img src={product.image} alt={product.name} loading="lazy" />
        {product.badge && <span className="product-badge">{product.badge}</span>}
        {product.isAvailable ? (
          <button className="product-add" type="button" onClick={() => onAdd(product)} aria-label={`Add ${product.name} to bag`}><Plus size={19} /></button>
        ) : (
          <span className="product-sold-out">Sold out</span>
        )}
      </div>
      <div className="product-info">
        <div>
          <span className="product-category">{product.category}</span>
          <h3>{product.name}</h3>
          <p>{product.description}</p>
          {product.inventoryTracked && product.isAvailable && (
            <small className="product-stock">{product.stockQuantity} in stock</small>
          )}
        </div>
        <strong>{product.addons?.length ? `From ${formatPrice(product.price)}` : formatPrice(product.price)}</strong>
      </div>
    </motion.article>
  );
}

function MenuPage({
  addToCart,
  products,
  categories,
}: {
  addToCart: (product: Product) => void;
  products: Product[];
  categories: { name: string }[];
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get("category") ?? "Everything";
  const filters = ["Everything", ...categories.map((category) => category.name)];
  const visible = selected === "Everything" ? products : products.filter((item) => item.category === selected);
  const selectCategory = (category: string) => {
    setSearchParams(category === "Everything" ? {} : { category });
  };
  return (
    <main className="page-main">
      <div className="page-intro">
        <span className="eyebrow"><span className="eyebrow-line" /> Fresh from our little kitchen</span>
        <h1>The <em>menu.</em></h1>
        <p>Good things, made fresh. Find a new favorite or come back to an old one.</p>
      </div>
      <div className="menu-toolbar">
        <div className="filter-list" role="group" aria-label="Filter menu by category">
          {filters.map((filter) => (
            <button type="button" key={filter} onClick={() => selectCategory(filter)} className={selected === filter ? "filter-chip selected" : "filter-chip"} aria-pressed={selected === filter}>{filter}</button>
          ))}
        </div>
        <span className="menu-count">{visible.length} little favorites</span>
      </div>
      <div className="product-grid menu-grid">
        {visible.map((product, index) => <ProductCard key={product.id} product={product} index={index} onAdd={addToCart} />)}
      </div>
      <div className="menu-footnote"><Sparkles size={16} /> Everything is made fresh when you order. Good things are worth a few minutes.</div>
      <Footer />
    </main>
  );
}

function CartPage({
  cart,
  totals,
  threshold,
  onChangeQuantity,
  onRemove,
  onFlavorChoicesChange,
}: {
  cart: CartLine[];
  totals: OrderTotals;
  threshold: number | null;
  onChangeQuantity: (id: string, change: number) => void;
  onRemove: (id: string) => void;
  onFlavorChoicesChange: (
    id: string,
    includedAddon: ProductAddon | null,
    extraAddons: ProductAddon[],
  ) => void;
}) {
  return (
    <main className="page-main cart-page">
      <div className="page-intro page-intro-small">
        <Link to="/menu" className="back-link"><ArrowLeft size={15} /> Keep browsing</Link>
        <span className="eyebrow"><span className="eyebrow-line" /> Your little collection</span>
        <h1>Your <em>bag.</em></h1>
      </div>
      {cart.length === 0 ? (
        <div className="empty-state"><ShoppingBag size={36} strokeWidth={1.2} /><h2>A little empty in here.</h2><p>Your next favorite is just around the corner.</p><Link className="button button-gold" to="/menu">Browse the menu <ArrowRight size={15} /></Link></div>
      ) : (
        <div className="cart-layout">
          <div className="cart-lines">
            {cart.map((item) => {
              const { product, quantity, extraAddons } = item;
              const cartItemKey = getCartItemKey(item);
              const unitPrice = product.price + extraAddons.reduce((sum, addon) => sum + addon.price, 0);
              return (
                <article className="cart-line" key={cartItemKey}>
                  <img src={product.image} alt="" />
                  <div className="cart-line-copy">
                    <span className="product-category">{product.category}</span>
                    <h3>{product.name}</h3>
                    <CartFlavorControls
                      item={item}
                      onChange={(included, extras) => onFlavorChoicesChange(cartItemKey, included, extras)}
                    />
                    <strong>{formatPrice(unitPrice * quantity)}</strong>
                  </div>
                  <div className="quantity-control">
                    <button type="button" aria-label={`Remove one ${product.name}`} onClick={() => onChangeQuantity(cartItemKey, -1)}><Minus size={13} /></button>
                    <span>{quantity}</span>
                    <button type="button" aria-label={`Add one ${product.name}`} onClick={() => onChangeQuantity(cartItemKey, 1)}><Plus size={13} /></button>
                  </div>
                  <button type="button" className="cart-remove-button" aria-label={`Remove ${product.name} from bag`} onClick={() => onRemove(cartItemKey)}><Trash2 size={15} /></button>
                </article>
              );
            })}
            {hasMissingIncludedAddon(cart) && <p className="cart-flavor-required" role="alert">Choose one included flavor for each item before checkout.</p>}
            <p className="delivery-note"><span>✳</span> {threshold === null ? `A flat ${formatPrice(totals.deliveryFee)} delivery fee applies.` : totals.qualifiesForFreeDelivery ? "Your order qualifies for free delivery." : `Add ${formatPrice(totals.amountUntilFreeDelivery ?? 0)} more for free delivery.`}</p>
          </div>
          <aside className="order-summary"><span className="eyebrow">A quick little recap</span><h2>Your order</h2><OrderTotalsSummary totals={totals} threshold={threshold} /><Link className={`button button-gold button-full${hasMissingIncludedAddon(cart) ? " button-disabled" : ""}`} to="/checkout" aria-disabled={hasMissingIncludedAddon(cart)} onClick={(event) => {
            if (hasMissingIncludedAddon(cart)) event.preventDefault();
          }}>On to checkout <ArrowRight size={16} /></Link><p>Cash on delivery only · Pay when it arrives</p></aside>
        </div>
      )}
      <Footer />
    </main>
  );
}

function CheckoutPage({
  cart,
  totals,
  threshold,
  ordering,
  backendReady,
  onOrderPlaced,
}: {
  cart: CartLine[];
  totals: OrderTotals;
  threshold: number | null;
  ordering: typeof orderingConfig;
  backendReady: boolean;
  onOrderPlaced: () => void;
}) {
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const firstSlot = getNextAvailableSlotOrNull(now, ordering);
  const today = getManilaDateTime(now, ordering.timezone).date;
  const [draft, setDraft] = useState<CheckoutDraft>({
    fullName: "",
    mobile: "",
    address: "",
    purokLandmark: "",
    notes: "",
    deliveryDate: firstSlot?.date ?? today,
    deliveryTime: firstSlot?.time ?? "",
    deliveryLatitude: null,
    deliveryLongitude: null,
  });
  const [errors, setErrors] = useState<CheckoutErrors>({});
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const availableTimes = useMemo(
    () => getAvailableDeliveryTimes(draft.deliveryDate, now, ordering),
    [draft.deliveryDate, now, ordering],
  );

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (availableTimes.includes(draft.deliveryTime)) return;
    if (availableTimes.length > 0) {
      setDraft((current) => ({ ...current, deliveryTime: availableTimes[0] }));
      return;
    }
    const nextSlot = getNextAvailableSlotOrNull(now, ordering);
    setDraft((current) => nextSlot
      ? { ...current, deliveryDate: nextSlot.date, deliveryTime: nextSlot.time }
      : { ...current, deliveryDate: getManilaDateTime(now, ordering.timezone).date, deliveryTime: "" });
  }, [availableTimes, draft.deliveryTime, now, ordering]);

  function updateField<Field extends keyof CheckoutDraft>(
    field: Field,
    value: CheckoutDraft[Field],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function handleDateChange(value: string) {
    const options = getAvailableDeliveryTimes(value, new Date(), ordering);
    setDraft((current) => ({
      ...current,
      deliveryDate: value,
      deliveryTime: options[0] ?? "",
    }));
    setErrors((current) => ({
      ...current,
      deliveryDate: undefined,
      deliveryTime: undefined,
    }));
  }

  function updateDeliveryLocation(latitude: number, longitude: number) {
    setDraft((current) => ({
      ...current,
      deliveryLatitude: latitude,
      deliveryLongitude: longitude,
    }));
    setErrors((current) => ({ ...current, location: undefined }));
  }

  async function placeOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || !backendReady) return;
    const submittedAt = new Date();
    const validationErrors = validateCheckoutDraft(
      draft,
      cart.reduce((total, item) => total + item.quantity, 0),
      submittedAt,
      ordering,
    );
    if (hasMissingIncludedAddon(cart)) {
      validationErrors.cart = "Choose one included flavor for each menu item in your bag.";
    }
    setErrors(validationErrors);
    setSubmitError("");
    if (Object.keys(validationErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      const order = await submitOrder(cart, draft);
      onOrderPlaced();
      navigate(
        `/confirmation/${encodeURIComponent(order.reference)}#token=${order.trackingToken}`,
        { state: { order } },
      );
    } catch (error) {
      if (error instanceof Error) {
        setSubmitError(error.message);
        setIsSubmitting(false);
        return;
      }
      throw error;
    }
  }

  if (cart.length === 0) return <EmptyCheckout />;
  return (
    <main className="page-main checkout-page">
      <div className="page-intro page-intro-small"><Link to="/cart" className="back-link"><ArrowLeft size={15} /> Back to your bag</Link><span className="eyebrow"><span className="eyebrow-line" /> Nearly the good part</span><h1>Little <em>details.</em></h1></div>
      <div className="checkout-layout">
        <form className="checkout-form" noValidate onSubmit={placeOrder}>
          <fieldset><legend><span>01</span> Where should we find you?</legend>
            <label htmlFor="full-name">Customer full name<input id="full-name" autoComplete="name" value={draft.fullName} onChange={(event) => updateField("fullName", event.target.value)} aria-invalid={Boolean(errors.fullName)} aria-describedby={errors.fullName ? "full-name-error" : undefined} placeholder="Your name" />{errors.fullName && <FieldError id="full-name-error" message={errors.fullName} />}</label>
            <label htmlFor="mobile-number">Mobile number<input id="mobile-number" type="tel" autoComplete="tel" value={draft.mobile} onChange={(event) => updateField("mobile", event.target.value)} aria-invalid={Boolean(errors.mobile)} aria-describedby={errors.mobile ? "mobile-number-error" : undefined} placeholder="09XX XXX XXXX" />{errors.mobile && <FieldError id="mobile-number-error" message={errors.mobile} />}</label>
            <label htmlFor="delivery-address">Delivery address<input id="delivery-address" autoComplete="street-address" value={draft.address} onChange={(event) => updateField("address", event.target.value)} aria-invalid={Boolean(errors.address)} aria-describedby={errors.address ? "delivery-address-error" : undefined} placeholder="House number and street" />{errors.address && <FieldError id="delivery-address-error" message={errors.address} />}</label>
            <label htmlFor="purok-landmark">Purok / landmark<input id="purok-landmark" value={draft.purokLandmark} onChange={(event) => updateField("purokLandmark", event.target.value)} aria-invalid={Boolean(errors.purokLandmark)} aria-describedby={errors.purokLandmark ? "purok-landmark-error" : undefined} placeholder="Purok, barangay, or nearby landmark" />{errors.purokLandmark && <FieldError id="purok-landmark-error" message={errors.purokLandmark} />}</label>
            <label htmlFor="order-notes">Delivery instructions or order notes <span className="optional">(optional)</span><textarea id="order-notes" rows={3} maxLength={501} value={draft.notes} onChange={(event) => updateField("notes", event.target.value)} aria-invalid={Boolean(errors.notes)} aria-describedby={errors.notes ? "order-notes-error" : undefined} placeholder="Gate, nearby store, or how to find you..." />{errors.notes && <FieldError id="order-notes-error" message={errors.notes} />}</label>
          </fieldset>
          <fieldset>
            <legend><span>02</span> Where should we deliver?</legend>
            <div aria-invalid={Boolean(errors.location)} aria-describedby={errors.location ? "delivery-location-error" : undefined}>
              <LocationPicker
                value={draft.deliveryLatitude === null || draft.deliveryLongitude === null
                  ? null
                  : { latitude: draft.deliveryLatitude, longitude: draft.deliveryLongitude }}
                onChange={({ latitude, longitude }) => updateDeliveryLocation(latitude, longitude)}
              />
            </div>
            {errors.location && <FieldError id="delivery-location-error" message={errors.location} />}
          </fieldset>
          <fieldset><legend><span>03</span> When should it arrive?</legend>
            <p className="schedule-note">{getScheduleGuidance(now, availableTimes.length > 0, ordering)}</p>
            <div className="form-row schedule-fields">
              <label htmlFor="delivery-date">Preferred delivery date<input id="delivery-date" type="date" min={getManilaDateTime(now, ordering.timezone).date} value={draft.deliveryDate} onChange={(event) => handleDateChange(event.target.value)} aria-invalid={Boolean(errors.deliveryDate)} aria-describedby={errors.deliveryDate ? "delivery-date-error" : undefined} />{errors.deliveryDate && <FieldError id="delivery-date-error" message={errors.deliveryDate} />}</label>
              <label htmlFor="delivery-time">Preferred delivery time<select id="delivery-time" value={draft.deliveryTime} onChange={(event) => updateField("deliveryTime", event.target.value)} aria-invalid={Boolean(errors.deliveryTime)} aria-describedby={errors.deliveryTime ? "delivery-time-error" : undefined} disabled={availableTimes.length === 0}><option value="">Choose a time</option>{availableTimes.map((time) => <option value={time} key={time}>{formatDeliveryTime(time, ordering.slotIntervalMinutes)}</option>)}</select>{errors.deliveryTime && <FieldError id="delivery-time-error" message={errors.deliveryTime} />}</label>
            </div>
            <small className="timezone-note">{ordering.slotIntervalMinutes}-minute delivery windows · Philippine time ({ordering.timezone})</small>
          </fieldset>
          <fieldset><legend><span>04</span> Payment</legend>
            <div className="payment-choice"><span className="payment-icon">₱</span><span><b>Cash on delivery only</b><small>Pay in cash when your order arrives. No online payment is collected.</small></span><Check size={17} /></div>
          </fieldset>
          {errors.cart && <FieldError id="cart-error" message={errors.cart} />}
          {submitError && <p className="form-notice error-notice" role="alert">{submitError}</p>}
          {!backendReady && <p className="form-notice error-notice" role="alert">Order submission is unavailable until Supabase is configured and online ordering is enabled.</p>}
          <button className="button button-gold button-full" type="submit" disabled={isSubmitting || !backendReady}>{isSubmitting ? "Submitting securely…" : `Place order · ${formatPrice(totals.total)}`} {!isSubmitting && <ArrowRight size={16} />}</button>
          <p className="checkout-order-note">Cash on delivery. The server verifies current menu prices, delivery fee, and schedule before accepting your order.</p>
        </form>
        <aside className="order-summary checkout-summary">
          <span className="eyebrow">A quick little recap</span>
          <h2>Your order</h2>
          {cart.map((item) => {
            const { product, quantity, includedAddon, extraAddons } = item;
            const unitPrice = product.price + extraAddons.reduce((sum, addon) => sum + addon.price, 0);
            const flavors = [
              ...(includedAddon ? [`${includedAddon.name} (included)`] : []),
              ...extraAddons.map((addon) => `${addon.name} (+${formatPrice(addon.price)})`),
            ];
            return (
              <div className="checkout-item" key={getCartItemKey(item)}>
                <span>{quantity} × {product.name}{flavors.length > 0 && <small>{flavors.join(", ")}</small>}</span>
                <b>{formatPrice(unitPrice * quantity)}</b>
              </div>
            );
          })}
          <OrderTotalsSummary totals={totals} threshold={threshold} />
          <p>Cash on delivery only · Pay when it arrives</p>
        </aside>
      </div>
      <Footer />
    </main>
  );
}

function FieldError({ id, message }: { id: string; message: string }) {
  return <small className="field-error" id={id} role="alert">{message}</small>;
}

function getScheduleGuidance(now: Date, hasSlotsToday: boolean, ordering: typeof orderingConfig): string {
  const { minuteOfDay } = getManilaDateTime(now, ordering.timezone);
  if (!ordering.advanceOrderingEnabled && minuteOfDay >= ordering.closingMinute) {
    return "Advance ordering is turned off. Please return during the next operating window to place an order.";
  }
  if (minuteOfDay < ordering.openingMinute) {
    return `Ordering ahead? Choose a delivery window from ${formatClock(ordering.openingMinute)} today.`;
  }
  if (minuteOfDay >= ordering.closingMinute) {
    return `We’re closed for today. The next available delivery windows start at ${formatClock(ordering.openingMinute)} on the next operating day.`;
  }
  if (!hasSlotsToday) {
    return "Today’s delivery windows are full. Choose the next available date.";
  }
  return `Orders are open now. Choose an available ${ordering.slotIntervalMinutes}-minute delivery window.`;
}

function getNextAvailableSlotOrNull(
  now: Date,
  ordering: typeof orderingConfig,
): ReturnType<typeof getNextAvailableDeliverySlot> | null {
  try {
    return getNextAvailableDeliverySlot(now, ordering);
  } catch (error) {
    if (error instanceof Error && error.message === "No delivery slots are configured in the upcoming year.") {
      return null;
    }
    throw error;
  }
}

function EmptyCheckout() {
  return <main className="page-main"><div className="empty-state"><ShoppingBag size={36} strokeWidth={1.2} /><h2>Your bag is waiting.</h2><p>Add something delicious before checkout.</p><Link className="button button-gold" to="/menu">Browse the menu <ArrowRight size={15} /></Link></div><Footer /></main>;
}

function TrackingPage({ ordering }: { ordering: typeof orderingConfig }) {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [reference, setReference] = useState(searchParams.get("ref") ?? "");
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [isLookingUp, setIsLookingUp] = useState(false);

  useEffect(() => {
    const requestedReference = searchParams.get("ref");
    if (!requestedReference) return;
    setReference(requestedReference);
    const trackingToken = getTrackingToken(location.hash);
    if (!trackingToken) {
      setOrder(null);
      setLookupError("Open the private tracking link from your order confirmation to view its status.");
      return;
    }
    let active = true;
    setIsLookingUp(true);
    trackOrder(requestedReference, trackingToken)
      .then((result) => {
        if (!active) return;
        setOrder(result);
        setLookupError("");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setOrder(null);
        setLookupError(cause instanceof Error ? cause.message : "Could not retrieve this order.");
      })
      .finally(() => {
        if (active) setIsLookingUp(false);
      });
    return () => {
      active = false;
    };
  }, [searchParams, location.hash]);

  async function lookupOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLookupError("");
    setOrder(null);
    const trackingToken = getTrackingToken(location.hash);
    if (!trackingToken) {
      setLookupError("Order tracking requires the private tracking link from your order confirmation.");
      return;
    }
    setIsLookingUp(true);
    try {
      const result = await trackOrder(reference, trackingToken);
      setOrder(result);
      setLookupError("");
    } catch (error) {
      if (error instanceof Error) {
        setLookupError(error.message);
        return;
      }
      throw error;
    } finally {
      setIsLookingUp(false);
    }
  }

  return (
    <main className="page-main tracking-page">
      <div className="page-intro page-intro-small"><span className="eyebrow"><span className="eyebrow-line" /> Wondering where the good stuff is?</span><h1>Follow the <em>goodness.</em></h1><p>Use the private link from your order confirmation to securely check its status.</p></div>
      <form className="tracking-form" onSubmit={lookupOrder}><label htmlFor="order-number">Your order reference</label><div><input id="order-number" value={reference} onChange={(event) => { setReference(event.target.value); setOrder(null); setLookupError(""); }} placeholder="e.g. OB-20261210-A1B2C3D4E5F6" required /><button className="button button-gold" type="submit" disabled={isLookingUp}>{isLookingUp ? "Looking…" : "Find my order"} <ArrowRight size={15} /></button></div>{lookupError && <p className="form-notice error-notice" role="alert">{lookupError}</p>}</form>
      {order && <OrderDetails order={order} />}
      <div className="tracking-aside"><Clock3 size={17} /><span>Delivery windows are scheduled between <b>{formatOperatingHours(ordering)}, Philippine time.</b></span></div>
      <Footer />
    </main>
  );
}

function OrderConfirmationPage() {
  const { orderRef = "" } = useParams();
  const location = useLocation();
  const orderFromState = readCreatedOrder(location.state);
  const trackingToken = orderFromState?.trackingToken ?? getTrackingToken(location.hash);
  const [order, setOrder] = useState<OrderSummary | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (!trackingToken) {
      setOrder(null);
      setLoadError("This confirmation needs the private tracking link returned when the order was placed.");
      return;
    }
    let active = true;
    trackOrder(orderRef, trackingToken)
      .then((result) => {
        if (!active) return;
        setOrder(result);
        setLoadError("");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setOrder(null);
        setLoadError(cause instanceof Error ? cause.message : "Could not load this order.");
      });
    return () => {
      active = false;
    };
  }, [orderRef, trackingToken]);

  return (
    <main className="page-main confirmation-page">
      {order ? (
        <>
          <div className="confirmation-heading"><span className="confirmation-check"><Check size={22} /></span><span className="eyebrow"><span className="eyebrow-line" /> Order received</span><h1>Thank you for<br /><em>your order.</em></h1><p>Your order is in the kitchen&apos;s order queue. Pay in cash when it arrives.</p></div>
          <div className="confirmation-reference"><span>ORDER REFERENCE</span><strong>{order.reference}</strong><span>Keep your private tracking link to check order updates.</span></div>
          <OrderDetails order={order} />
          {trackingToken && <Link className="button button-gold confirmation-track-link" to={`/track?ref=${encodeURIComponent(order.reference)}#token=${trackingToken}`}>Track this order <ArrowRight size={15} /></Link>}
        </>
      ) : (
        <div className="empty-state"><ShoppingBag size={36} strokeWidth={1.2} /><h2>{loadError ? "We couldn’t load this order." : "Order not found."}</h2><p>{loadError || "This order reference isn’t available."}</p><Link className="button button-gold" to="/menu">Back to the menu <ArrowRight size={15} /></Link></div>
      )}
      <Footer />
    </main>
  );
}

function OrderDetails({
  order,
}: {
  order: OrderSummary;
}) {
  return (
    <section className="order-details" aria-label="Order summary">
      <div className="order-details-heading"><div><span className="eyebrow">A quick little recap</span><h2>Your order</h2></div><span className="order-status"><i /> {formatOrderStatus(order.status)}</span></div>
      <div className="order-detail-items">{order.items.map((item, index) => <div className="order-detail-item" key={`${item.productId}-${index}`}><img src={item.image} alt="" /><span>{item.quantity} × {item.name}{item.addons.length > 0 && <small>{formatOrderAddonDetails(item.addons)}</small>}</span><b>{formatPrice(item.unitPrice * item.quantity)}</b></div>)}</div>
      <div className="order-detail-delivery"><div><span>Delivery date</span><b>{formatDeliveryDate(order.deliveryDate)}</b></div><div><span>Delivery window · {order.timezone}</span><b>{formatDeliveryTime(order.deliveryTime, order.slotIntervalMinutes)}</b></div><div><span>Payment</span><b>Cash on delivery</b></div></div>
      <div className="summary-row"><span>Subtotal</span><b>{formatPrice(order.subtotal)}</b></div>
      {order.discount > 0 && <div className="summary-row"><span>Discount</span><b>−{formatPrice(order.discount)}</b></div>}
      <div className="summary-row"><span>Delivery</span><b>{order.deliveryFee === 0 ? "Free" : formatPrice(order.deliveryFee)}</b></div>
      <div className="summary-total"><span>Total amount</span><b>{formatPrice(order.total)}</b></div>
    </section>
  );
}

function getTrackingToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return token && /^[0-9a-f]{64}$/i.test(token) ? token.toLowerCase() : null;
}

function readCreatedOrder(state: unknown): { trackingToken: string } | null {
  if (typeof state !== "object" || state === null || !("order" in state)) return null;
  const candidate = state.order;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !("reference" in candidate) ||
    !("trackingToken" in candidate) ||
    typeof candidate.reference !== "string" ||
    typeof candidate.trackingToken !== "string"
  ) {
    return null;
  }
  return { trackingToken: candidate.trackingToken };
}

function formatOrderStatus(status: OrderStatus): string {
  const labels: Record<OrderStatus, string> = {
    pending: "Pending",
    accepted: "Accepted",
    preparing: "Preparing",
    ready_for_delivery: "Ready for Delivery",
    out_for_delivery: "Out for Delivery",
    completed: "Completed",
    rejected: "Rejected",
    cancelled: "Cancelled",
  };
  return labels[status];
}

function formatAdminTimestamp(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

function formatOrderAddonDetails(addons: { name: string; price: number; included?: boolean }[]): string {
  return addons.map((addon) =>
    addon.included
      ? `${addon.name} (included)`
      : `${addon.name} (+${formatPrice(addon.price)})`
  ).join(", ");
}

function AdminRoute() {
  const { status: backendStatus, error: backendError } = useBackend();
  const location = useLocation();
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [role, setRole] = useState<"owner" | "partner" | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);
  const [gateError, setGateError] = useState("");
  const recoveringSession = useRef(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    const client = getSupabaseClient();
    client.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setGateError(sessionError.message);
      setSession(data.session);
      setAuthLoading(false);
    }).catch((cause: unknown) => {
      if (!active) return;
      setGateError(cause instanceof Error ? cause.message : "Could not read the Supabase session.");
      setAuthLoading(false);
    });
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setGateError("");
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const client = getSupabaseClient();
    const recoverConnection = () => {
      if (document.visibilityState !== "visible" || recoveringSession.current) return;
      recoveringSession.current = true;
      void (async () => {
        try {
          const { data, error } = await client.auth.getSession();
          if (error) throw error;
          let currentSession = data.session;
          if (currentSession?.expires_at && currentSession.expires_at <= Math.floor(Date.now() / 1000) + 60) {
            const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
            if (refreshError) throw refreshError;
            currentSession = refreshed.session;
          }
          setSession(currentSession);
          client.realtime.connect();
        } catch (cause) {
          console.error("Could not restore the admin connection after returning to the app.", cause);
        } finally {
          recoveringSession.current = false;
        }
      })();
    };
    document.addEventListener("visibilitychange", recoverConnection);
    window.addEventListener("pageshow", recoverConnection);
    window.addEventListener("online", recoverConnection);
    return () => {
      document.removeEventListener("visibilitychange", recoverConnection);
      window.removeEventListener("pageshow", recoverConnection);
      window.removeEventListener("online", recoverConnection);
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setRole(null);
      setRoleLoading(false);
      return;
    }
    let active = true;
    setRoleLoading(true);
    fetchAdminRole(session.user.id)
      .then((nextRole) => {
        if (!active) return;
        setRole(nextRole);
        setGateError("");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setGateError(cause instanceof Error ? cause.message : "Could not verify admin access.");
      })
      .finally(() => {
        if (active) setRoleLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  if (!isSupabaseConfigured()) {
    return <AdminAccessMessage title="Admin login is not configured." message="Set the Supabase project URL and publishable key, then apply the database migrations to enable admin access." />;
  }
  if (backendStatus === "loading") {
    return <AdminAccessMessage title="Loading admin data…" message="Connecting to the configured Supabase project." />;
  }
  if (backendStatus === "error") {
    return <AdminAccessMessage title="Admin data could not be loaded." message={backendError} />;
  }
  if (authLoading || (session && roleLoading)) {
    return <AdminAccessMessage title="Checking admin access…" message="Your account is being verified." />;
  }
  if (gateError) {
    return <AdminAccessMessage title="Admin access could not be verified." message={gateError} />;
  }
  if (!session) {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  if (!role) {
    return <AdminAccessMessage title="This account is not an admin." message="Ask the owner to provision this Supabase account for the Owner or Partner role." onSignOut />;
  }
  return <AdminLayout role={role} email={session.user.email ?? ""} />;
}

function AdminAccessMessage({
  title,
  message,
  onSignOut = false,
}: {
  title: string;
  message: string;
  onSignOut?: boolean;
}) {
  const navigate = useNavigate();
  const [signOutError, setSignOutError] = useState("");
  async function signOut() {
    const { error } = await getSupabaseClient().auth.signOut();
    if (error) {
      setSignOutError(error.message);
      return;
    }
    navigate("/admin/login", { replace: true });
  }
  return (
    <main className="admin-login">
      <Link to="/" className="brand admin-brand"><span className="brand-mark">o<span>.</span></span><span className="brand-name">obed&apos;s <i>menu</i></span></Link>
      <div className="login-card">
        <span className="eyebrow"><span className="eyebrow-line" /> The kitchen, behind the scenes</span>
        <h1>{title}</h1>
        <p>{message}</p>
        {onSignOut ? <button className="button button-outline" type="button" onClick={() => void signOut()}>Sign out</button> : <Link className="back-link" to="/admin/login"><ArrowLeft size={14} /> Admin sign in</Link>}
        {signOutError && <p className="form-notice error-notice" role="alert">{signOutError}</p>}
      </div>
      <span className="admin-login-note">OBED&apos;S MENU · PANABO CITY</span>
    </main>
  );
}

function AdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSignIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setMessage("");
    setIsSubmitting(true);
    try {
      const user = await signInAdmin(email, password);
      const role = await fetchAdminRole(user.id);
      if (!role) {
        const { error: signOutError } = await getSupabaseClient().auth.signOut();
        if (signOutError) {
          setMessage(`This account is not authorized, and sign-out failed: ${signOutError.message}`);
          return;
        }
        setMessage("This account is not authorized for the admin dashboard.");
        return;
      }
      navigate("/admin", { replace: true });
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Sign-in failed.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="admin-login">
      <Link to="/" className="brand admin-brand"><span className="brand-mark">o<span>.</span></span><span className="brand-name">obed&apos;s <i>menu</i></span></Link>
      <div className="login-card">
        <span className="eyebrow"><span className="eyebrow-line" /> The kitchen, behind the scenes</span>
        <h1>Welcome <em>back.</em></h1>
        <p>Sign in with your authorized Owner or Partner account.</p>
        {!isSupabaseConfigured() ? (
          <p className="form-notice error-notice" role="alert">Admin sign-in is unavailable until Supabase is configured.</p>
        ) : (
          <form onSubmit={(event) => void handleSignIn(event)}>
            <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" required /></label>
            <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
            <button className="button button-gold button-full" type="submit" disabled={isSubmitting}>{isSubmitting ? "Signing in…" : "Sign in"} {!isSubmitting && <ArrowRight size={15} />}</button>
            {message && <p className="form-notice error-notice" role="alert">{message}</p>}
          </form>
        )}
        <Link className="back-link" to="/"> <ArrowLeft size={14} /> Back to the customer site</Link>
      </div>
      <span className="admin-login-note">OBED&apos;S MENU · PANABO CITY</span>
    </main>
  );
}

const adminLinks: { page: AdminPage; path: string }[] = [
  { page: "Dashboard", path: "/admin" },
  { page: "Orders", path: "/admin/orders" },
  { page: "Products", path: "/admin/products" },
  { page: "Inventory", path: "/admin/inventory" },
  { page: "Promotions", path: "/admin/promotions" },
  { page: "Settings", path: "/admin/settings" },
];

function AdminNotificationCenter() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(readNotificationSoundPreference);
  const [error, setError] = useState("");
  const [liveError, setLiveError] = useState("");
  const seenIds = useRef(new Set<string>());
  const seenIncomingOrders = useRef(new Set<string>());
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  useEffect(() => {
    try {
      window.localStorage.setItem("obeds-menu-admin-notification-sound", String(soundEnabled));
    } catch (cause) {
      console.error("Could not save notification sound preference.", cause);
      setError("Your sound preference could not be saved in this browser.");
    }
  }, [soundEnabled]);

  useEffect(() => {
    let active = true;
    const refreshNotifications = () => {
      void fetchAdminNotifications()
        .then((rows) => {
          if (!active) return;
          const deduped = dedupeNotifications(rows);
          for (const row of deduped) {
            seenIds.current.add(row.id);
            if (row.event_type === "incoming_order" && row.order_id) seenIncomingOrders.current.add(row.order_id);
          }
          setNotifications((current) => {
            const merged = dedupeNotifications([...deduped, ...current]);
            return merged
              .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
              .slice(0, 30);
          });
        })
        .catch((cause: unknown) => {
          if (active) setError(cause instanceof Error ? cause.message : "Could not load notifications.");
        });
    };
    const mergeNotification = (next: AdminNotification) => {
      if (seenIds.current.has(next.id)) return;
      if (next.event_type === "incoming_order" && next.order_id && seenIncomingOrders.current.has(next.order_id)) return;
      seenIds.current.add(next.id);
      if (next.event_type === "incoming_order" && next.order_id) seenIncomingOrders.current.add(next.order_id);
      setNotifications((current) => {
        return [next, ...current].slice(0, 30);
      });
      if (soundEnabledRef.current) {
        playNotificationSound(next.event_type === "incoming_order" ? "order" : "update");
      }
    };

    const client = getSupabaseClient();
    const refreshOnResume = () => {
      if (document.visibilityState !== "visible") return;
      client.realtime.connect();
      refreshNotifications();
    };
    refreshNotifications();
    document.addEventListener("visibilitychange", refreshOnResume);
    window.addEventListener("pageshow", refreshOnResume);
    window.addEventListener("online", refreshOnResume);
    const channel = client
      .channel("admin-incoming-notifications")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications" }, (event) => {
        mergeNotification(event.new as AdminNotification);
      })
      .subscribe((status, channelError) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setLiveError("");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setLiveError(channelError?.message ?? "Live notifications could not connect.");
        }
      });
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refreshOnResume);
      window.removeEventListener("pageshow", refreshOnResume);
      window.removeEventListener("online", refreshOnResume);
      void client.removeChannel(channel);
    };
  }, []);

  const unreadCount = notifications.filter((notification) => !notification.read_at).length;

  function toggleNotificationSound() {
    const nextEnabled = !soundEnabled;
    setSoundEnabled(nextEnabled);
    if (nextEnabled) playNotificationSound("preview");
  }

  function openNotification(notification: AdminNotification) {
    if (notification.read_at === null) {
      void markAdminNotificationRead(notification.id)
        .then(() => setNotifications((current) => current.map((item) =>
          item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item
        )))
        .catch((cause: unknown) => {
          setError(cause instanceof Error ? cause.message : "Could not mark notification as read.");
        });
    }
    setOpen(false);
    const orderRef = notification.payload && typeof notification.payload === "object" && !Array.isArray(notification.payload)
      ? notification.payload.order_reference
      : undefined;
    navigate(`/admin/orders${typeof orderRef === "string" ? `?orderRef=${encodeURIComponent(orderRef)}` : ""}`);
  }

  return (
    <div className="notification-center">
      <button
        type="button"
        className="notification-trigger"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {unreadCount ? <BellRing size={17} /> : <Bell size={17} />}
        {unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {open && (
        <div className="notification-popover">
          <div className="notification-popover-heading">
            <div><b>Order notifications</b><small>{unreadCount} unread</small></div>
            <button type="button" className="notification-sound" onClick={toggleNotificationSound} aria-label={soundEnabled ? "Turn notification sound off" : "Turn notification sound on and preview it"} title={soundEnabled ? "Turn notification sound off" : "Turn notification sound on and preview it"}>
              {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
            </button>
          </div>
          {(error || liveError) && <p className="notification-error" role="alert">{error || liveError}</p>}
          <div className="notification-list">
            {notifications.length === 0 ? <p className="notification-empty">New order alerts will appear here.</p> : notifications.map((notification) => {
              const payload = notification.payload && typeof notification.payload === "object" && !Array.isArray(notification.payload)
                ? notification.payload
                : {};
              const name = typeof payload.customer_name === "string" ? payload.customer_name : "Order update";
              const reference = typeof payload.order_reference === "string" ? payload.order_reference : notification.message;
              const total = typeof payload.total === "number" ? formatPrice(payload.total) : "";
              return (
                <button
                  type="button"
                  className={`notification-item${notification.read_at ? "" : " unread"}`}
                  key={notification.id}
                  onClick={() => openNotification(notification)}
                >
                  <span className="notification-item-icon"><ShoppingBag size={15} /></span>
                  <span className="notification-item-copy">
                    <b>{name}</b>
                    <span>{reference}{total ? ` · ${total}` : ""}</span>
                    <small>{formatAdminTimestamp(notification.created_at)}</small>
                  </span>
                  {!notification.read_at && <i aria-label="Unread" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function readNotificationSoundPreference(): boolean {
  try {
    return window.localStorage.getItem("obeds-menu-admin-notification-sound") !== "false";
  } catch (cause) {
    console.error("Could not read notification sound preference.", cause);
    return true;
  }
}

let notificationAudioContext: AudioContext | null = null;

function playNotificationSound(type: "order" | "update" | "preview") {
  const AudioContextConstructor = window.AudioContext;
  if (!AudioContextConstructor) return;
  if (!notificationAudioContext || notificationAudioContext.state === "closed") {
    notificationAudioContext = new AudioContextConstructor();
  }
  const context = notificationAudioContext;
  if (context.state === "suspended") {
    void context.resume().catch((cause: unknown) => {
      console.error("Could not resume notification audio.", cause);
    });
  }
  const notes = type === "order"
    ? [880, 1174, 1568]
    : type === "preview"
      ? [784, 1046]
      : [659, 880];
  const start = context.currentTime + 0.025;
  notes.forEach((frequency, index) => {
    const noteStart = start + index * 0.13;
    const noteEnd = noteStart + 0.19;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, noteStart);
    gain.gain.setValueAtTime(0.0001, noteStart);
    gain.gain.exponentialRampToValueAtTime(type === "update" ? 0.08 : 0.12, noteStart + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(noteStart);
    oscillator.stop(noteEnd);
  });
}

function AdminLayout({ role, email }: { role: "owner" | "partner"; email: string }) {
  const { catalog, settings, ordering, refreshCatalog, refreshPromotions, saveSettings } = useBackend();
  const location = useLocation();
  const page = adminLinks.find((item) => item.path === location.pathname)?.page ?? "Dashboard";
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  async function handleSignOut() {
    const { error: signOutFailure } = await getSupabaseClient().auth.signOut();
    if (signOutFailure) {
      setSignOutError(signOutFailure.message);
      return;
    }
  }
  return (
    <div className="admin-shell">
      <aside className={sidebarOpen ? "admin-sidebar sidebar-open" : "admin-sidebar"}>
        <Link to="/" className="brand admin-brand"><span className="brand-mark">o<span>.</span></span><span className="brand-name">obed&apos;s <i>menu</i><small>THE LITTLE ADMIN</small></span></Link>
        <span className="admin-nav-label">WORKSPACE</span>
        <nav className="admin-nav" aria-label="Admin navigation">
          {adminLinks.map(({ page: label, path }) => <NavLink to={path} end={path === "/admin"} onClick={() => setSidebarOpen(false)} key={path} className={({ isActive }) => isActive ? "admin-nav-item active" : "admin-nav-item"}><span className="admin-nav-icon">{adminIcon(label)}</span>{label}</NavLink>)}
        </nav>
        <div className="admin-sidebar-bottom"><div className="sidebar-avatar">O</div><div><b>{email || "Admin account"}</b><span>{role === "owner" ? "Owner" : "Partner"}</span></div><ChevronDown size={14} /></div>
      </aside>
      <div className="admin-content">
        <header className="admin-topbar">
          <button className="menu-toggle admin-menu-toggle" onClick={() => setSidebarOpen((open) => !open)} aria-label="Toggle admin menu"><MenuIcon size={19} /></button>
          <div className="admin-breadcrumb">Workspace <span>/</span> <b>{page}</b></div>
          <div className="admin-top-right">
            <span className="admin-status"><i /> Live data</span>
            <AdminNotificationCenter />
            <Link to="/" className="view-site">View customer site <ArrowUpRight size={14} /></Link>
            <button className="admin-signout" type="button" onClick={() => void handleSignOut()} aria-label="Sign out"><LogOut size={15} /></button>
          </div>
        </header>
        <main className="admin-main">
          <div className="admin-page-heading"><div><span className="eyebrow"><span className="eyebrow-line" /> YOUR LITTLE CONTROL ROOM</span><h1>{adminTitle(page)}</h1></div><span className="preview-label">{role.toUpperCase()} ACCOUNT · SUPABASE</span></div>
          {signOutError && <p className="form-notice error-notice" role="alert">{signOutError}</p>}
          <AnimatePresence mode="wait">
            <motion.div key={page} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
              {page === "Dashboard" && <AdminDashboard products={catalog.products} ordering={ordering} />}
              {page === "Orders" && <AdminOrders />}
              {page === "Products" && <AdminProducts categories={catalog.categories} onCatalogChange={refreshCatalog} />}
              {page === "Inventory" && <AdminInventory onCatalogChange={refreshCatalog} />}
              {page === "Promotions" && <AdminPromotions onPromotionsChange={refreshPromotions} />}
              {page === "Settings" && <AdminSettings settings={settings} onSave={saveSettings} canConfigureFreeDeliveryThreshold={role === "owner"} role={role} />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}

function adminIcon(label: AdminPage) {
  const iconProps = { size: 17, strokeWidth: 1.6 };
  if (label === "Orders") return <ShoppingBag {...iconProps} />;
  if (label === "Products") return <ShoppingCart {...iconProps} />;
  if (label === "Inventory") return <Archive {...iconProps} />;
  if (label === "Promotions") return <Sparkles {...iconProps} />;
  if (label === "Settings") return <Clock3 {...iconProps} />;
  return <span className="dashboard-icon">◫</span>;
}

function adminTitle(page: AdminPage) {
  return page === "Dashboard" ? "A look at your little world." : page;
}

function AdminDashboard({
  products,
  ordering,
}: {
  products: Product[];
  ordering: typeof orderingConfig;
}) {
  const { settings } = useBackend();
  const [summary, setSummary] = useState<AdminDashboardSummary | null>(null);
  const [recentOrders, setRecentOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const [nextSummary, nextOrders] = await Promise.all([
          fetchAdminDashboardSummary(),
          fetchAdminOrders(5),
        ]);
        if (!active) return;
        setSummary(nextSummary);
        setRecentOrders(nextOrders);
        setError("");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load dashboard data.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const channel = getSupabaseClient()
      .channel("admin-dashboard-orders")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => {
        void refresh();
      })
      .subscribe((channelStatus, channelError) => {
        if (active && channelStatus === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Live dashboard updates could not connect.");
        }
      });
    return () => {
      active = false;
      void getSupabaseClient().removeChannel(channel);
    };
  }, []);

  const stats = [
    ["Today's orders", summary ? String(summary.today_total_orders) : "—", "Orders placed today"],
    ["Today's sales", summary ? formatPrice(summary.today_sales) : "—", "Completed orders only"],
    ["Pending", summary ? String(summary.pending_orders) : "—", "Awaiting a decision"],
    ["Preparing", summary ? String(summary.preparing_orders) : "—", "In the kitchen"],
    ["Completed today", summary ? String(summary.completed_orders) : "—", "Delivered and completed"],
    ["Advance orders", summary ? String(summary.scheduled_advance_orders) : "—", "Scheduled for a future date"],
  ];

  return (
    <>
      <div className="admin-welcome"><div><span className="eyebrow">{new Intl.DateTimeFormat("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date()).toUpperCase()}</span><h2>Welcome to your little kitchen <span>✳</span></h2><p>Your live menu and business settings are connected.</p></div><div className="open-status">Operating hours · {formatOperatingHours(ordering)}</div></div>
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      <div className="admin-stats">{stats.map(([label, value, note]) => <article className="stat-card" key={label}><span>{label}</span><strong>{loading ? "…" : value}</strong><small>{note}</small></article>)}</div>
      {summary && (
        <div className="admin-reports-grid">
          <AdminSalesChart
            title="Daily completed sales"
            subtitle="Last seven days · Asia/Manila"
            points={summary.daily_sales.map((point) => ({
              label: new Intl.DateTimeFormat("en-PH", { weekday: "short", timeZone: "UTC" }).format(new Date(`${point.date}T12:00:00Z`)),
              sales: point.sales,
            }))}
          />
          <AdminSalesChart
            title="Monthly completed sales"
            subtitle={`Current month · ${formatPrice(summary.current_month_sales)}`}
            points={summary.monthly_sales.map((point) => ({
              label: new Intl.DateTimeFormat("en-PH", { month: "short", timeZone: "UTC" }).format(new Date(`${point.month}T12:00:00Z`)),
              sales: point.sales,
            }))}
          />
        </div>
      )}
      <div className="admin-lower-grid">
        <section className="admin-panel">
          <div className="panel-title"><div><span className="eyebrow">THE ORDER DESK</span><h3>Latest orders</h3></div><Link to="/admin/orders" className="text-link">Review orders <ArrowRight size={14} /></Link></div>
          {loading && <p className="admin-list-note">Loading orders…</p>}
          {!loading && recentOrders.length === 0 && <div className="admin-empty"><span className="admin-empty-icon"><ShoppingBag size={19} /></span><b>No orders yet</b><p>New customer orders will appear here automatically.</p></div>}
          {recentOrders.map((order) => <div className="dashboard-order-row" key={order.id}><div><b>{order.order_reference}</b><span>{order.customer_name}</span></div><span className={`order-status-pill status-${order.status}`}>{formatOrderStatus(order.status)}</span><strong>{formatPrice(order.total)}</strong></div>)}
        </section>
        <section className="admin-panel"><div className="panel-title"><div><span className="eyebrow">YOUR LITTLE MENU</span><h3>Popular picks</h3></div><Link to="/admin/products" className="text-link">See menu <ArrowRight size={14} /></Link></div>{products.slice(0, 3).map((product, index) => <div className="popular-row" key={product.id}><span className="popular-rank">0{index + 1}</span><img src={product.image} alt="" /><b>{product.name}</b><span>{formatPrice(product.price)}</span></div>)}<p className="admin-list-note">{products.length} active products · Delivery {formatPrice(settings.delivery_fee)}</p></section>
      </div>
    </>
  );
}

function AdminSalesChart({
  title,
  subtitle,
  points,
}: {
  title: string;
  subtitle: string;
  points: { label: string; sales: number }[];
}) {
  const maximum = Math.max(...points.map((point) => point.sales), 0);
  return (
    <section className="admin-panel sales-chart">
      <div className="panel-title"><div><span className="eyebrow">COMPLETED ORDERS ONLY</span><h3>{title}</h3></div><BarChart3 size={17} /></div>
      <p className="sales-chart-subtitle">{subtitle}</p>
      <div className="sales-bars" role="img" aria-label={`${title}: ${points.map((point) => `${point.label} ${formatPrice(point.sales)}`).join(", ")}`}>
        {points.map((point) => (
          <div className="sales-bar-column" key={point.label} title={`${point.label}: ${formatPrice(point.sales)}`}>
            <span>{formatPrice(point.sales)}</span>
            <div className="sales-bar-track"><i style={{ height: maximum > 0 ? `${Math.max(4, point.sales / maximum * 100)}%` : "0%" }} /></div>
            <small>{point.label}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

function AdminOrders() {
  const [searchParams] = useSearchParams();
  const highlightedReference = searchParams.get("orderRef");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingOrder, setUpdatingOrder] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const nextOrders = await fetchAdminOrders();
        if (active) {
          setOrders(nextOrders);
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load orders.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const channel = getSupabaseClient()
      .channel("admin-order-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => {
        void refresh();
      })
      .subscribe((channelStatus, channelError) => {
        if (active && channelStatus === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Realtime order updates could not connect.");
        }
      });
    return () => {
      active = false;
      void getSupabaseClient().removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    if (!highlightedReference || orders.length === 0) return;
    document.getElementById(`order-${highlightedReference}`)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [highlightedReference, orders]);

  async function changeStatus(orderId: string, status: OrderStatus) {
    setUpdatingOrder(orderId);
    setError("");
    try {
      const updated = await updateAdminOrderStatus(orderId, status);
      setOrders((current) => current.map((order) => order.id === orderId ? { ...order, ...updated } : order));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update order status.");
    } finally {
      setUpdatingOrder("");
    }
  }

  return (
    <section className="admin-panel admin-list-panel">
      <div className="panel-title"><div><span className="eyebrow">YOUR ORDER DESK</span><h3>Incoming orders</h3></div><span className="preview-label">LIVE · REALTIME</span></div>
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {loading ? <p className="admin-list-note">Loading orders…</p> : orders.length === 0 ? (
        <div className="admin-empty large"><span className="admin-empty-icon"><ShoppingBag size={21} /></span><b>No orders to show yet</b><p>New customer orders will appear here automatically.</p></div>
      ) : (
        <div className="admin-orders-list">
          {orders.map((order) => (
            <article className={`admin-order-card${order.order_reference === highlightedReference ? " notification-target" : ""}`} id={`order-${order.order_reference}`} key={order.id}>
              <div className="admin-order-heading">
                <div><span className="eyebrow">{order.order_reference}</span><h3>{order.customer_name}</h3><a href={`tel:${order.customer_mobile.replace(/[^\d+]/g, "")}`}>{order.customer_mobile}</a></div>
                <div className="admin-order-controls">
                  <select aria-label={`Update status for ${order.order_reference}`} value={order.status} disabled={updatingOrder === order.id} onChange={(event) => void changeStatus(order.id, event.target.value as OrderStatus)}>{orderStatuses.filter((status) => !["completed", "rejected", "cancelled"].includes(order.status) || status === order.status).map((status) => <option value={status} key={status}>{formatOrderStatus(status)}</option>)}</select>
                  {order.status === "pending" && <div className="order-decision-actions"><button type="button" className="admin-action-button accept" disabled={updatingOrder === order.id} onClick={() => void changeStatus(order.id, "accepted")}><Check size={13} /> Accept</button><button type="button" className="admin-action-button reject" disabled={updatingOrder === order.id} onClick={() => void changeStatus(order.id, "rejected")}><X size={13} /> Reject</button></div>}
                  {!["completed", "rejected", "cancelled"].includes(order.status) && <button type="button" className="admin-action-button reject" disabled={updatingOrder === order.id} onClick={() => {
                    if (window.confirm(`Cancel order ${order.order_reference}? Its reserved stock will be returned.`)) {
                      void changeStatus(order.id, "cancelled");
                    }
                  }}><X size={13} /> Cancel order</button>}
                </div>
              </div>
              <div className="admin-order-meta"><span><CalendarDays size={13} /> {formatDeliveryDate(order.delivery_date)} · {formatDeliveryTime(order.delivery_time, order.slot_interval_minutes)}</span><b>{formatPrice(order.total)} · {order.payment_method}</b></div>
              <div className="admin-order-info-grid">
                <div>
                  <span>Delivery address</span>
                  <b>{order.delivery_address}</b>
                  <small>{order.purok_landmark}</small>
                  {typeof order.delivery_latitude === "number" && typeof order.delivery_longitude === "number" && (
                    <>
                      <small>{order.delivery_latitude.toFixed(6)}, {order.delivery_longitude.toFixed(6)}</small>
                      <iframe
                        className="admin-order-map"
                        src={`https://maps.google.com/maps?q=${order.delivery_latitude},${order.delivery_longitude}&z=16&output=embed`}
                        title={`Delivery location for order ${order.order_reference}`}
                        loading="lazy"
                        referrerPolicy="no-referrer-when-downgrade"
                      />
                      <a
                        className="admin-location-link"
                        href={`https://www.google.com/maps/search/?api=1&query=${order.delivery_latitude},${order.delivery_longitude}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <MapPin size={12} /> Open larger map
                      </a>
                    </>
                  )}
                </div>
                <div><span>Order items</span>{order.items.map((item) => <small key={item.id}>{item.quantity} × {item.product_name}{item.addons.length > 0 ? ` (${formatOrderAddonDetails(item.addons)})` : ""} · {formatPrice(item.line_total)}</small>)}</div>
                <div><span>Payment summary</span><small>Subtotal · {formatPrice(order.subtotal)}</small><small>Delivery · {order.delivery_fee === 0 ? "Free" : formatPrice(order.delivery_fee)}</small>{order.discount > 0 && <small>Discount · −{formatPrice(order.discount)}</small>}<b>Total · {formatPrice(order.total)}</b></div>
                <div><span>Delivery instructions</span><small>{order.order_notes || "No special instructions."}</small></div>
              </div>
              <div className="order-timeline"><b>Status timestamps</b>{[
                ["Accepted", order.accepted_at],
                ["Rejected", order.rejected_at],
                ["Preparing", order.preparing_at],
                ["Ready for delivery", order.ready_for_delivery_at],
                ["Out for delivery", order.out_for_delivery_at],
                ["Completed", order.completed_at],
                ["Cancelled", order.cancelled_at],
              ].filter(([, timestamp]) => timestamp).map(([label, timestamp]) => <span key={label as string}>{label as string} · {formatAdminTimestamp(timestamp as string)}</span>)}
                {!order.accepted_at && !order.rejected_at && !order.preparing_at && !order.ready_for_delivery_at && !order.out_for_delivery_at && !order.completed_at && !order.cancelled_at && <span>No status changes recorded yet.</span>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

type ProductEditorDraft = {
  id?: string;
  slug?: string;
  category_id: string;
  name: string;
  description: string;
  price: string;
  image_url: string;
  badge: string;
  is_active: boolean;
  is_available: boolean;
  addon_ids: string[];
};

type AddonEditorDraft = {
  id?: string;
  name: string;
  price: string;
  is_active: boolean;
};

function AdminProducts({
  categories,
  onCatalogChange,
}: {
  categories: { id: string; name: string }[];
  onCatalogChange: () => Promise<void>;
}) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [draft, setDraft] = useState<ProductEditorDraft | null>(null);
  const [addonOptions, setAddonOptions] = useState<AddonOptionRow[]>([]);
  const [addonDraft, setAddonDraft] = useState<AddonEditorDraft | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));

  async function loadProducts() {
    const [nextProducts, nextAddons] = await Promise.all([
      fetchAdminProducts(),
      fetchAdminAddonOptions(),
    ]);
    setProducts(nextProducts);
    setAddonOptions(nextAddons);
  }

  useEffect(() => {
    let active = true;
    Promise.all([fetchAdminProducts(), fetchAdminAddonOptions()])
      .then(([items, addons]) => {
        if (active) {
          setProducts(items);
          setAddonOptions(addons);
        }
      })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load products."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function startNewProduct() {
    setDraft({
      category_id: categories[0]?.id ?? "",
      name: "",
      description: "",
      price: "",
      image_url: "",
      badge: "",
      is_active: true,
      is_available: true,
      addon_ids: [],
    });
    setImageFile(null);
    setError("");
  }

  function editProduct(product: AdminProduct) {
    setDraft({
      id: product.id,
      slug: product.slug,
      category_id: product.category_id,
      name: product.name,
      description: product.description,
      price: String(product.price),
      image_url: product.image_url,
      badge: product.badge ?? "",
      is_active: product.is_active,
      is_available: product.is_available,
      addon_ids: product.addon_ids,
    });
    setImageFile(null);
    setError("");
  }

  async function saveProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const price = Number(draft.price);
    if (!Number.isSafeInteger(price) || price < 0) {
      setError("Enter a whole-number price of zero or more.");
      return;
    }
    if (!draft.category_id) {
      setError("Choose a category.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const imageUrl = imageFile ? await uploadProductImage(imageFile) : draft.image_url.trim();
      if (!imageUrl) throw new Error("Provide an image URL or upload a product image.");
      await saveAdminProduct({
        ...(draft.id ? { id: draft.id, slug: draft.slug } : {}),
        category_id: draft.category_id,
        name: draft.name,
        description: draft.description,
        price,
        image_url: imageUrl,
        badge: draft.badge,
        is_active: draft.is_active,
        is_available: draft.is_available,
        addon_ids: draft.addon_ids,
      });
      await Promise.all([loadProducts(), onCatalogChange()]);
      setDraft(null);
      setImageFile(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save product.");
    } finally {
      setSaving(false);
    }
  }

  async function updateProduct(product: AdminProduct, changes: Partial<Pick<AdminProduct, "is_active" | "is_available">>) {
    setError("");
    try {
      await saveAdminProduct({
        id: product.id,
        slug: product.slug,
        category_id: product.category_id,
        name: product.name,
        description: product.description,
        price: product.price,
        image_url: product.image_url,
        badge: product.badge,
        is_active: changes.is_active ?? product.is_active,
        is_available: changes.is_available ?? product.is_available,
        addon_ids: product.addon_ids,
      });
      await Promise.all([loadProducts(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update product.");
    }
  }

  async function saveAddon() {
    if (!addonDraft || saving) return;
    const price = Number(addonDraft.price);
    if (!Number.isSafeInteger(price) || price < 0) {
      setError("Enter a whole-number extra flavor price of zero or more.");
      return;
    }
    if (!addonDraft.name.trim()) {
      setError("Enter a name for the flavor.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const savedAddon = await saveAdminAddonOption({
        ...(addonDraft.id ? { id: addonDraft.id } : {}),
        name: addonDraft.name,
        price,
        is_active: addonDraft.is_active,
      });
      setAddonOptions((current) => [
        ...current.filter((addon) => addon.id !== savedAddon.id),
        savedAddon,
      ].sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name)));
      if (!addonDraft.id && savedAddon.is_active) {
        setDraft((current) => current && ({
          ...current,
          addon_ids: [...current.addon_ids, savedAddon.id],
        }));
      }
      setAddonDraft(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save flavor.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAddonOptionStatus(addon: AddonOptionRow) {
    setError("");
    try {
      await saveAdminAddonOption({ ...addon, is_active: !addon.is_active });
      await Promise.all([loadProducts(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update flavor availability.");
    }
  }

  function editAddon(addon: AddonOptionRow) {
    setAddonDraft({
      id: addon.id,
      name: addon.name,
      price: String(addon.price),
      is_active: addon.is_active,
    });
    setError("");
  }

  function toggleProductAddon(addonId: string, checked: boolean) {
    if (!draft) return;
    setDraft({
      ...draft,
      addon_ids: checked
        ? [...draft.addon_ids, addonId]
        : draft.addon_ids.filter((id) => id !== addonId),
    });
  }

  return (
    <section className="admin-panel admin-list-panel">
      <div className="panel-title"><div><span className="eyebrow">YOUR MENU, YOUR WAY</span><h3>Products</h3></div><div className="inventory-panel-actions"><Link className="admin-action-button" to="/admin/inventory">Manage stock</Link><button type="button" className="admin-action-button accept" onClick={startNewProduct}><Plus size={14} /> Add product</button></div></div>
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {draft && (
        <form className="admin-editor-form" onSubmit={(event) => void saveProduct(event)}>
          <div className="panel-title"><div><span className="eyebrow">{draft.id ? "EDIT MENU ITEM" : "NEW MENU ITEM"}</span><h3>{draft.id ? draft.name : "Add a product"}</h3></div><button type="button" className="admin-close-button" onClick={() => setDraft(null)} aria-label="Close product editor"><X size={17} /></button></div>
          <div className="admin-form-grid">
            <label>Product name<input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Category<select required value={draft.category_id} onChange={(event) => setDraft({ ...draft, category_id: event.target.value })}><option value="">Choose category</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>
            <label>Price (₱)<input type="number" min="0" step="1" required value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} /></label>
            <label>Badge <span className="optional">(optional)</span><input maxLength={40} value={draft.badge} onChange={(event) => setDraft({ ...draft, badge: event.target.value })} /></label>
            <label className="admin-form-wide">Description<textarea rows={2} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
            <label className="admin-form-wide">Image URL<input type="url" value={draft.image_url} onChange={(event) => setDraft({ ...draft, image_url: event.target.value })} placeholder="https://…" /></label>
            <label className="admin-form-wide image-file-label"><ImagePlus size={16} /> Upload image (JPG, PNG, WebP · max 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setImageFile(event.target.files?.[0] ?? null)} /></label>
          </div>
          <fieldset className="admin-addon-assignment">
            <legend>Flavor choices for this product</legend>
            <p className="admin-addon-help">Customers choose one included flavor in their bag. The price below applies to each additional flavor.</p>
            <button type="button" className="admin-action-button accept addon-create-button" onClick={() => setAddonDraft({ name: "", price: "", is_active: true })}><Plus size={13} /> Add flavor</button>
            {addonDraft && (
              <div className="admin-addon-form">
                <label>Flavor name<input required maxLength={80} value={addonDraft.name} onChange={(event) => setAddonDraft({ ...addonDraft, name: event.target.value })} /></label>
                <label>Extra flavor price (₱)<input type="number" min="0" step="1" required value={addonDraft.price} onChange={(event) => setAddonDraft({ ...addonDraft, price: event.target.value })} /></label>
                {addonDraft.id && <label className="admin-addon-active"><input type="checkbox" checked={addonDraft.is_active} onChange={(event) => setAddonDraft({ ...addonDraft, is_active: event.target.checked })} /> Available</label>}
                <div className="admin-addon-actions"><button className="admin-action-button accept" type="button" disabled={saving} onClick={() => void saveAddon()}>{saving ? "Saving…" : "Save flavor"}</button><button type="button" className="admin-action-button" onClick={() => setAddonDraft(null)}>Cancel</button></div>
              </div>
            )}
            {addonOptions.filter((addon) => addon.is_active || draft.addon_ids.includes(addon.id)).length === 0
              ? <p className="admin-list-note">No flavors yet. Create the choices customers can pick for this product.</p>
              : addonOptions.filter((addon) => addon.is_active || draft.addon_ids.includes(addon.id)).map((addon) => (
                <div className="admin-addon-assignment-row" key={addon.id}>
                  <label><input type="checkbox" checked={draft.addon_ids.includes(addon.id)} disabled={!addon.is_active && !draft.addon_ids.includes(addon.id)} onChange={(event) => toggleProductAddon(addon.id, event.target.checked)} /><span>{addon.name}{!addon.is_active && " (archived)"}</span><b>{formatPrice(addon.price)} extra</b></label>
                  <button type="button" className="admin-addon-edit" onClick={() => editAddon(addon)} aria-label={`Edit ${addon.name}`}><Pencil size={12} /></button>
                  <button type="button" className="admin-addon-edit" onClick={() => void saveAddonOptionStatus(addon)}>{addon.is_active ? "Archive" : "Restore"}</button>
                </div>
              ))}
          </fieldset>
          <div className="admin-inline-settings"><label><input type="checkbox" checked={draft.is_active} onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} /> Listed on customer menu</label><label><input type="checkbox" checked={draft.is_available} onChange={(event) => setDraft({ ...draft, is_available: event.target.checked })} /> Available to order</label></div>
          <button className="button button-gold" type="submit" disabled={saving}>{saving ? "Saving…" : "Save product"} <Check size={14} /></button>
        </form>
      )}
      {loading ? <p className="admin-list-note">Loading products…</p> : products.length === 0 ? <div className="admin-empty large"><b>No products yet</b><p>Add a product to publish it to the customer menu.</p></div> : (
        <div className="admin-product-list">
          {products.map((product) => (
            <div className={`admin-product-row ${!product.is_active ? "product-archived" : ""}`} key={product.id}>
              <img src={product.image_url} alt="" />
              <div><span className="product-category">{categoryNames.get(product.category_id) ?? "Uncategorized"}</span><b>{product.name}</b><small>{product.description}</small><small className="admin-stock-note">{product.inventory_tracked ? `Stock · ${product.stock_quantity} units` : "Stock not tracked · add a purchase in Inventory"}</small></div>
              <span>{formatPrice(product.price)}</span>
              <span className={`availability ${!product.is_available || !product.is_active || (product.inventory_tracked && product.stock_quantity === 0) ? "unavailable" : ""}`}><i />{!product.is_active ? "Archived" : product.inventory_tracked && product.stock_quantity === 0 ? "Sold out" : product.is_available ? "Available" : "Sold out"}</span>
              <div className="admin-product-actions">
                <button type="button" aria-label={`Edit ${product.name}`} onClick={() => editProduct(product)}><Pencil size={14} /></button>
                {product.is_active && <button type="button" aria-label={`Mark ${product.name} ${product.is_available ? "sold out" : "available"}`} onClick={() => void updateProduct(product, { is_available: !product.is_available })}>{product.is_available ? <X size={14} /> : <Check size={14} />}</button>}
                <button type="button" aria-label={`${product.is_active ? "Archive" : "Restore"} ${product.name}`} onClick={() => void updateProduct(product, { is_active: !product.is_active })}>{product.is_active ? <Archive size={14} /> : <RotateCcw size={14} />}</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="admin-list-note">Archiving hides a product from the customer menu without removing existing order history.</p>
    </section>
  );
}

function AdminInventory({ onCatalogChange }: { onCatalogChange: () => Promise<void> }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [purchases, setPurchases] = useState<InventoryPurchaseRow[]>([]);
  const [sales, setSales] = useState<AdminInventorySale[]>([]);
  const [summary, setSummary] = useState<AdminInventorySummary | null>(null);
  const [purchaseProductId, setPurchaseProductId] = useState("");
  const [purchaseQuantity, setPurchaseQuantity] = useState("1");
  const [purchaseUnitCost, setPurchaseUnitCost] = useState("");
  const [supplier, setSupplier] = useState("");
  const [saleProductId, setSaleProductId] = useState("");
  const [saleQuantity, setSaleQuantity] = useState("1");
  const [customerName, setCustomerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshInventory = useCallback(async () => {
    const [nextProducts, nextSummary, history] = await Promise.all([
      fetchAdminProducts(),
      fetchAdminInventorySummary(),
      fetchInventoryHistory(),
    ]);
    setProducts(nextProducts);
    setSummary(nextSummary);
    setPurchases(history.purchases);
    setSales(history.sales);
    setPurchaseProductId((current) => current || nextProducts[0]?.id || "");
    setSaleProductId((current) =>
      current || nextProducts.find((product) => product.inventory_tracked && product.stock_quantity > 0)?.id || "",
    );
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        await refreshInventory();
        if (active) setError("");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load inventory.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void refresh();
    const client = getSupabaseClient();
    const channel = client
      .channel("admin-inventory-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_purchases" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_sales" }, () => { void refresh(); })
      .subscribe((status, channelError) => {
        if (active && status === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Live inventory updates could not connect.");
        }
      });
    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [refreshInventory]);

  async function savePurchase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(purchaseQuantity);
    const unitCost = Number(purchaseUnitCost);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000) {
      setError("Enter a whole-number purchase quantity from 1 to 100,000.");
      return;
    }
    if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 99999999.99) {
      setError("Enter a valid unit cost of zero or more.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInventoryPurchase({
        productId: purchaseProductId,
        quantity,
        unitCost,
        supplier: supplier.trim(),
      });
      setPurchaseQuantity("1");
      setPurchaseUnitCost("");
      setSupplier("");
      setNotice("Stock purchase recorded.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the stock purchase.");
    } finally {
      setSaving(false);
    }
  }

  async function saveInPersonSale(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(saleQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
      setError("Enter a whole-number sale quantity from 1 to 99.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInPersonSale({
        productId: saleProductId,
        quantity,
        customerName: customerName.trim(),
      });
      setSaleQuantity("1");
      setCustomerName("");
      setNotice("In-person sale recorded and stock updated.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the sale.");
    } finally {
      setSaving(false);
    }
  }

  async function cancelSale(sale: AdminInventorySale) {
    if (!window.confirm("Cancel this in-person sale? Its stock will be restored and it will be removed from sales and profit totals.")) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await cancelInPersonSale(sale.id);
      setNotice("Sale cancelled and stock restored.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel the sale.");
    } finally {
      setSaving(false);
    }
  }

  const productNames = new Map(products.map((product) => [product.id, product.name]));
  const trackedProducts = products.filter((product) => product.inventory_tracked);
  const availableForInPerson = trackedProducts.filter((product) => product.stock_quantity > 0);

  return (
    <div className="inventory-page">
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {notice && <p className="form-notice inventory-success" role="status">{notice}</p>}
      {loading ? <section className="admin-panel"><p className="admin-list-note">Loading inventory…</p></section> : (
        <>
          <section className="admin-stats inventory-stats">
            <div className="stat-card"><span>Products with stock tracking</span><strong>{summary?.tracked_products ?? 0}</strong><small>Purchases enable tracking for a product</small></div>
            <div className="stat-card"><span>Units on hand</span><strong>{summary?.units_in_stock ?? 0}</strong><small>{summary?.pending_online_orders ?? 0} online orders awaiting completion</small></div>
            <div className="stat-card"><span>Completed sales</span><strong>{formatInventoryMoney(summary?.completed_sales ?? 0)}</strong><small>Online and in-person product sales</small></div>
            <div className="stat-card"><span>Purchase spend</span><strong>{formatInventoryMoney(summary?.purchase_spend ?? 0)}</strong><small>Recorded stock purchases</small></div>
            <div className="stat-card"><span>Gross profit · known costs</span><strong>{formatInventoryMoney(summary?.gross_profit ?? 0)}</strong><small>Cost of goods: {formatInventoryMoney(summary?.tracked_cost_of_goods ?? 0)}</small></div>
          </section>
          <p className="admin-list-note inventory-explainer">Stock is counted in sellable menu items. Purchases use weighted-average unit cost. Online orders reserve stock when submitted; rejected or cancelled orders return it. Gross profit excludes sales with no recorded purchase cost, addon costs, delivery fees, and other operating expenses.</p>

          <div className="inventory-actions-grid">
            <form className="admin-panel inventory-form" onSubmit={(event) => void savePurchase(event)}>
              <div className="panel-title"><div><span className="eyebrow">RESTOCK</span><h3>Record a purchase</h3></div></div>
              <label>Product<select required value={purchaseProductId} onChange={(event) => setPurchaseProductId(event.target.value)}><option value="">Choose product</option>{products.map((product) => <option value={product.id} key={product.id}>{product.name}</option>)}</select></label>
              <div className="inventory-input-row">
                <label>Quantity bought<input required type="number" min="1" max="100000" step="1" value={purchaseQuantity} onChange={(event) => setPurchaseQuantity(event.target.value)} /></label>
                <label>Cost per item (₱)<input required type="number" min="0" max="99999999.99" step="0.01" value={purchaseUnitCost} onChange={(event) => setPurchaseUnitCost(event.target.value)} /></label>
              </div>
              <label>Supplier <span className="optional">(optional)</span><input maxLength={120} value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
              <button className="admin-action-button accept" type="submit" disabled={saving || !purchaseProductId}>{saving ? "Saving…" : "Add purchase to stock"}</button>
            </form>

            <form className="admin-panel inventory-form" onSubmit={(event) => void saveInPersonSale(event)}>
              <div className="panel-title"><div><span className="eyebrow">WALK-IN</span><h3>Record an in-person sale</h3></div></div>
              <label>Product<select required value={saleProductId} onChange={(event) => setSaleProductId(event.target.value)}><option value="">Choose in-stock product</option>{availableForInPerson.map((product) => <option value={product.id} key={product.id}>{product.name} · {product.stock_quantity} left</option>)}</select></label>
              <div className="inventory-input-row">
                <label>Quantity sold<input required type="number" min="1" max="99" step="1" value={saleQuantity} onChange={(event) => setSaleQuantity(event.target.value)} /></label>
                <label>Unit selling price<input readOnly value={saleProductId ? formatPrice(products.find((product) => product.id === saleProductId)?.price ?? 0) : "Select a product"} /></label>
              </div>
              <label>Customer name <span className="optional">(optional)</span><input maxLength={120} value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
              <button className="admin-action-button accept" type="submit" disabled={saving || !saleProductId}>{saving ? "Saving…" : "Record sale"}</button>
            </form>
          </div>

          <section className="admin-panel admin-list-panel inventory-stock-panel">
            <div className="panel-title"><div><span className="eyebrow">CURRENT STOCK</span><h3>Products on hand</h3></div><Link className="text-link" to="/admin/products">Manage products <ArrowRight size={14} /></Link></div>
            {products.length === 0 ? <p className="admin-list-note">Add products before recording purchases.</p> : (
              <div className="inventory-table-wrap">
                <table className="inventory-table">
                  <thead><tr><th>Product</th><th>Stock</th><th>Average cost</th><th>Menu price</th><th>Customer menu</th></tr></thead>
                  <tbody>{products.map((product) => (
                    <tr key={product.id}>
                      <td>{product.name}</td>
                      <td>{product.inventory_tracked ? `${product.stock_quantity} units` : "Not tracked"}</td>
                      <td>{product.inventory_tracked ? formatInventoryMoney(product.average_unit_cost) : "—"}</td>
                      <td>{formatPrice(product.price)}</td>
                      <td>{!product.is_active ? "Archived" : !product.is_available ? "Unavailable" : product.inventory_tracked && product.stock_quantity === 0 ? "Sold out" : "Available"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <div className="inventory-history-grid">
            <section className="admin-panel admin-list-panel">
              <div className="panel-title"><div><span className="eyebrow">PURCHASE LOG</span><h3>Recent stock purchases</h3></div><span className="preview-label">{purchases.length} RECORDS</span></div>
              {purchases.length === 0 ? <p className="admin-list-note">Purchases you record will appear here.</p> : (
                <div className="inventory-table-wrap"><table className="inventory-table">
                  <thead><tr><th>Date</th><th>Product</th><th>Qty</th><th>Unit cost</th><th>Total cost</th></tr></thead>
                  <tbody>{purchases.map((purchase) => (
                    <tr key={purchase.id}>
                      <td>{formatAdminTimestamp(purchase.created_at)}</td>
                      <td>{productNames.get(purchase.product_id) ?? "Archived product"}{purchase.supplier && <small>{purchase.supplier}</small>}</td>
                      <td>{purchase.quantity}</td>
                      <td>{formatInventoryMoney(purchase.unit_cost)}</td>
                      <td>{formatInventoryMoney(purchase.unit_cost * purchase.quantity)}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
            <section className="admin-panel admin-list-panel">
              <div className="panel-title"><div><span className="eyebrow">SALES LOG</span><h3>Recent sales</h3></div><Link className="text-link" to="/admin/orders">Online orders <ArrowRight size={14} /></Link></div>
              {sales.length === 0 ? <p className="admin-list-note">Completed online and in-person sales will appear here.</p> : (
                <div className="inventory-table-wrap"><table className="inventory-table">
                  <thead><tr><th>Date / customer</th><th>Items</th><th>Total</th><th>Status</th><th /></tr></thead>
                  <tbody>{sales.map((sale) => (
                    <tr key={sale.id}>
                      <td>{formatAdminTimestamp(sale.created_at)}<small>{sale.source === "online" ? "Online order" : sale.customer_name || "Walk-in"}</small></td>
                      <td>{sale.items.map((item) => `${item.quantity} × ${item.product_name}`).join(", ")}</td>
                      <td>{formatPrice(sale.items.reduce((total, item) => total + item.line_total, 0))}</td>
                      <td>{sale.status === "pending" ? "Order pending" : sale.status === "completed" ? "Completed" : "Cancelled"}</td>
                      <td>{sale.source === "in_person" && sale.status === "completed" && <button className="admin-action-button reject" type="button" disabled={saving} onClick={() => void cancelSale(sale)}>Cancel sale</button>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function formatInventoryMoney(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

type PromotionEditorDraft = {
  id?: string;
  title: string;
  description: string;
  offer_label: string;
  image_url: string;
  call_to_action: string;
  sort_order: string;
  is_active: boolean;
};

function AdminPromotions({ onPromotionsChange }: { onPromotionsChange: () => Promise<void> }) {
  const [promotions, setPromotions] = useState<PromotionRow[]>([]);
  const [draft, setDraft] = useState<PromotionEditorDraft | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function loadPromotions() {
    setPromotions(await fetchAdminPromotions());
  }

  useEffect(() => {
    let active = true;
    fetchAdminPromotions()
      .then((items) => { if (active) setPromotions(items); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load promotions."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function startPromotion(promotion?: PromotionRow) {
    setDraft(promotion ? {
      id: promotion.id,
      title: promotion.title,
      description: promotion.description,
      offer_label: promotion.offer_label ?? "",
      image_url: promotion.image_url ?? "",
      call_to_action: promotion.call_to_action,
      sort_order: String(promotion.sort_order),
      is_active: promotion.is_active,
    } : {
      title: "",
      description: "",
      offer_label: "",
      image_url: "",
      call_to_action: "Find your favorites",
      sort_order: String(promotions.length),
      is_active: true,
    });
    setImageFile(null);
    setError("");
  }

  async function savePromotion(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const sortOrder = Number(draft.sort_order);
    if (!Number.isInteger(sortOrder) || sortOrder < 0) {
      setError("Display order must be a whole number of zero or more.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const imageUrl = imageFile
        ? await uploadProductImage(imageFile, "promotions")
        : draft.image_url.trim() || null;
      await saveAdminPromotion({
        ...(draft.id ? { id: draft.id } : {}),
        title: draft.title,
        description: draft.description,
        offer_label: draft.offer_label,
        image_url: imageUrl,
        call_to_action: draft.call_to_action,
        sort_order: sortOrder,
        is_active: draft.is_active,
      });
      await Promise.all([loadPromotions(), onPromotionsChange()]);
      setDraft(null);
      setImageFile(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save promotion.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePromotion(promotion: PromotionRow) {
    setError("");
    try {
      await saveAdminPromotion({
        id: promotion.id,
        title: promotion.title,
        description: promotion.description,
        offer_label: promotion.offer_label,
        image_url: promotion.image_url,
        call_to_action: promotion.call_to_action,
        sort_order: promotion.sort_order,
        is_active: !promotion.is_active,
      });
      await Promise.all([loadPromotions(), onPromotionsChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update promotion.");
    }
  }

  return (
    <section className="admin-panel admin-list-panel">
      <div className="panel-title"><div><span className="eyebrow">A LITTLE SOMETHING EXTRA</span><h3>Promotions</h3></div><button type="button" className="admin-action-button accept" onClick={() => startPromotion()}><Plus size={14} /> New promotion</button></div>
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {draft && (
        <form className="admin-editor-form" onSubmit={(event) => void savePromotion(event)}>
          <div className="panel-title"><div><span className="eyebrow">{draft.id ? "EDIT PROMOTION" : "NEW PROMOTION"}</span><h3>{draft.title || "Promotion details"}</h3></div><button type="button" className="admin-close-button" aria-label="Close promotion editor" onClick={() => setDraft(null)}><X size={17} /></button></div>
          <div className="admin-form-grid">
            <label>Headline<input required maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
            <label>Offer label <span className="optional">(optional)</span><input maxLength={80} value={draft.offer_label} onChange={(event) => setDraft({ ...draft, offer_label: event.target.value })} /></label>
            <label className="admin-form-wide">Description<textarea rows={3} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
            <label>Button label<input maxLength={60} value={draft.call_to_action} onChange={(event) => setDraft({ ...draft, call_to_action: event.target.value })} /></label>
            <label>Display order<input type="number" min="0" step="1" value={draft.sort_order} onChange={(event) => setDraft({ ...draft, sort_order: event.target.value })} /></label>
            <label className="admin-form-wide">Banner image URL<input type="url" value={draft.image_url} onChange={(event) => setDraft({ ...draft, image_url: event.target.value })} placeholder="https://…" /></label>
            <label className="admin-form-wide image-file-label"><ImagePlus size={16} /> Upload banner image (JPG, PNG, WebP · max 5 MB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setImageFile(event.target.files?.[0] ?? null)} /></label>
          </div>
          <div className="admin-inline-settings"><label><input type="checkbox" checked={draft.is_active} onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} /> Show on customer homepage</label></div>
          <button className="button button-gold" type="submit" disabled={saving}>{saving ? "Saving…" : "Save promotion"} <Check size={14} /></button>
        </form>
      )}
      {loading ? <p className="admin-list-note">Loading promotions…</p> : promotions.length === 0 ? <div className="admin-empty large"><Tag size={22} /><b>No promotions yet</b><p>Create a special offer to feature it on the customer homepage.</p></div> : (
        <div className="promotion-list">
          {promotions.map((promotion) => (
            <article className={`promotion-admin-card ${!promotion.is_active ? "promotion-inactive" : ""}`} key={promotion.id}>
              {promotion.image_url ? <img src={promotion.image_url} alt="" /> : <div className="promotion-image-empty"><Sparkles size={20} /></div>}
              <div className="promotion-admin-copy"><span className="eyebrow">{promotion.offer_label || "SPECIAL OFFER"} · {promotion.is_active ? "LIVE" : "HIDDEN"}</span><h4>{promotion.title}</h4><p>{promotion.description}</p><small>Button: {promotion.call_to_action}</small></div>
              <div className="admin-product-actions"><button type="button" aria-label={`Edit ${promotion.title}`} onClick={() => startPromotion(promotion)}><Pencil size={14} /></button><button type="button" aria-label={`${promotion.is_active ? "Hide" : "Publish"} ${promotion.title}`} onClick={() => void togglePromotion(promotion)}>{promotion.is_active ? <Archive size={14} /> : <Check size={14} />}</button></div>
            </article>
          ))}
        </div>
      )}
      <p className="admin-list-note">Live promotions appear in the customer homepage feature section. Hiding a promotion preserves it for later; promotion copy does not change item prices or order totals.</p>
    </section>
  );
}

function AdminSettings({
  settings,
  onSave,
  canConfigureFreeDeliveryThreshold,
  role,
}: {
  settings: BusinessSettingsRow;
  onSave: (changes: Partial<Omit<BusinessSettingsRow, "id" | "updated_at">>) => Promise<void>;
  canConfigureFreeDeliveryThreshold: boolean;
  role: "owner" | "partner";
}) {
  const [draft, setDraft] = useState(() => settingsDraft(settings));
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setDraft(settingsDraft(settings));
  }, [settings]);

  function updateDraft<Key extends keyof ReturnType<typeof settingsDraft>>(
    field: Key,
    value: ReturnType<typeof settingsDraft>[Key],
  ) {
    setDraft((current) => ({ ...current, [field]: value }));
    setSaved(false);
    setError("");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fee = Number(draft.delivery_fee);
    const threshold = parseFreeDeliveryThreshold(draft.free_delivery_threshold);
    const opening = timeToMinute(draft.opening_time);
    const closing = timeToMinute(draft.closing_time);
    if (!draft.business_name.trim() || !draft.location.trim()) {
      setError("Enter a business name and location.");
      return;
    }
    if (!Number.isInteger(fee) || fee < 0) {
      setError("Enter a whole-number delivery fee of zero or more.");
      return;
    }
    if (draft.free_delivery_threshold.trim() && threshold === null) {
      setError("Enter a whole-number free-delivery threshold or leave it empty.");
      return;
    }
    if (opening === null || closing === null || closing - opening < settings.slot_interval_minutes) {
      setError("Business hours must include at least one full delivery window.");
      return;
    }
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      await onSave({
        business_name: draft.business_name.trim(),
        contact_number: draft.contact_number.trim() || null,
        location: draft.location.trim(),
        opening_time: `${draft.opening_time}:00`,
        closing_time: `${draft.closing_time}:00`,
        delivery_fee: fee,
        free_delivery_threshold: threshold,
        is_available: draft.is_available,
        advance_ordering_enabled: draft.advance_ordering_enabled,
      });
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save business settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
    <section className="admin-panel settings-panel"><div className="panel-title"><div><span className="eyebrow">THE LITTLE DETAILS</span><h3>Business settings</h3></div><span className="preview-label">SAVED TO SUPABASE</span></div>
      <form onSubmit={(event) => void save(event)}>
        <div className="setting-group"><div><b>Business details</b><p>What customers see when they visit.</p></div><div className="setting-fields">
          <label>Business name<input required maxLength={120} value={draft.business_name} onChange={(event) => updateDraft("business_name", event.target.value)} /></label>
          <label>Contact number <span className="optional">(optional)</span><input type="tel" maxLength={32} value={draft.contact_number} onChange={(event) => updateDraft("contact_number", event.target.value)} /></label>
          <label>Location<input required maxLength={300} value={draft.location} onChange={(event) => updateDraft("location", event.target.value)} /></label>
          <div className="form-row"><label>Opening time<input type="time" required value={draft.opening_time} onChange={(event) => updateDraft("opening_time", event.target.value)} /></label><label>Closing time<input type="time" required value={draft.closing_time} onChange={(event) => updateDraft("closing_time", event.target.value)} /></label></div>
          <small className="field-note">Times are in {settings.timezone}. Delivery windows are {settings.slot_interval_minutes} minutes long.</small>
        </div></div>
        <div className="setting-group"><div><b>Delivery</b><p>Set a fee and optional free-delivery minimum.</p></div><div className="setting-fields">
          <label>Standard delivery fee<div className="currency-input"><span>₱</span><input type="number" min="0" step="1" required value={draft.delivery_fee} onChange={(event) => updateDraft("delivery_fee", event.target.value)} /></div></label>
          <label>Free delivery on orders over <span className="optional">(optional)</span><div className="currency-input"><span>₱</span><input type="number" min="0" step="1" value={draft.free_delivery_threshold} onChange={(event) => updateDraft("free_delivery_threshold", event.target.value)} placeholder="Not set" disabled={!canConfigureFreeDeliveryThreshold} /></div></label>
          <small className="field-note">{canConfigureFreeDeliveryThreshold ? "Leave the minimum empty until you decide on a threshold." : "Only the Owner can configure this threshold."}</small>
        </div></div>
        <div className="setting-group"><div><b>Availability</b><p>Control current orders separately from advance scheduling.</p></div><div className="setting-fields">
          <label className="availability-setting"><input type="checkbox" checked={draft.is_available} onChange={(event) => updateDraft("is_available", event.target.checked)} /> Accept customer orders</label>
          <label className="availability-setting"><input type="checkbox" checked={draft.advance_ordering_enabled} onChange={(event) => updateDraft("advance_ordering_enabled", event.target.checked)} /> Allow advance ordering</label>
          <small className="field-note">When disabled, customers can only select delivery dates for today.</small>
        </div></div>
        <div className="setting-group"><div><b>Payment</b><p>Your current payment option.</p></div><div className="setting-fields"><div className="payment-choice"><span className="payment-icon">₱</span><span><b>Cash on delivery</b><small>Only payment method</small></span><Check size={17} /></div></div></div>
        {error && <p className="form-notice error-notice" role="alert">{error}</p>}
        <button className="button button-gold settings-save" type="submit" disabled={saving}><Check size={15} /> {saving ? "Saving…" : saved ? "Settings saved" : "Save business settings"}</button>
        {saved && <p className="settings-note" role="status">Settings are live for the customer menu and checkout.</p>}
      </form>
    </section>
    <AdminNotificationSettings role={role} />
    <AdminInstallSettings />
    </>
  );
}

function AdminInstallSettings() {
  const { canInstall, installed, installError, install } = useContext(InstallAppContext);

  return (
    <section className="admin-panel settings-panel">
      <div className="panel-title">
        <div><span className="eyebrow">YOUR DEVICE</span><h3>Install admin app</h3></div>
        <span className="preview-label">{installed ? "INSTALLED" : "OPTIONAL"}</span>
      </div>
      <div className="admin-install-option">
        <span className="admin-install-icon"><Smartphone size={19} /></span>
        <div>
          <b>{installed ? "Obed’s Menu is installed on this device" : "Add Obed’s Menu to this device"}</b>
          <p>The installed app opens the same site, including the admin dashboard after you sign in.</p>
        </div>
        {canInstall && !installed && (
          <button type="button" className="button button-outline notification-device-button" onClick={() => void install()}>
            <Smartphone size={15} /> Install on this device
          </button>
        )}
      </div>
      {!installed && !canInstall && (
        <p className="field-note admin-install-help">
          If no install button appears, open this site in your browser’s menu and choose “Install app” or “Add to Home Screen.” Installation is available only in supported browsers over HTTPS (or localhost).
        </p>
      )}
      {installError && <p className="form-notice error-notice" role="alert">{installError}</p>}
    </section>
  );
}

function AdminNotificationSettings({ role }: { role: "owner" | "partner" }) {
  const [settings, setSettings] = useState<NotificationAdminSettings | null>(null);
  const [smsRecipient, setSmsRecipient] = useState("");
  const [hasDeviceSubscription, setHasDeviceSubscription] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [devicePushManager, setDevicePushManager] = useState<PushManager | null>(null);

  const refresh = useCallback(async () => {
    const result = await invokeAdminNotificationFunction<NotificationAdminSettings>("settings");
    setSettings(result);
    setSmsRecipient(result.sms_recipient ?? "");
  }, []);

  useEffect(() => {
    let active = true;
    void refresh()
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load notification settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    if (!("serviceWorker" in navigator)) return () => { active = false; };
    void navigator.serviceWorker.ready
      .then((registration) => {
        if (!registration.pushManager) {
          if (active) {
            setError("Push notifications are unavailable in this browser context. On iPhone, install Obed's Admin on the Home Screen and open the installed app first.");
          }
          return null;
        }
        if (active) setDevicePushManager(registration.pushManager);
        return registration.pushManager.getSubscription();
      })
      .then((subscription) => {
        if (active && subscription) setHasDeviceSubscription(true);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not check this device's push subscription.");
      });
    return () => { active = false; };
  }, [refresh]);

  async function saveNotificationSettings(changes: {
    push_enabled: boolean;
    sms_enabled: boolean;
    sms_recipient: string;
  }) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await invokeAdminNotificationFunction("save-settings", changes);
      await refresh();
      setNotice("Notification settings saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save notification settings.");
    } finally {
      setBusy(false);
    }
  }

  async function setChannelEnabled(channel: "push" | "sms", enabled: boolean) {
    if (!settings) return;
    await saveNotificationSettings({
      push_enabled: channel === "push" ? enabled : settings.push_enabled,
      sms_enabled: channel === "sms" ? enabled : settings.sms_enabled,
      sms_recipient: smsRecipient,
    });
  }

  async function manageThisDevice() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const registration = await navigator.serviceWorker.ready;
      const pushManager = registration.pushManager;
      if (!pushManager) {
        throw new Error("Push notifications are unavailable in this browser context. On iPhone, install Obed's Admin on the Home Screen and open the installed app first.");
      }
      const existing = await pushManager.getSubscription();
      if (existing) {
        await invokeAdminNotificationFunction("unsubscribe", { endpoint: existing.endpoint });
        if (!await existing.unsubscribe()) throw new Error("The browser could not remove this device's push subscription.");
        setHasDeviceSubscription(false);
        setNotice("Push notifications are disabled on this device.");
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Allow notifications in your browser settings to subscribe this device.");
        const { publicKey } = await invokeAdminNotificationFunction<{ publicKey: string }>("push-key");
        const subscription = await pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(publicKey),
        });
        try {
          await invokeAdminNotificationFunction("subscribe", { subscription: subscription.toJSON() });
        } catch (cause) {
          await subscription.unsubscribe();
          throw cause;
        }
        setHasDeviceSubscription(true);
        setNotice("This device is subscribed to order push notifications.");
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update this device's push subscription.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTestPush() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await invokeAdminNotificationFunction<{ sent: number }>("test-push");
      setNotice(`Test push sent to ${result.sent} subscribed ${result.sent === 1 ? "device" : "devices"}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send a test push.");
    } finally {
      setBusy(false);
    }
  }

  const pushSupported = typeof window !== "undefined"
    && "Notification" in window
    && "serviceWorker" in navigator
    && devicePushManager !== null;

  return (
    <section className="admin-panel settings-panel notification-settings-panel">
      <div className="panel-title"><div><span className="eyebrow">STAY IN THE LOOP</span><h3>Order notifications</h3></div><span className="preview-label">SERVER-SECURE</span></div>
      {loading ? <p className="admin-list-note">Loading notification settings…</p> : (
        <>
          <div className="setting-group">
            <div><b>Mobile push</b><p>Each Owner or Partner device subscribes independently.</p></div>
            <div className="setting-fields notification-setting-fields">
              <label className="availability-setting"><input type="checkbox" checked={settings?.push_enabled ?? false} disabled={role !== "owner" || busy || (!settings?.push_configured && !settings?.push_enabled)} onChange={(event) => void setChannelEnabled("push", event.target.checked)} /> Enable order push notifications</label>
              <small className="field-note">{settings?.push_configured ? "VAPID is configured on the server." : "Push is unavailable until VAPID secrets are configured in Supabase."}</small>
              <button type="button" className="button button-outline notification-device-button" disabled={!pushSupported || busy} onClick={() => void manageThisDevice()}>
                <Smartphone size={15} /> {busy ? "Updating…" : hasDeviceSubscription ? "Unsubscribe this device" : "Subscribe this device"}
              </button>
              <button type="button" className="button button-outline notification-device-button" disabled={!hasDeviceSubscription || busy} onClick={() => void sendTestPush()}>
                Send test push
              </button>
              <small className="field-note">A test push checks this account&apos;s device delivery. New-order alerts also require the Supabase notifications database webhook.</small>
              {!pushSupported && <small className="field-note">Push requires a supported browser and a secure HTTPS connection. On iPhone, use this from Obed&apos;s Admin after adding it to the Home Screen.</small>}
              <div className="notification-device-summary">{settings?.devices.map((device) => <span key={device.role}>{device.role === "owner" ? "Owner" : "Partner"} · {device.count} {device.count === 1 ? "device" : "devices"}</span>)}</div>
              {settings?.push_enabled && settings.devices.every((device) => device.count === 0) && <small className="field-note">Push is enabled, but no admin devices have subscribed yet.</small>}
            </div>
          </div>
          <div className="setting-group">
            <div><b>SMS alerts</b><p>Uses Semaphore for new-order messages only.</p></div>
            <div className="setting-fields notification-setting-fields">
              <label className="availability-setting"><input type="checkbox" checked={settings?.sms_enabled ?? false} disabled={role !== "owner" || busy || (!settings?.sms_configured && !settings?.sms_enabled)} onChange={(event) => void setChannelEnabled("sms", event.target.checked)} /> Enable SMS notifications</label>
              <label>Owner notification number<input type="tel" value={smsRecipient} onChange={(event) => setSmsRecipient(event.target.value)} disabled={role !== "owner" || busy} placeholder="09XXXXXXXXX or +639XXXXXXXXX" /></label>
              <small className="field-note">{settings?.sms_configured ? "Semaphore credentials are configured on the server." : "SMS remains off until the Owner configures a Semaphore API key."} API errors are recorded and safely retried without resending successful alerts.</small>
              {role === "owner" && <button type="button" className="button button-outline notification-device-button" disabled={busy} onClick={() => void saveNotificationSettings({
                push_enabled: settings?.push_enabled ?? false,
                sms_enabled: settings?.sms_enabled ?? false,
                sms_recipient: smsRecipient,
              })}>Save notification settings</button>}
            </div>
          </div>
        </>
      )}
      {role === "partner" && <p className="field-note">Only the Owner can change global push and SMS settings. You can manage this account&apos;s device subscription.</p>}
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {notice && <p className="settings-note" role="status">{notice}</p>}
    </section>
  );
}

function decodeVapidKey(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  const key = new ArrayBuffer(bytes.length);
  new Uint8Array(key).set(bytes);
  return key;
}

function settingsDraft(settings: BusinessSettingsRow) {
  return {
    business_name: settings.business_name,
    contact_number: settings.contact_number ?? "",
    location: settings.location,
    opening_time: settings.opening_time.slice(0, 5),
    closing_time: settings.closing_time.slice(0, 5),
    delivery_fee: String(settings.delivery_fee),
    free_delivery_threshold: settings.free_delivery_threshold === null ? "" : String(settings.free_delivery_threshold),
    is_available: settings.is_available,
    advance_ordering_enabled: settings.advance_ordering_enabled,
  };
}

function timeToMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function NotFound() {
  return <main className="page-main not-found"><span className="eyebrow"><span className="eyebrow-line" /> A little detour</span><h1>This page got <em>lost.</em></h1><Link className="button button-gold" to="/">Back to the good stuff <ArrowRight size={15} /></Link><Footer /></main>;
}

function Footer() {
  const { settings, ordering } = useBackend();
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div className="footer-brand"><Link to="/" className="brand"><span className="brand-mark">o<span>.</span></span><span className="brand-name">obed&apos;s <i>menu</i></span></Link><p>A little something special,<br />made fresh in Panabo City.</p></div>
        <div className="footer-col"><span>COME ON IN</span><p>{settings.location}</p><p>{formatOperatingHours(ordering)}</p>{settings.contact_number && <a href={`tel:${settings.contact_number.replace(/[^\d+]/g, "")}`}>{settings.contact_number}</a>}</div>
        <div className="footer-col"><span>GOOD TO KNOW</span><Link to="/menu">The menu</Link><Link to="/track">Track your order</Link><span className="cod-label">Cash on delivery · {formatPrice(settings.delivery_fee)} delivery</span></div>
      </div>
      <div className="footer-bottom"><span>© 2026 OBED&apos;S MENU. MADE WITH A LITTLE LOVE.</span><Link to="/admin/login">A little admin</Link><span>PANABO CITY, PH <span className="gold-dot">✳</span></span></div>
    </footer>
  );
}

export default App;
