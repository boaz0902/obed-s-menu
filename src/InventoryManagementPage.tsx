import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Minus, Plus } from "lucide-react";
import {
  cancelInPersonSale,
  countInventoryPurchase,
  fetchAdminInventorySummary,
  fetchAdminProducts,
  fetchInventoryHistory,
  recordInPersonSale,
  recordInventoryAdjustment,
  recordInventoryPurchase,
  type AdminInventorySale,
  type AdminInventorySummary,
  type AdminProduct,
} from "./backend/api";
import type { InventoryMovementRow, InventoryPurchaseRow } from "./backend/database.types";
import { getSupabaseClient } from "./backend/supabase";
import { getManilaDateTime } from "./ordering";
import {
  calculateQuickSaleSubtotal,
  getInventoryDateRange,
  setQuickSaleQuantity,
  type InventoryDatePreset,
  type QuickSaleLine,
} from "./inventory";

export function InventoryManagementPage({ onCatalogChange }: { onCatalogChange: () => Promise<void> }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [purchases, setPurchases] = useState<InventoryPurchaseRow[]>([]);
  const [sales, setSales] = useState<AdminInventorySale[]>([]);
  const [movements, setMovements] = useState<InventoryMovementRow[]>([]);
  const [summary, setSummary] = useState<AdminInventorySummary | null>(null);
  const [purchaseProductId, setPurchaseProductId] = useState("");
  const [purchasePackCount, setPurchasePackCount] = useState("");
  const [purchaseTotalCost, setPurchaseTotalCost] = useState("");
  const [purchaseActualQuantity, setPurchaseActualQuantity] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => getManilaDateTime().date);
  const [supplier, setSupplier] = useState("");
  const [purchaseNotes, setPurchaseNotes] = useState("");
  const [countingPurchaseId, setCountingPurchaseId] = useState("");
  const [countedQuantity, setCountedQuantity] = useState("");
  const [quickSaleLines, setQuickSaleLines] = useState<QuickSaleLine[]>([]);
  const [quickSaleQuantityDrafts, setQuickSaleQuantityDrafts] = useState<Record<string, string>>({});
  const [customerName, setCustomerName] = useState("");
  const [adjustmentProductId, setAdjustmentProductId] = useState("");
  const [adjustmentQuantity, setAdjustmentQuantity] = useState("1");
  const [adjustmentReason, setAdjustmentReason] = useState<"damaged" | "spoiled" | "missing" | "other">("damaged");
  const [adjustmentNotes, setAdjustmentNotes] = useState("");
  const [datePreset, setDatePreset] = useState<InventoryDatePreset>("today");
  const [customStartDate, setCustomStartDate] = useState(() => getManilaDateTime().date);
  const [customEndDate, setCustomEndDate] = useState(() => getManilaDateTime().date);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const today = getManilaDateTime().date;
  const dateRange = useMemo(() => {
    if (datePreset === "custom" && (!customStartDate || !customEndDate || customStartDate > customEndDate)) {
      return null;
    }
    return getInventoryDateRange(datePreset, today, {
      startDate: customStartDate,
      endDate: customEndDate,
    });
  }, [datePreset, today, customStartDate, customEndDate]);

  const refreshInventory = useCallback(async () => {
    if (!dateRange) return;
    const [nextProducts, nextSummary, history] = await Promise.all([
      fetchAdminProducts(),
      fetchAdminInventorySummary(dateRange.startDate, dateRange.endDate),
      fetchInventoryHistory(dateRange),
    ]);
    setProducts(nextProducts);
    setSummary(nextSummary);
    setPurchases(history.purchases);
    setSales(history.sales);
    setMovements(history.movements);
    setPurchaseProductId((current) => current || nextProducts[0]?.id || "");
    setAdjustmentProductId((current) =>
      current || nextProducts.find((product) => product.inventory_tracked && product.stock_quantity > 0)?.id || "",
    );
  }, [dateRange]);

  useEffect(() => {
    if (!dateRange) {
      setLoading(false);
      return;
    }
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
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_movements" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_adjustments" }, () => { void refresh(); })
      .subscribe((status, channelError) => {
        if (active && status === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Live inventory updates could not connect.");
        }
      });
    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [refreshInventory, dateRange]);

  async function savePurchase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const product = products.find((item) => item.id === purchaseProductId);
    const totalCost = Number(purchaseTotalCost);
    const actualQuantity = purchaseActualQuantity === "" ? null : Number(purchaseActualQuantity);
    const packCount = purchasePackCount === "" ? null : Number(purchasePackCount);
    if (!product) {
      setError("Choose a product for this purchase.");
      return;
    }
    if (!Number.isFinite(totalCost) || totalCost < 0 || totalCost > 999999999999.99 || Math.round(totalCost * 100) !== totalCost * 100) {
      setError("Enter the total purchase cost in pesos and centavos.");
      return;
    }
    if (actualQuantity !== null && (!Number.isSafeInteger(actualQuantity) || actualQuantity < 1 || actualQuantity > 1000000)) {
      setError("Enter the actual counted quantity, or leave it blank until counted.");
      return;
    }
    if (packCount !== null && (!Number.isSafeInteger(packCount) || packCount < 1 || packCount > 100000)) {
      setError("Enter a whole-number pack count, or leave it blank.");
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInventoryPurchase({
        productId: product.id,
        packCount,
        purchaseUnit: product.purchase_unit,
        totalCost,
        actualQuantity,
        purchaseDate,
        supplier: supplier.trim(),
        notes: purchaseNotes.trim(),
      });
      setPurchasePackCount("");
      setPurchaseTotalCost("");
      setPurchaseActualQuantity("");
      setPurchaseDate(today);
      setSupplier("");
      setPurchaseNotes("");
      setNotice(actualQuantity === null
        ? "Purchase recorded. Stock will remain unavailable until its actual quantity is counted."
        : "Purchase recorded and counted stock added.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the stock purchase.");
    } finally {
      setSaving(false);
    }
  }

  async function savePurchaseCount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(countedQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) {
      setError("Enter the actual whole-number count for this purchase.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await countInventoryPurchase({ purchaseId: countingPurchaseId, actualQuantity: quantity });
      setCountingPurchaseId("");
      setCountedQuantity("");
      setNotice("Purchase counted and stock updated.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not count this purchase.");
    } finally {
      setSaving(false);
    }
  }

  function updateQuickSaleQuantity(productId: string, quantity: number) {
    const product = products.find((item) => item.id === productId);
    if (!product) {
      setError("The selected product is no longer available.");
      return;
    }
    try {
      setQuickSaleLines(setQuickSaleQuantity(quickSaleLines, productId, quantity, product.stock_quantity));
      setQuickSaleQuantityDrafts((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update the quick sale.");
    }
  }

  function commitQuickSaleQuantity(productId: string) {
    const draft = quickSaleQuantityDrafts[productId];
    if (draft === undefined) return;
    const quantity = Number(draft);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setError("Enter a whole-number quantity of at least one, or remove the product with the minus button.");
      return;
    }
    updateQuickSaleQuantity(productId, quantity);
  }

  async function saveQuickSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quickSaleLines.length) {
      setError("Tap products to add them to the sale.");
      return;
    }
    let lines: QuickSaleLine[];
    try {
      lines = quickSaleLines.map((line) => {
        const product = products.find((item) => item.id === line.productId);
        if (!product) throw new Error("A product in this sale is no longer available.");
        const draft = quickSaleQuantityDrafts[line.productId];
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
      await recordInPersonSale({ items: lines, customerName: customerName.trim() });
      setQuickSaleLines([]);
      setQuickSaleQuantityDrafts({});
      setCustomerName("");
      setNotice("Walk-in sale completed and stock deducted.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete the walk-in sale.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(adjustmentQuantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000000) {
      setError("Enter a whole-number adjustment quantity.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInventoryAdjustment({
        productId: adjustmentProductId,
        quantity,
        reason: adjustmentReason,
        notes: adjustmentNotes.trim(),
      });
      setAdjustmentQuantity("1");
      setAdjustmentNotes("");
      setNotice("Stock adjustment recorded.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not adjust stock.");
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
  const availableForSale = trackedProducts.filter((product) => product.stock_quantity > 0);
  const productPrices = new Map(products.map((product) => [product.id, product.price]));
  const quickSaleSubtotal = calculateQuickSaleSubtotal(quickSaleLines, productPrices);
  const selectedPurchase = purchases.find((purchase) => purchase.id === countingPurchaseId);
  const validDateRange = dateRange !== null;

  return (
    <div className="inventory-page">
      {error && <p className="form-notice error-notice" role="alert">{error}</p>}
      {notice && <p className="form-notice inventory-success" role="status">{notice}</p>}
      <section className="admin-panel inventory-filter-panel">
        <div className="inventory-filter-heading">
          <div><span className="eyebrow">REPORT PERIOD</span><h3>Sales and stock history</h3></div>
          <label>Date range<select value={datePreset} onChange={(event) => setDatePreset(event.target.value as InventoryDatePreset)}>
            <option value="today">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="custom">Custom range</option>
          </select></label>
        </div>
        {datePreset === "custom" && (
          <div className="inventory-date-inputs">
            <label>From<input type="date" value={customStartDate} onChange={(event) => setCustomStartDate(event.target.value)} /></label>
            <label>To<input type="date" value={customEndDate} onChange={(event) => setCustomEndDate(event.target.value)} /></label>
          </div>
        )}
        {!validDateRange && <p className="inventory-inline-error" role="alert">Choose a valid date range with the start on or before the end.</p>}
      </section>
      {loading ? <section className="admin-panel"><p className="admin-list-note">Loading inventory…</p></section> : (
        <>
          <section className="admin-stats inventory-stats">
            <div className="stat-card"><span>Sales in period</span><strong>{formatInventoryMoney(summary?.completed_sales ?? 0)}</strong><small>Completed sales only</small></div>
            <div className="stat-card"><span>Purchase expenses</span><strong>{formatInventoryMoney(summary?.purchase_spend ?? 0)}</strong><small>Purchases recorded in period</small></div>
            <div className="stat-card"><span>Gross profit · costed items</span><strong>{formatInventoryMoney(summary?.gross_profit ?? 0)}</strong><small>Cost of goods sold: {formatInventoryMoney(summary?.tracked_cost_of_goods ?? 0)}</small></div>
            <div className="stat-card"><span>Products sold</span><strong>{summary?.products_sold ?? 0}</strong><small>Completed item quantities</small></div>
            <div className="stat-card"><span>Current inventory value</span><strong>{formatInventoryMoney(summary?.inventory_value ?? 0)}</strong><small>{summary?.units_in_stock ?? 0} units across tracked products</small></div>
            <div className="stat-card"><span>Tracked products</span><strong>{summary?.tracked_products ?? 0}</strong><small>{summary?.pending_online_orders ?? 0} online orders awaiting completion</small></div>
          </section>
          <p className="admin-list-note inventory-explainer">Gross profit is sales less FIFO cost of counted inventory sold. It is not net profit and excludes delivery, overhead, and untracked add-on costs. Uncounted purchases are recorded as expenses but do not add sellable stock.</p>
          {(summary?.uncounted_purchases ?? 0) > 0 && (
            <p className="inventory-pending-count" role="status">{summary?.uncounted_purchases} purchase{summary?.uncounted_purchases === 1 ? "" : "s"} still need an actual stock count.</p>
          )}
          {(summary?.low_stock_products ?? []).length > 0 && (
            <section className="admin-panel inventory-warning-panel">
              <div className="panel-title"><div><span className="eyebrow">RESTOCK ALERT</span><h3>Low-stock products</h3></div></div>
              <div className="inventory-low-stock-list">
                {summary?.low_stock_products.map((product) => (
                  <div key={product.id}><b>{product.name}</b><span>{product.stock_quantity} {product.inventory_unit} left · alert at {product.low_stock_threshold}</span></div>
                ))}
              </div>
            </section>
          )}

          <div className="inventory-actions-grid">
            <form className="admin-panel inventory-form" onSubmit={(event) => void savePurchase(event)}>
              <div className="panel-title"><div><span className="eyebrow">RESTOCK</span><h3>Record a purchase</h3><small>Count now or record it as uncounted.</small></div></div>
              <label>Product<select required value={purchaseProductId} onChange={(event) => setPurchaseProductId(event.target.value)}><option value="">Choose product</option>{products.map((product) => <option value={product.id} key={product.id}>{product.name}</option>)}</select></label>
              <div className="inventory-input-row">
                <label>Number of {products.find((product) => product.id === purchaseProductId)?.purchase_unit ?? "packs"} <span className="optional">(optional)</span><input type="number" min="1" max="100000" step="1" value={purchasePackCount} onChange={(event) => setPurchasePackCount(event.target.value)} /></label>
                <label>Total purchase cost (₱)<input required type="number" min="0" max="999999999999.99" step="0.01" value={purchaseTotalCost} onChange={(event) => setPurchaseTotalCost(event.target.value)} /></label>
              </div>
              <div className="inventory-input-row">
                <label>Actual total {products.find((product) => product.id === purchaseProductId)?.inventory_unit ?? "units"} <span className="optional">(leave blank if uncounted)</span><input type="number" min="1" max="1000000" step="1" value={purchaseActualQuantity} onChange={(event) => setPurchaseActualQuantity(event.target.value)} /></label>
                <label>Purchase date<input required type="date" value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} /></label>
              </div>
              <label>Supplier <span className="optional">(optional)</span><input maxLength={120} value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
              <label>Notes <span className="optional">(optional)</span><textarea rows={2} maxLength={500} value={purchaseNotes} onChange={(event) => setPurchaseNotes(event.target.value)} /></label>
              <button className="admin-action-button accept inventory-touch-button" type="submit" disabled={saving || !purchaseProductId}>{saving ? "Saving…" : purchaseActualQuantity === "" ? "Record purchase as uncounted" : "Record purchase and add stock"}</button>
            </form>

            <form className="admin-panel inventory-form quick-sale-form" onSubmit={(event) => void saveQuickSale(event)}>
              <div className="panel-title"><div><span className="eyebrow">WALK-IN POS</span><h3>Quick sale</h3><small>Tap products, set quantities, then complete the sale.</small></div></div>
              <div className="quick-sale-products" aria-label="Available products for walk-in sale">
                {availableForSale.length === 0
                  ? <p className="admin-list-note">Count a purchase before recording a sale.</p>
                  : availableForSale.map((product) => {
                    const quantity = quickSaleLines.find((line) => line.productId === product.id)?.quantity ?? 0;
                    return (
                      <button className={`quick-sale-product${quantity ? " selected" : ""}`} type="button" key={product.id} onClick={() => updateQuickSaleQuantity(product.id, quantity + 1)} disabled={saving || quantity >= product.stock_quantity}>
                        <b>{product.name}</b><span>{formatInventoryMoney(product.price)} / {product.inventory_unit}</span><small>{product.stock_quantity} {product.inventory_unit} available</small>
                        {quantity > 0 && <i>{quantity} in order</i>}
                      </button>
                    );
                  })}
              </div>
              {quickSaleLines.length > 0 && (
                <div className="quick-sale-summary">
                  <h4>Review order</h4>
                  {quickSaleLines.map((line) => {
                    const product = products.find((item) => item.id === line.productId);
                    if (!product) return null;
                    return (
                      <div className="quick-sale-line" key={line.productId}>
                        <div><b>{product.name}</b><small>{formatInventoryMoney(product.price)} × {line.quantity} {product.inventory_unit} = {formatInventoryMoney(product.price * line.quantity)}</small></div>
                        <div className="quick-sale-quantity">
                          <button type="button" aria-label={`Decrease ${product.name} quantity`} onClick={() => updateQuickSaleQuantity(product.id, line.quantity - 1)} disabled={saving}><Minus size={16} /></button>
                          <input aria-label={`${product.name} quantity`} type="number" min="1" max={product.stock_quantity} step="1" value={quickSaleQuantityDrafts[product.id] ?? String(line.quantity)} onChange={(event) => setQuickSaleQuantityDrafts((current) => ({ ...current, [product.id]: event.target.value }))} onBlur={() => commitQuickSaleQuantity(product.id)} />
                          <button type="button" aria-label={`Increase ${product.name} quantity`} onClick={() => updateQuickSaleQuantity(product.id, line.quantity + 1)} disabled={saving || line.quantity >= product.stock_quantity}><Plus size={16} /></button>
                        </div>
                      </div>
                    );
                  })}
                  <label>Customer name <span className="optional">(optional)</span><input maxLength={120} value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
                  <div className="quick-sale-total"><span>Subtotal / total</span><strong>{formatInventoryMoney(quickSaleSubtotal)}</strong></div>
                  <button className="admin-action-button accept inventory-touch-button quick-sale-complete" type="submit" disabled={saving}>{saving ? "Saving sale…" : "Complete sale"}</button>
                </div>
              )}
            </form>
          </div>

          <form className="admin-panel inventory-adjustment-form inventory-form" onSubmit={(event) => void saveAdjustment(event)}>
            <div className="panel-title"><div><span className="eyebrow">STOCK CONTROL</span><h3>Record damaged, spoiled, or missing stock</h3></div></div>
            <div className="inventory-adjustment-fields">
              <label>Product<select required value={adjustmentProductId} onChange={(event) => setAdjustmentProductId(event.target.value)}><option value="">Choose in-stock product</option>{trackedProducts.filter((product) => product.stock_quantity > 0).map((product) => <option value={product.id} key={product.id}>{product.name} · {product.stock_quantity} {product.inventory_unit}</option>)}</select></label>
              <label>Quantity<input required type="number" min="1" max={products.find((product) => product.id === adjustmentProductId)?.stock_quantity ?? 1} step="1" value={adjustmentQuantity} onChange={(event) => setAdjustmentQuantity(event.target.value)} /></label>
              <label>Reason<select value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value as typeof adjustmentReason)}><option value="damaged">Damaged</option><option value="spoiled">Spoiled</option><option value="missing">Missing</option><option value="other">Other</option></select></label>
              <label>Notes <span className="optional">(optional)</span><input maxLength={500} value={adjustmentNotes} onChange={(event) => setAdjustmentNotes(event.target.value)} /></label>
              <button className="admin-action-button reject inventory-touch-button" type="submit" disabled={saving || !adjustmentProductId}>{saving ? "Saving…" : "Adjust stock"}</button>
            </div>
          </form>

          <section className="admin-panel admin-list-panel inventory-stock-panel">
            <div className="panel-title"><div><span className="eyebrow">CURRENT STOCK</span><h3>Products on hand</h3></div><Link className="text-link" to="/admin/products">Configure products <ArrowRight size={14} /></Link></div>
            {products.length === 0 ? <p className="admin-list-note">Add products before recording purchases.</p> : (
              <div className="inventory-table-wrap">
                <table className="inventory-table">
                  <thead><tr><th>Product</th><th>Stock</th><th>Est. cost / unit</th><th>Stock value</th><th>Potential revenue</th><th>Potential gross profit</th><th>Low-stock alert</th></tr></thead>
                  <tbody>{products.map((product) => (
                    <tr key={product.id}>
                      <td>{product.name}</td>
                      <td>{product.inventory_tracked ? `${product.stock_quantity} ${product.inventory_unit}` : "Not tracked"}</td>
                      <td>{product.stock_quantity > 0 && product.average_unit_cost !== null ? formatInventoryMoney(product.average_unit_cost) : "—"}</td>
                      <td>{formatInventoryMoney(product.inventory_value)}</td>
                      <td>{formatInventoryMoney(product.price * product.stock_quantity)}</td>
                      <td>{formatInventoryMoney(product.price * product.stock_quantity - product.inventory_value)}</td>
                      <td>{product.low_stock_threshold > 0 ? `${product.low_stock_threshold} ${product.inventory_unit}` : "Off"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <div className="inventory-history-grid">
            <section className="admin-panel admin-list-panel">
              <div className="panel-title"><div><span className="eyebrow">PURCHASE LOG</span><h3>Stock purchases</h3></div><span className="preview-label">{purchases.length} RECORDS</span></div>
              {selectedPurchase && (
                <form className="inventory-count-form" onSubmit={(event) => void savePurchaseCount(event)}>
                  <p><b>Count {productNames.get(selectedPurchase.product_id) ?? "purchase"}</b> · This adds the actual count to sellable stock.</p>
                  <label>Actual total {products.find((product) => product.id === selectedPurchase.product_id)?.inventory_unit ?? "units"}<input required autoFocus type="number" min="1" max="1000000" step="1" value={countedQuantity} onChange={(event) => setCountedQuantity(event.target.value)} /></label>
                  <button type="submit" className="admin-action-button accept" disabled={saving}>{saving ? "Saving…" : "Save count"}</button>
                  <button type="button" className="admin-action-button" onClick={() => { setCountingPurchaseId(""); setCountedQuantity(""); }}>Cancel</button>
                </form>
              )}
              {purchases.length === 0 ? <p className="admin-list-note">Purchases you record will appear here.</p> : (
                <div className="inventory-table-wrap"><table className="inventory-table">
                  <thead><tr><th>Date</th><th>Product</th><th>Packages</th><th>Actual count</th><th>Unit cost</th><th>Total cost</th><th /></tr></thead>
                  <tbody>{purchases.map((purchase) => (
                    <tr key={purchase.id}>
                      <td>{formatInventoryDate(purchase.purchase_date)}<small>Recorded {formatInventoryTimestamp(purchase.created_at)}</small></td>
                      <td>{productNames.get(purchase.product_id) ?? "Archived product"}{purchase.supplier && <small>{purchase.supplier}</small>}{purchase.notes && <small>{purchase.notes}</small>}</td>
                      <td>{purchase.pack_count === null ? "—" : `${purchase.pack_count} ${purchase.purchase_unit}`}</td>
                      <td>{purchase.quantity === null ? "Uncounted" : `${purchase.quantity} ${products.find((product) => product.id === purchase.product_id)?.inventory_unit ?? "units"}`}</td>
                      <td>{purchase.unit_cost === null ? "—" : formatInventoryMoney(purchase.unit_cost)}</td>
                      <td>{formatInventoryMoney(purchase.total_cost)}</td>
                      <td>{purchase.quantity === null && <button className="admin-action-button accept" type="button" disabled={saving} onClick={() => { setCountingPurchaseId(purchase.id); setCountedQuantity(""); }}>{countingPurchaseId === purchase.id ? "Counting…" : "Enter count"}</button>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
            <section className="admin-panel admin-list-panel">
              <div className="panel-title"><div><span className="eyebrow">SALES LOG</span><h3>Sales history</h3></div><Link className="text-link" to="/admin/orders">Online orders <ArrowRight size={14} /></Link></div>
              {sales.length === 0 ? <p className="admin-list-note">Completed online and in-person sales will appear here.</p> : (
                <div className="inventory-table-wrap"><table className="inventory-table">
                  <thead><tr><th>Date / customer</th><th>Items · quantity · cost · profit</th><th>Sales total</th><th>Gross profit</th><th>Status</th><th /></tr></thead>
                  <tbody>{sales.map((sale) => (
                    <tr key={sale.id}>
                      <td>{formatInventoryTimestamp(sale.completed_at ?? sale.created_at)}<small>{sale.source === "online" ? "Online order" : sale.customer_name || "Walk-in"}</small></td>
                      <td>{sale.items.map((item) => (
                        <small className="inventory-sale-detail" key={item.id}>
                          {item.quantity} {item.inventory_unit} × {item.product_name} · {formatInventoryMoney(item.unit_price)} each · cost {item.cost_total === null ? "unknown" : formatInventoryMoney(item.cost_total)} · profit {item.cost_total === null ? "unknown" : formatInventoryMoney(item.line_total - item.cost_total)}
                        </small>
                      ))}</td>
                      <td>{formatInventoryMoney(sale.items.reduce((total, item) => total + item.line_total, 0))}</td>
                      <td>{sale.status !== "completed" || sale.items.some((item) => item.cost_total === null) ? "—" : formatInventoryMoney(sale.items.reduce((total, item) => total + item.line_total - (item.cost_total ?? 0), 0))}</td>
                      <td>{sale.status === "pending" ? "Order pending" : sale.status === "completed" ? "Completed" : "Cancelled"}</td>
                      <td>{sale.source === "in_person" && sale.status === "completed" && <button className="admin-action-button reject" type="button" disabled={saving} onClick={() => void cancelSale(sale)}>Cancel sale</button>}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </section>
          </div>
          <section className="admin-panel admin-list-panel inventory-movements-panel">
            <div className="panel-title"><div><span className="eyebrow">STOCK MOVEMENT</span><h3>Movement history</h3></div><span className="preview-label">{movements.length} RECORDS</span></div>
            {movements.length === 0 ? <p className="admin-list-note">Purchases, sales, returns, and adjustments will appear here.</p> : (
              <div className="inventory-table-wrap"><table className="inventory-table">
                <thead><tr><th>Date / product</th><th>Movement</th><th>Quantity</th><th>Cost value</th><th>Details</th></tr></thead>
                <tbody>{movements.map((movement) => (
                  <tr key={movement.id}>
                    <td>{formatInventoryTimestamp(movement.created_at)}<small>{productNames.get(movement.product_id) ?? "Archived product"}</small></td>
                    <td>{movement.movement_type === "sale_cancelled" ? "Sale returned" : movement.movement_type === "sale" ? "Sale" : movement.movement_type === "purchase" ? "Purchase counted" : "Adjustment"}</td>
                    <td>{movement.quantity_delta > 0 ? "+" : ""}{movement.quantity_delta} {movement.inventory_unit}</td>
                    <td>{formatInventoryMoney(movement.cost_amount)}</td>
                    <td>{movement.note}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function formatInventoryDate(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeZone: "Asia/Manila",
  }).format(new Date(`${value}T12:00:00+08:00`));
}

function formatInventoryTimestamp(value: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(new Date(value));
}

function formatInventoryMoney(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}
