import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { fetchAdminProducts, recordInPersonSale, type AdminProduct } from "./backend/api";
import { getSupabaseClient } from "./backend/supabase";
import {
  calculateQuickSaleSubtotal,
  setQuickSaleQuantity,
  type QuickSaleLine,
} from "./inventory";

export function QuickSalesPage({ onCatalogChange }: { onCatalogChange: () => Promise<void> }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [lines, setLines] = useState<QuickSaleLine[]>([]);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [customerName, setCustomerName] = useState("");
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
        const nextProducts = await fetchAdminProducts();
        if (active) {
          setProducts(nextProducts);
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
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_purchases" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_movements" }, () => { void refresh(); })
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
    product.inventory_tracked && product.stock_quantity > 0,
  );
  const productPrices = useMemo(
    () => new Map(products.map((product) => [product.id, product.price])),
    [products],
  );
  const subtotal = calculateQuickSaleSubtotal(lines, productPrices);

  function updateQuantity(productId: string, quantity: number) {
    const product = products.find((item) => item.id === productId);
    if (!product) {
      setError("The selected product is no longer available.");
      return;
    }
    try {
      setLines(setQuickSaleQuantity(lines, productId, quantity, product.stock_quantity));
      setQuantityDrafts((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the sale quantity.");
    }
  }

  function commitQuantity(productId: string) {
    const draft = quantityDrafts[productId];
    if (draft === undefined) return;
    const quantity = Number(draft);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError("Enter a whole-number quantity of at least one, or use the minus button to remove it.");
      return;
    }
    updateQuantity(productId, quantity);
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
        const updated = setQuickSaleQuantity([], line.productId, quantity, product.stock_quantity)[0];
        if (!updated) throw new Error("Enter a positive quantity for every product.");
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
      await recordInPersonSale({ items: finalLines, customerName: customerName.trim() });
      setLines([]);
      setQuantityDrafts({});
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
        <p className="admin-list-note">Tap products, enter any whole-piece quantity or choose a quick amount, review the total, then complete the sale.</p>
      </section>

      {loading ? (
        <section className="admin-panel"><p className="admin-list-note">Loading products…</p></section>
      ) : (
        <form className="admin-panel inventory-form quick-sale-form" onSubmit={(event) => void completeSale(event)}>
          <div className="quick-sale-products" aria-label="Available products for walk-in sale">
            {availableProducts.length === 0
              ? <p className="admin-list-note">Count a purchase in Inventory before recording a sale.</p>
              : availableProducts.map((product) => {
                const quantity = lines.find((line) => line.productId === product.id)?.quantity ?? 0;
                return (
                  <button
                    className={`quick-sale-product${quantity ? " selected" : ""}`}
                    type="button"
                    key={product.id}
                    onClick={() => updateQuantity(product.id, quantity + 1)}
                    disabled={saving || quantity >= product.stock_quantity}
                  >
                    <b>{product.name}</b>
                    <span>{formatMoney(product.price)} / {product.inventory_unit}</span>
                    <small>{product.stock_quantity} {product.inventory_unit} available</small>
                    {quantity > 0 && <i>{quantity} in order</i>}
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
                return (
                  <div className="quick-sale-line" key={line.productId}>
                    <div>
                      <b>{product.name}</b>
                      <small>{formatMoney(product.price)} × {line.quantity} {product.inventory_unit} = {formatMoney(product.price * line.quantity)}</small>
                      <div className="quick-sale-presets" aria-label={`Quick quantities for ${product.name}`}>
                        {[5, 10, 15, 20, 25, 30, 45].map((quantity) => (
                          <button
                            className={line.quantity === quantity ? "active" : ""}
                            type="button"
                            key={quantity}
                            disabled={saving || quantity > product.stock_quantity}
                            onClick={() => updateQuantity(product.id, quantity)}
                          >
                            {quantity}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="quick-sale-quantity">
                      <button type="button" aria-label={`Decrease ${product.name} quantity`} onClick={() => updateQuantity(product.id, line.quantity - 1)} disabled={saving}>
                        <Minus size={16} />
                      </button>
                      <input
                        aria-label={`${product.name} quantity`}
                        type="number"
                        min="1"
                        max={product.stock_quantity}
                        step="1"
                        value={quantityDrafts[product.id] ?? String(line.quantity)}
                        onChange={(event) => setQuantityDrafts((current) => ({ ...current, [product.id]: event.target.value }))}
                        onBlur={() => commitQuantity(product.id)}
                      />
                      <button type="button" aria-label={`Increase ${product.name} quantity`} onClick={() => updateQuantity(product.id, line.quantity + 1)} disabled={saving || line.quantity >= product.stock_quantity}>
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

function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
