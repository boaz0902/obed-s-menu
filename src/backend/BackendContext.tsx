import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { categories as sampleCategories, products as sampleProducts } from "../data";
import type { OrderingConfig } from "../ordering";
import { orderingConfig } from "../ordering";
import {
  fetchBusinessSettings,
  fetchCatalog,
  fetchCurrentPromotions,
  saveBusinessSettings,
  type Catalog,
} from "./api";
import type { BusinessSettingsRow, PromotionRow } from "./database.types";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";

type BackendStatus = "unconfigured" | "loading" | "ready" | "error";
type BackendContextValue = {
  status: BackendStatus;
  error: string;
  catalog: Catalog;
  promotions: PromotionRow[];
  settings: BusinessSettingsRow;
  ordering: OrderingConfig;
  refreshCatalog: () => Promise<void>;
  refreshPromotions: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  saveSettings: (changes: Partial<Omit<BusinessSettingsRow, "id" | "updated_at">>) => Promise<void>;
};

const sampleSettings: BusinessSettingsRow = {
  id: true,
  business_name: "Obed's Menu",
  contact_number: null,
  location: "Purok 1, Salvacion, Panabo City, Philippines",
  opening_time: "15:00:00",
  closing_time: "19:00:00",
  timezone: "Asia/Manila",
  delivery_fee: 15,
  free_delivery_threshold: null,
  is_available: true,
  advance_ordering_enabled: true,
  operating_days: [0, 1, 2, 3, 4, 5, 6],
  slot_interval_minutes: 30,
  updated_at: "",
};

const sampleCatalog = { categories: sampleCategories, products: sampleProducts };
const BackendContext = createContext<BackendContextValue | null>(null);

export function BackendProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [status, setStatus] = useState<BackendStatus>(configured ? "loading" : "unconfigured");
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<Catalog>(
    configured ? { categories: [], products: [] } : sampleCatalog,
  );
  const [promotions, setPromotions] = useState<PromotionRow[]>([]);
  const [settings, setSettings] = useState(sampleSettings);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    setStatus("loading");
    Promise.all([fetchCatalog(), fetchBusinessSettings(), fetchCurrentPromotions()])
      .then(([nextCatalog, nextSettings, nextPromotions]) => {
        if (!active) return;
        setCatalog(nextCatalog);
        setSettings(nextSettings);
        setPromotions(nextPromotions);
        setError("");
        setStatus("ready");
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setCatalog({ categories: [], products: [] });
        setError(cause instanceof Error ? cause.message : "Could not load Supabase data.");
        setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [configured]);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const channel = getSupabaseClient()
      .channel("customer-catalog-stock")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "products" }, () => {
        void fetchCatalog()
          .then((nextCatalog) => {
              if (active) {
                setCatalog(nextCatalog);
                setError("");
                setStatus("ready");
              }
          })
          .catch((cause: unknown) => {
              if (active) {
                setError(cause instanceof Error ? cause.message : "Could not refresh product stock.");
                setStatus("error");
              }
          });
      })
      .subscribe((channelStatus, channelError) => {
        if (active && channelStatus === "CHANNEL_ERROR") {
          setError(channelError?.message ?? "Live product stock updates could not connect.");
            setStatus("error");
        }
      });
    return () => {
      active = false;
      void getSupabaseClient().removeChannel(channel);
    };
  }, [configured]);

  const refreshCatalog = useCallback(async () => {
    setCatalog(await fetchCatalog());
  }, []);

  const refreshPromotions = useCallback(async () => {
    setPromotions(await fetchCurrentPromotions());
  }, []);

  const refreshSettings = useCallback(async () => {
    const nextSettings = await fetchBusinessSettings();
    setSettings(nextSettings);
  }, []);

  const saveSettings = useCallback(
    async (changes: Partial<Omit<BusinessSettingsRow, "id" | "updated_at">>) => {
      const nextSettings = await saveBusinessSettings(changes);
      setSettings(nextSettings);
    },
    [],
  );

  const ordering = useMemo(() => ({
    ...orderingConfig,
    timezone: settings.timezone,
    openingMinute: parseTimeMinutes(settings.opening_time),
    closingMinute: parseTimeMinutes(settings.closing_time),
    deliveryFee: settings.delivery_fee,
    slotIntervalMinutes: settings.slot_interval_minutes,
    operatingDays: settings.operating_days,
    advanceOrderingEnabled: settings.advance_ordering_enabled,
  }), [settings]);

  const value = useMemo(
    () => ({
      status,
      error,
      catalog,
      promotions,
      settings,
      ordering,
      refreshCatalog,
      refreshPromotions,
      refreshSettings,
      saveSettings,
    }),
    [status, error, catalog, promotions, settings, ordering, refreshCatalog, refreshPromotions, refreshSettings, saveSettings],
  );

  return <BackendContext.Provider value={value}>{children}</BackendContext.Provider>;
}

export function useBackend(): BackendContextValue {
  const value = useContext(BackendContext);
  if (!value) throw new Error("useBackend must be used inside BackendProvider.");
  return value;
}

function parseTimeMinutes(value: string): number {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return orderingConfig.openingMinute;
  return Number(match[1]) * 60 + Number(match[2]);
}
