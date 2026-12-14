import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import {
  cancelInPersonSale,
  countInventoryPurchase,
  createInventoryItem,
  fetchAdminInventorySummary,
  fetchAdminProducts,
  fetchInventoryItems,
  fetchInventoryHistory,
  recordInventoryAdjustment,
  recordInventoryPurchase,
  type AdminInventoryItem,
  type AdminInventorySale,
  type AdminInventorySummary,
  type AdminProduct,
} from "./backend/api";
import type { UniversalInventoryMovementRow, UniversalInventoryPurchaseRow } from "./backend/database.types";
import { getSupabaseClient } from "./backend/supabase";
import { getManilaDateTime } from "./ordering";
import {
  getInventoryDateRange,
  toBaseInventoryQuantity,
  type InventoryDatePreset,
} from "./inventory";

export function InventoryManagementPage({ onCatalogChange }: { onCatalogChange: () => Promise<void> }) {
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [inventoryItems, setInventoryItems] = useState<AdminInventoryItem[]>([]);
  const [purchases, setPurchases] = useState<UniversalInventoryPurchaseRow[]>([]);
  const [sales, setSales] = useState<AdminInventorySale[]>([]);
  const [movements, setMovements] = useState<UniversalInventoryMovementRow[]>([]);
  const [summary, setSummary] = useState<AdminInventorySummary | null>(null);
  const [purchaseItemId, setPurchaseItemId] = useState("");
  const [purchaseUnit, setPurchaseUnit] = useState("pack");
  const [purchasePackCount, setPurchasePackCount] = useState("");
  const [purchaseTotalCost, setPurchaseTotalCost] = useState("");
  const [purchaseActualQuantity, setPurchaseActualQuantity] = useState("");
  const [purchaseQuantityUnit, setPurchaseQuantityUnit] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => getManilaDateTime().date);
  const [supplier, setSupplier] = useState("");
  const [purchaseNotes, setPurchaseNotes] = useState("");
  const [countingPurchaseId, setCountingPurchaseId] = useState("");
  const [countedQuantity, setCountedQuantity] = useState("");
  const [countedQuantityUnit, setCountedQuantityUnit] = useState("piece");
  const [adjustmentItemId, setAdjustmentItemId] = useState("");
  const [adjustmentQuantity, setAdjustmentQuantity] = useState("1");
  const [adjustmentQuantityUnit, setAdjustmentQuantityUnit] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState<"damaged" | "spoiled" | "missing" | "other">("damaged");
  const [adjustmentNotes, setAdjustmentNotes] = useState("");
  const [datePreset, setDatePreset] = useState<InventoryDatePreset>("today");
  const [customStartDate, setCustomStartDate] = useState(() => getManilaDateTime().date);
  const [customEndDate, setCustomEndDate] = useState(() => getManilaDateTime().date);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newItemName, setNewItemName] = useState("");
  const [newItemType, setNewItemType] = useState<AdminInventoryItem["tracking_type"]>("piece");
  const [newItemThreshold, setNewItemThreshold] = useState("0");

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
    const [nextProducts, nextInventoryItems, nextSummary, history] = await Promise.all([
      fetchAdminProducts(),
      fetchInventoryItems(),
      fetchAdminInventorySummary(dateRange.startDate, dateRange.endDate),
      fetchInventoryHistory(dateRange),
    ]);
    setProducts(nextProducts);
    setInventoryItems(nextInventoryItems);
    setSummary(nextSummary);
    setPurchases(history.purchases);
    setSales(history.sales);
    setMovements(history.movements);
    const firstItem = nextInventoryItems.find((item) => item.is_active);
    const firstInStockItem = nextInventoryItems.find((item) => item.is_active && item.quantity_on_hand > 0);
    setPurchaseItemId((current) => current || firstItem?.id || "");
    setPurchaseQuantityUnit((current) => current || (firstItem ? baseUnitForType(firstItem.tracking_type) : ""));
    setAdjustmentItemId((current) => current || firstInStockItem?.id || "");
    setAdjustmentQuantityUnit((current) => current || (firstInStockItem ? baseUnitForType(firstInStockItem.tracking_type) : ""));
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
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_items" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_item_purchases" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_sales" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_item_movements" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_item_adjustments" }, () => { void refresh(); })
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
    const inventoryItem = inventoryItems.find((item) => item.id === purchaseItemId);
    const totalCost = Number(purchaseTotalCost);
    const enteredQuantity = purchaseActualQuantity === "" ? null : Number(purchaseActualQuantity);
    const packCount = purchasePackCount === "" ? null : Number(purchasePackCount);
    if (!inventoryItem) {
      setError("Choose an inventory item for this purchase.");
      return;
    }
    if (!Number.isFinite(totalCost) || totalCost < 0 || totalCost > 999999999999.99 || Math.round(totalCost * 100) !== totalCost * 100) {
      setError("Enter the total purchase cost in pesos and centavos.");
      return;
    }
    let actualQuantity: number | null;
    try {
      actualQuantity = enteredQuantity === null
        ? null
        : toBaseInventoryQuantity(enteredQuantity, purchaseQuantityUnit, inventoryItem.tracking_type);
      if (actualQuantity !== null && (actualQuantity <= 0 || actualQuantity > 1000000000)) {
        throw new Error("Enter a valid actual quantity, or leave it blank until counted.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a valid actual quantity.");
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
        inventoryItemId: inventoryItem.id,
        packCount,
        purchaseUnit: purchaseUnit.trim() || "pack",
        totalCost,
        actualQuantity,
        purchaseDate,
        supplier: supplier.trim(),
        notes: purchaseNotes.trim(),
      });
      setPurchasePackCount("");
      setPurchaseUnit("pack");
      setPurchaseTotalCost("");
      setPurchaseActualQuantity("");
      setPurchaseQuantityUnit(baseUnitForType(inventoryItem.tracking_type));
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
    const enteredQuantity = Number(countedQuantity);
    const purchase = purchases.find((item) => item.id === countingPurchaseId);
    const inventoryItem = inventoryItems.find((item) => item.id === purchase?.inventory_item_id);
    if (!inventoryItem) {
      setError("Choose a purchase with an inventory item.");
      return;
    }
    let quantity: number;
    try {
      quantity = toBaseInventoryQuantity(enteredQuantity, countedQuantityUnit, inventoryItem.tracking_type);
      if (quantity <= 0 || quantity > 1000000000) {
        throw new Error("Enter a valid count for this inventory item.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a valid count in the item's unit.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await countInventoryPurchase({ purchaseId: countingPurchaseId, actualQuantity: quantity });
      setCountingPurchaseId("");
      setCountedQuantity("");
      setCountedQuantityUnit(baseUnitForType(inventoryItem.tracking_type));
      setNotice("Purchase counted and stock updated.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not count this purchase.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const enteredQuantity = Number(adjustmentQuantity);
    const inventoryItem = inventoryItems.find((item) => item.id === adjustmentItemId);
    if (!inventoryItem) {
      setError("Choose an inventory item to adjust.");
      return;
    }
    let quantity: number;
    try {
      quantity = toBaseInventoryQuantity(enteredQuantity, adjustmentQuantityUnit, inventoryItem.tracking_type);
      if (quantity <= 0 || quantity > 1000000000) {
        throw new Error("Enter a valid adjustment quantity.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a valid adjustment quantity in the item's unit.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await recordInventoryAdjustment({
        inventoryItemId: inventoryItem.id,
        quantity,
        reason: adjustmentReason,
        notes: adjustmentNotes.trim(),
      });
      setAdjustmentQuantity("1");
      setAdjustmentQuantityUnit(baseUnitForType(inventoryItem.tracking_type));
      setAdjustmentNotes("");
      setNotice("Stock adjustment recorded.");
      await Promise.all([refreshInventory(), onCatalogChange()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not adjust stock.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNewInventoryItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const threshold = Number(newItemThreshold);
    if (!newItemName.trim() || !Number.isFinite(threshold) || threshold < 0) {
      setError("Enter an inventory item name and a valid low-stock threshold.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await createInventoryItem({
        name: newItemName.trim(),
        trackingType: newItemType,
        lowStockThreshold: threshold,
      });
      setNewItemName("");
      setNewItemThreshold("0");
      setNotice("Inventory item created. Record a purchase to add stock.");
      await refreshInventory();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the inventory item.");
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

  const itemNames = new Map(inventoryItems.map((item) => [item.id, item.name]));
  const itemUnits = new Map(inventoryItems.map((item) => [item.id, item.base_unit]));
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
            <div className="stat-card"><span>Product lines sold</span><strong>{summary?.products_sold ?? 0}</strong><small>Completed sale line items; units are shown separately below</small></div>
            <div className="stat-card"><span>Current inventory value</span><strong>{formatInventoryMoney(summary?.inventory_value ?? 0)}</strong><small>Remaining cost across all compatible stock units</small></div>
            <div className="stat-card"><span>Tracked menu products</span><strong>{summary?.tracked_products ?? 0}</strong><small>{summary?.inventory_items_count ?? 0} stock items · {summary?.pending_online_orders ?? 0} online orders awaiting completion</small></div>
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
                  <div key={product.id}><b>{product.name}</b><span>{product.quantity_on_hand} {product.base_unit} left · alert at {product.low_stock_threshold}</span></div>
                ))}
              </div>
            </section>
          )}

          <div className="inventory-actions-grid inventory-purchase-grid">
            <form className="admin-panel inventory-form" onSubmit={(event) => void saveNewInventoryItem(event)}>
              <div className="panel-title"><div><span className="eyebrow">STOCK CATALOG</span><h3>Add ingredient or stock item</h3><small>Products can use these items directly or in a recipe.</small></div></div>
              <label>Item name<input required maxLength={120} value={newItemName} onChange={(event) => setNewItemName(event.target.value)} placeholder="Potatoes, cooking oil…" /></label>
              <div className="inventory-input-row">
                <label>Tracking type<select value={newItemType} onChange={(event) => setNewItemType(event.target.value as AdminInventoryItem["tracking_type"])}>
                  <option value="piece">Pieces</option>
                  <option value="weight">Weight (stored as grams)</option>
                  <option value="volume">Volume (stored as milliliters)</option>
                  <option value="serving">Servings</option>
                </select></label>
                <label>Low-stock warning at<input type="number" min="0" step="0.001" value={newItemThreshold} onChange={(event) => setNewItemThreshold(event.target.value)} /></label>
              </div>
              <button className="admin-action-button accept inventory-touch-button" type="submit" disabled={saving}>{saving ? "Saving…" : "Create stock item"}</button>
            </form>

            <form className="admin-panel inventory-form" onSubmit={(event) => void savePurchase(event)}>
              <div className="panel-title"><div><span className="eyebrow">RESTOCK</span><h3>Record a purchase</h3><small>Count now or record it as uncounted.</small></div></div>
              <label>Stock item<select required value={purchaseItemId} onChange={(event) => {
                setPurchaseItemId(event.target.value);
                const item = inventoryItems.find((candidate) => candidate.id === event.target.value);
                if (item) setPurchaseQuantityUnit(baseUnitForType(item.tracking_type));
              }}><option value="">Choose inventory item</option>{inventoryItems.filter((item) => item.is_active).map((item) => <option value={item.id} key={item.id}>{item.name} ({item.base_unit})</option>)}</select></label>
              <div className="inventory-input-row">
                <label>Purchase unit <input required maxLength={24} value={purchaseUnit} onChange={(event) => setPurchaseUnit(event.target.value)} placeholder="pack, bag, case" /></label>
                <label>Number of packs <span className="optional">(optional)</span><input type="number" min="1" max="100000" step="1" value={purchasePackCount} onChange={(event) => setPurchasePackCount(event.target.value)} /></label>
                <label>Total purchase cost (₱)<input required type="number" min="0" max="999999999999.99" step="0.01" value={purchaseTotalCost} onChange={(event) => setPurchaseTotalCost(event.target.value)} /></label>
              </div>
              <div className="inventory-input-row">
                <label>Actual total quantity <span className="optional">(leave blank if uncounted)</span><input type="number" min="0.000001" max="1000000000" step={["piece", "serving"].includes(inventoryItems.find((item) => item.id === purchaseItemId)?.tracking_type ?? "") ? "1" : "0.001"} value={purchaseActualQuantity} onChange={(event) => setPurchaseActualQuantity(event.target.value)} /></label>
                <label>Count unit<select value={purchaseQuantityUnit} onChange={(event) => setPurchaseQuantityUnit(event.target.value)}>
                  {getUnitOptions(inventoryItems.find((item) => item.id === purchaseItemId)?.tracking_type).map((unit) => <option value={unit.value} key={unit.value}>{unit.label}</option>)}
                </select></label>
                <label>Purchase date<input required type="date" value={purchaseDate} onChange={(event) => setPurchaseDate(event.target.value)} /></label>
              </div>
              <label>Supplier <span className="optional">(optional)</span><input maxLength={120} value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
              <label>Notes <span className="optional">(optional)</span><textarea rows={2} maxLength={500} value={purchaseNotes} onChange={(event) => setPurchaseNotes(event.target.value)} /></label>
              <button className="admin-action-button accept inventory-touch-button" type="submit" disabled={saving || !purchaseItemId}>{saving ? "Saving…" : purchaseActualQuantity === "" ? "Record purchase as uncounted" : "Record purchase and add stock"}</button>
            </form>
          </div>

          <form className="admin-panel inventory-adjustment-form inventory-form" onSubmit={(event) => void saveAdjustment(event)}>
            <div className="panel-title"><div><span className="eyebrow">STOCK CONTROL</span><h3>Record damaged, spoiled, or missing stock</h3></div></div>
            <div className="inventory-adjustment-fields">
              <label>Stock item<select required value={adjustmentItemId} onChange={(event) => {
                setAdjustmentItemId(event.target.value);
                const item = inventoryItems.find((candidate) => candidate.id === event.target.value);
                if (item) setAdjustmentQuantityUnit(baseUnitForType(item.tracking_type));
              }}><option value="">Choose in-stock item</option>{inventoryItems.filter((item) => item.is_active && item.quantity_on_hand > 0).map((item) => <option value={item.id} key={item.id}>{item.name} · {item.quantity_on_hand} {item.base_unit}</option>)}</select></label>
              <label>Quantity<input required type="number" min="0.000001" max="1000000000" step={["piece", "serving"].includes(inventoryItems.find((item) => item.id === adjustmentItemId)?.tracking_type ?? "") ? "1" : "0.001"} value={adjustmentQuantity} onChange={(event) => setAdjustmentQuantity(event.target.value)} /></label>
              <label>Unit<select value={adjustmentQuantityUnit} onChange={(event) => setAdjustmentQuantityUnit(event.target.value)}>
                {getUnitOptions(inventoryItems.find((item) => item.id === adjustmentItemId)?.tracking_type).map((unit) => <option value={unit.value} key={unit.value}>{unit.label}</option>)}
              </select></label>
              <label>Reason<select value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value as typeof adjustmentReason)}><option value="damaged">Damaged</option><option value="spoiled">Spoiled</option><option value="missing">Missing</option><option value="other">Other</option></select></label>
              <label>Notes <span className="optional">(optional)</span><input maxLength={500} value={adjustmentNotes} onChange={(event) => setAdjustmentNotes(event.target.value)} /></label>
              <button className="admin-action-button reject inventory-touch-button" type="submit" disabled={saving || !adjustmentItemId}>{saving ? "Saving…" : "Adjust stock"}</button>
            </div>
          </form>

          <section className="admin-panel admin-list-panel inventory-stock-panel">
            <div className="panel-title"><div><span className="eyebrow">CURRENT STOCK</span><h3>Inventory on hand</h3></div><Link className="text-link" to="/admin/products">Configure menu products <ArrowRight size={14} /></Link></div>
            {inventoryItems.length === 0 ? <p className="admin-list-note">Add menu product inventory or stock items before recording purchases.</p> : (
              <div className="inventory-table-wrap">
                <table className="inventory-table">
                  <thead><tr><th>Stock item</th><th>On hand</th><th>Est. cost / base unit</th><th>Stock value</th><th>Potential revenue</th><th>Potential gross profit</th><th>Low-stock alert</th></tr></thead>
                  <tbody>{inventoryItems.map((item) => {
                    const product = products.find((candidate) => candidate.inventory_item_id === item.id);
                    const potentialRevenue = product
                      ? product.sale_mode === "measured"
                        ? item.quantity_on_hand * (product.price_per_base_unit ?? 0)
                        : product.price * product.stock_quantity
                      : null;
                    return <tr key={item.id}>
                      <td>{item.name}{product && <small>Menu product · {product.name}</small>}</td>
                      <td>{formatQuantity(item.quantity_on_hand)} {item.base_unit}</td>
                      <td>{item.average_unit_cost === null ? "—" : formatInventoryMoney(item.average_unit_cost)}</td>
                      <td>{formatInventoryMoney(item.inventory_value)}</td>
                      <td>{potentialRevenue === null ? "—" : formatInventoryMoney(potentialRevenue)}</td>
                      <td>{potentialRevenue === null ? "—" : formatInventoryMoney(potentialRevenue - item.inventory_value)}</td>
                      <td>{item.low_stock_threshold > 0 ? `${formatQuantity(item.low_stock_threshold)} ${item.base_unit}` : "Off"}</td>
                    </tr>
                  })}</tbody>
                </table>
              </div>
            )}
          </section>

          {products.some((product) => product.inventory_mode === "recipe") && (
            <section className="admin-panel admin-list-panel inventory-stock-panel">
              <div className="panel-title"><div><span className="eyebrow">RECIPE PRODUCTS</span><h3>Ingredient-based menu stock</h3></div></div>
              <p className="admin-list-note">Recipe products consume ingredient stock when sold. Their cost per sale is estimated from recorded ingredient purchase costs; inventory value is counted under the ingredient stock items above.</p>
              <div className="inventory-table-wrap">
                <table className="inventory-table">
                  <thead><tr><th>Product / recipe</th><th>Available sales</th><th>Est. cost / sale</th><th>Potential revenue</th><th>Potential gross profit</th></tr></thead>
                  <tbody>{products.filter((product) => product.inventory_mode === "recipe").map((product) => {
                    const potentialRevenue = product.price * product.stock_quantity;
                    const potentialProfit = product.average_unit_cost === null
                      ? null
                      : potentialRevenue - product.average_unit_cost * product.stock_quantity;
                    return <tr key={product.id}>
                      <td>{product.name}{product.recipe_lines.map((line) => (
                        <small key={line.inventory_item_id}>
                          {formatQuantity(line.quantity_per_sale)} {itemUnits.get(line.inventory_item_id) ?? ""} · {itemNames.get(line.inventory_item_id) ?? "Archived ingredient"}
                        </small>
                      ))}</td>
                      <td>{product.stock_quantity} {product.inventory_unit}</td>
                      <td>{product.average_unit_cost === null ? "—" : formatInventoryMoney(product.average_unit_cost)}</td>
                      <td>{formatInventoryMoney(potentialRevenue)}</td>
                      <td>{potentialProfit === null ? "—" : formatInventoryMoney(potentialProfit)}</td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
            </section>
          )}

          <div className="inventory-history-grid">
            <section className="admin-panel admin-list-panel">
              <div className="panel-title"><div><span className="eyebrow">PURCHASE LOG</span><h3>Stock purchases</h3></div><span className="preview-label">{purchases.length} RECORDS</span></div>
              {selectedPurchase && (
                <form className="inventory-count-form" onSubmit={(event) => void savePurchaseCount(event)}>
                  <p><b>Count {itemNames.get(selectedPurchase.inventory_item_id) ?? "purchase"}</b> · This adds the actual count to sellable stock.</p>
                  <label>Actual total<input required autoFocus type="number" min="0.000001" max="1000000000" step={["piece", "serving"].includes(inventoryItems.find((item) => item.id === selectedPurchase.inventory_item_id)?.tracking_type ?? "") ? "1" : "0.001"} value={countedQuantity} onChange={(event) => setCountedQuantity(event.target.value)} /></label>
                  <label>Count unit<select value={countedQuantityUnit} onChange={(event) => setCountedQuantityUnit(event.target.value)}>
                    {getUnitOptions(inventoryItems.find((item) => item.id === selectedPurchase.inventory_item_id)?.tracking_type).map((unit) => <option value={unit.value} key={unit.value}>{unit.label}</option>)}
                  </select></label>
                  <button type="submit" className="admin-action-button accept" disabled={saving}>{saving ? "Saving…" : "Save count"}</button>
                  <button type="button" className="admin-action-button" onClick={() => { setCountingPurchaseId(""); setCountedQuantity(""); }}>Cancel</button>
                </form>
              )}
              {purchases.length === 0 ? <p className="admin-list-note">Purchases you record will appear here.</p> : (
                <div className="inventory-table-wrap"><table className="inventory-table">
                  <thead><tr><th>Date</th><th>Stock item</th><th>Packages</th><th>Actual count</th><th>Unit cost</th><th>Total cost</th><th /></tr></thead>
                  <tbody>{purchases.map((purchase) => (
                    <tr key={purchase.id}>
                      <td>{formatInventoryDate(purchase.purchase_date)}<small>Recorded {formatInventoryTimestamp(purchase.created_at)}</small></td>
                      <td>{itemNames.get(purchase.inventory_item_id) ?? "Archived item"}{purchase.supplier && <small>{purchase.supplier}</small>}{purchase.notes && <small>{purchase.notes}</small>}</td>
                      <td>{purchase.pack_count === null ? "—" : `${purchase.pack_count} ${purchase.purchase_unit}`}</td>
                      <td>{purchase.quantity === null ? "Uncounted" : `${formatQuantity(purchase.quantity)} ${inventoryItems.find((item) => item.id === purchase.inventory_item_id)?.base_unit ?? "units"}`}</td>
                      <td>{purchase.unit_cost === null ? "—" : formatInventoryMoney(purchase.unit_cost)}</td>
                      <td>{formatInventoryMoney(purchase.total_cost)}</td>
                      <td>{purchase.quantity === null && <button className="admin-action-button accept" type="button" disabled={saving} onClick={() => {
                        setCountingPurchaseId(purchase.id);
                        setCountedQuantity("");
                        const item = inventoryItems.find((candidate) => candidate.id === purchase.inventory_item_id);
                        if (item) setCountedQuantityUnit(baseUnitForType(item.tracking_type));
                      }}>{countingPurchaseId === purchase.id ? "Counting…" : "Enter count"}</button>}</td>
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
                    <td>{formatInventoryTimestamp(movement.created_at)}<small>{itemNames.get(movement.inventory_item_id) ?? "Archived item"}</small></td>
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

function formatQuantity(quantity: number): string {
  return new Intl.NumberFormat("en-PH", { maximumFractionDigits: 3 }).format(quantity);
}

function baseUnitForType(type: AdminInventoryItem["tracking_type"]): string {
  if (type === "weight") return "g";
  if (type === "volume") return "ml";
  if (type === "serving") return "serving";
  return "piece";
}

function getUnitOptions(type: AdminInventoryItem["tracking_type"] | undefined): { value: string; label: string }[] {
  if (type === "weight") return [
    { value: "g", label: "Grams (g)" },
    { value: "kg", label: "Kilograms (kg)" },
  ];
  if (type === "volume") return [
    { value: "ml", label: "Milliliters (ml)" },
    { value: "L", label: "Liters (L)" },
  ];
  if (type === "serving") return [{ value: "serving", label: "Servings" }];
  return [{ value: "piece", label: "Pieces" }];
}
