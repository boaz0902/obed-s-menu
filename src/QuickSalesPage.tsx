import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Minus, Plus } from "lucide-react";
import {
  fetchAdminProducts,
  fetchIsOwner,
  recordInPersonSale,
  type AdminProduct,
} from "./backend/api";
import { getSupabaseClient } from "./backend/supabase";
import {
  calculateQuickSaleSubtotal,
  setQuickSaleQuantity,
  type InventorySaleMode,
  type QuickSaleLine,
} from "./inventory";

export function QuickSalesPage({ onCatalogChange }: { onCatalogChange: () => Promise<void> }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [lines, setLines] = useState<QuickSaleLine[]>([]);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [saleModes, setSaleModes] = useState<Record<string, InventorySaleMode>>({});
  const [customerName, setCustomerName] = useState("");
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refreshProducts = useCallback(async () => {
    setProducts(await fetchAdminProducts());
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const [nextProducts, owner] = await Promise.all([fetchAdminProducts(), fetchIsOwner()]);
        if (active) {
          setProducts(nextProducts);
          setIsOwner(owner);
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load products for Quick Sales.");
      } finally {
        if (active) setLoading(false);
      }
    };

    void refresh();
    const client = getSupabaseClient();
    const channel = client
      .channel("admin-quick-sales-products")
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_items" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_item_purchases" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_item_movements" }, () => { void refresh(); })
      .subscribe((status, channelError) => {
        if (active && status === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Live product stock updates could not connect.");
        }
      });

    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, []);

  const availableProducts = products.filter((product) =>
    product.is_active && (
      product.inventory_mode === "none"
      || (product.tracking_type === "weight" || product.tracking_type === "volume"
        ? product.stock_quantity > 0
          || (product.inventory_quantity > 0 && product.price_per_base_unit !== null)
        : product.stock_quantity > 0)
    ),
  );
  const priceByProduct = useMemo(() => new Map(products.map((product) => {
    const mode = saleModes[product.id] ?? product.sale_mode;
    const override = priceDrafts[product.id];
    const defaultPrice = mode === "measured"
      ? product.price_per_base_unit
      : product.price;
    const price = override !== undefined && override.trim() !== "" && Number.isFinite(Number(override))
      ? Number(override)
      : defaultPrice;
    return [product.id, price ?? 0];
  })), [products, priceDrafts, saleModes]);
  const subtotal = calculateQuickSaleSubtotal(lines, priceByProduct);

  function getSaleMode(product: AdminProduct): InventorySaleMode {
    const preferred = saleModes[product.id] ?? product.sale_mode;
    const measuredAvailable = product.inventory_quantity > 0 && product.price_per_base_unit !== null;
    const standardAvailable = product.stock_quantity > 0;
    if (preferred === "measured" && !measuredAvailable && standardAvailable) return "standard";
    if (preferred === "standard" && !standardAvailable && measuredAvailable) return "measured";
    return preferred;
  }

  function getAvailableQuantity(product: AdminProduct, mode = getSaleMode(product)): number {
    if (product.inventory_mode === "none") return 1000000;
    return mode === "measured" ? product.inventory_quantity : product.stock_quantity;
  }

  function updateQuantity(product: AdminProduct, quantity: number) {
    const mode = getSaleMode(product);
    const allowFractional = mode === "measured";
    try {
      setLines((current) => setQuickSaleQuantity(
        current,
        product.id,
        quantity,
        getAvailableQuantity(product, mode),
        allowFractional,
      ));
      setQuantityDrafts((current) => {
        const next = { ...current };
        delete next[product.id];
        return next;
      });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the sale quantity.");
    }
  }

  function addProduct(product: AdminProduct) {
    const mode = getSaleMode(product);
    const currentQuantity = lines.find((line) => line.productId === product.id)?.quantity ?? 0;
    const initialMeasuredQuantity = Math.min(product.standard_quantity, getAvailableQuantity(product, mode));
    updateQuantity(product, currentQuantity === 0
      ? mode === "measured" ? initialMeasuredQuantity : 1
      : currentQuantity + (mode === "measured" ? 1 : 1));
  }

  function changeSaleMode(product: AdminProduct, mode: InventorySaleMode) {
    setSaleModes((current) => ({ ...current, [product.id]: mode }));
    setQuantityDrafts((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
    const startingQuantity = mode === "measured"
      ? Math.min(product.standard_quantity, product.inventory_quantity)
      : 1;
    try {
      setLines((current) => setQuickSaleQuantity(
        current,
        product.id,
        startingQuantity,
        mode === "measured" ? product.inventory_quantity : product.stock_quantity,
        mode === "measured",
      ));
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change the sale mode.");
    }
  }

  function commitQuantity(product: AdminProduct) {
    const draft = quantityDrafts[product.id];
    if (draft === undefined) return;
    const quantity = Number(draft);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setError("Enter a positive quantity, or use the minus button to remove the item.");
      return;
    }
    updateQuantity(product, quantity);
  }

  async function completeSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lines.length) {
      setError("Tap products to add them to the sale.");
      return;
    }

    let finalLines: QuickSaleLine[];
    try {
      finalLines = lines.map((line) => {
        const product = products.find((item) => item.id === line.productId);
        if (!product) throw new Error("A product in this sale is no longer available.");
        const draft = quantityDrafts[line.productId];
        const quantity = draft === undefined ? line.quantity : Number(draft);
        const updated = setQuickSaleQuantity(
          [],
          line.productId,
          quantity,
          getAvailableQuantity(product),
          getSaleMode(product) === "measured",
        )[0];
        if (!updated) throw new Error("Enter a positive quantity for every product.");
        const priceDraft = priceDrafts[product.id];
        if (priceDraft !== undefined && priceDraft.trim() !== "") {
          const unitPrice = Number(priceDraft);
          if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error("Enter a valid override price.");
        }
        return updated;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Check the sale quantities and try again.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInPersonSale({
        items: finalLines.map((line) => {
          const product = products.find((item) => item.id === line.productId);
          if (!product) throw new Error("A product in this sale is no longer available.");
          const priceDraft = priceDrafts[product.id];
          return {
            productId: line.productId,
            quantity: line.quantity,
            saleMode: getSaleMode(product),
            ...(priceDraft !== undefined && priceDraft.trim() !== ""
              ? { unitPrice: Number(priceDraft) }
              : {}),
          };
        }),
        customerName: customerName.trim(),
      });
      setLines([]);
      setQuantityDrafts({});
      setPriceDrafts({});
      setSaleModes({});
      setCustomerName("");
      setNotice("Walk-in sale completed and stock deducted.");
      await Promise.all([refreshProducts(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete the walk-in sale.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="inventory-page quick-sales-page">
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {notice && <p className="form-notice inventory-success" role="status">{notice}</p>}
      <section className="admin-panel inventory-filter-panel">
        <div className="panel-title">
          <div>
            <span className="eyebrow">WALK-IN POS</span>
            <h3>Record an in-person sale</h3>
          </div>
        </div>
        <p className="admin-list-note">Tap a product, set a piece, serving, measured amount, or recipe quantity, review the total, then complete the sale.</p>
      </section>

      {loading ? (
        <section className="admin-panel"><p className="admin-list-note">Loading products…</p></section>
      ) : (
        <form className="admin-panel inventory-form quick-sale-form" onSubmit={(event) => void completeSale(event)}>
          <div className="quick-sale-products" aria-label="Available products for walk-in sale">
            {availableProducts.length === 0
              ? <p className="admin-list-note">No products currently have available stock. Count a purchase in Inventory first.</p>
              : availableProducts.map((product) => {
                const quantity = lines.find((line) => line.productId === product.id)?.quantity ?? 0;
                const mode = getSaleMode(product);
                const unitPrice = priceByProduct.get(product.id) ?? 0;
                const unit = mode === "measured" ? product.base_unit : product.inventory_unit;
                const available = product.inventory_mode === "none"
                  ? "Inventory not tracked"
                  : `${formatQuantity(getAvailableQuantity(product, mode))} ${unit} available`;
                return (
                  <button
                    className={`quick-sale-product${quantity ? " selected" : ""}`}
                    type="button"
                    key={product.id}
                    onClick={() => addProduct(product)}
                    disabled={saving}
                  >
                    <b>{product.name}</b>
                    <span>{formatMoney(unitPrice)} / {unit}</span>
                    <small>{available}</small>
                    {quantity > 0 && <i>{formatQuantity(quantity)} in order</i>}
                  </button>
                );
              })}
          </div>

          {lines.length > 0 && (
            <div className="quick-sale-summary">
              <h4>Review order</h4>
              {lines.map((line) => {
                const product = products.find((item) => item.id === line.productId);
                if (!product) return null;
                const mode = getSaleMode(product);
                const unit = mode === "measured" ? product.base_unit ?? "g" : product.inventory_unit;
                const unitPrice = priceByProduct.get(product.id) ?? 0;
                const available = getAvailableQuantity(product, mode);
                return (
                  <div className="quick-sale-line" key={line.productId}>
                    <div className="quick-sale-line-details">
                      <b>{product.name}</b>
                      <small>{formatMoney(unitPrice)} × {formatQuantity(line.quantity)} {unit} = {formatMoney(unitPrice * line.quantity)}</small>
                      {(product.tracking_type === "weight" || product.tracking_type === "volume") && (
                        <div className="quick-sale-mode-toggle" role="group" aria-label={`Sale mode for ${product.name}`}>
                          <button type="button" className={mode === "standard" ? "active" : ""} disabled={saving || product.stock_quantity <= 0} onClick={() => changeSaleMode(product, "standard")}>Serving</button>
                          <button type="button" className={mode === "measured" ? "active" : ""} disabled={saving || product.price_per_base_unit === null || product.inventory_quantity <= 0} onClick={() => changeSaleMode(product, "measured")}>Measured</button>
                        </div>
                      )}
                      {mode === "standard" && (
                        <div className="quick-sale-presets" aria-label={`Quick quantities for ${product.name}`}>
                          {[5, 10, 15, 20, 25, 30, 45].map((quantity) => (
                            <button
                              className={line.quantity === quantity ? "active" : ""}
                              type="button"
                              key={quantity}
                              disabled={saving || quantity > available}
                              onClick={() => updateQuantity(product, quantity)}
                            >
                              {quantity}
                            </button>
                          ))}
                        </div>
                      )}
                      {isOwner && (
                        <label className="quick-sale-price-override">
                          Override price per {unit} (₱)
                          <input
                            type="number"
                            min="0"
                            step={mode === "measured" ? "0.0001" : "0.01"}
                            placeholder={String(unitPrice)}
                            value={priceDrafts[product.id] ?? ""}
                            onChange={(event) => setPriceDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                          />
                        </label>
                      )}
                    </div>
                    <div className="quick-sale-quantity">
                      <button type="button" aria-label={`Decrease ${product.name} quantity`} onClick={() => updateQuantity(product, Math.max(0, line.quantity - 1))} disabled={saving}>
                        <Minus size={16} />
                      </button>
                      <input
                        aria-label={`${product.name} quantity`}
                        type="number"
                        min={mode === "measured" ? "0.001" : "1"}
                        max={available}
                        step={mode === "measured" ? "0.001" : "1"}
                        value={quantityDrafts[product.id] ?? String(line.quantity)}
                        onChange={(event) => setQuantityDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                        onBlur={() => commitQuantity(product)}
                      />
                      <button type="button" aria-label={`Increase ${product.name} quantity`} onClick={() => updateQuantity(product, line.quantity + 1)} disabled={saving || line.quantity >= available}>
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
              <label className="quick-sale-customer">Customer name <span className="optional">(optional)</span>
                <input maxLength={120} value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
              </label>
              <div className="quick-sale-total"><span>Subtotal / total</span><strong>{formatMoney(subtotal)}</strong></div>
              <button className="admin-action-button accept inventory-touch-button quick-sale-complete" type="submit" disabled={saving}>
                {saving ? "Saving sale…" : "Complete sale"}
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function formatQuantity(quantity: number): string {
  return new Intl.NumberFormat("en-PH", { maximumFractionDigits: 3 }).format(quantity);
}

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
