import { Hono } from "hono";
import type { Env } from "../env";
import { roundDp } from "../decimal";
import { all, camel, utc } from "../rows";

// Table-backed reads. Shapes follow upstream serde; scripts/api-parity.mjs checks them against wealthfolio-server.
export const reads = new Hono<{ Bindings: Env }>();

const TS = ["created_at", "updated_at"];

reads.get("/accounts", async (c) => {
  const rows = await all(
    c.env.DB,
    "SELECT * FROM accounts ORDER BY is_active DESC, is_archived ASC, name ASC",
  );
  return c.json(rows.map((r) => camel(r, { bool: ["is_default", "is_active", "is_archived"], naive: TS })));
});

reads.get("/portfolios", async (c) => {
  const [ports, links] = await Promise.all([
    all(c.env.DB, "SELECT * FROM portfolios ORDER BY sort_order ASC, name ASC"),
    all<{ portfolio_id: string; account_id: string }>(
      c.env.DB,
      "SELECT portfolio_id, account_id FROM portfolio_accounts ORDER BY account_id ASC", // model.rs sorts the ids
    ),
  ]);
  return c.json(
    ports.map((p) => ({
      ...camel(p),
      accountIds: links.filter((l) => l.portfolio_id === p.id).map((l) => l.account_id),
    })),
  );
});

const SETTINGS_DEFAULTS = {
  themeId: "signature",
  gainColors: "green-up",
  theme: "light",
  font: "font-sans",
  language: "en",
  formattingRegion: "system",
  currencyFormattingRegions: {} as Record<string, string>,
  baseCurrency: "",
  timezone: "",
  onboardingCompleted: false,
  autoUpdateCheckEnabled: true,
  menuBarVisible: true,
  syncEnabled: true,
  restoreReconnectRequired: false,
  defaultReturnMetric: "irr",
  insightsOverviewLayout: null as unknown,
  accountOrder: [] as string[],
};
const GAIN_COLORS = ["green-up", "red-up", "red-up-blue-down"];
const parseOr = <T>(v: string, fallback: T): T => {
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};
const boolOr = (v: string, fallback: boolean) =>
  v === "true" ? true : v === "false" ? false : fallback;

// Mirrors SettingsRepository::get_settings in crates/storage-sqlite/src/settings/repository.rs.
export async function loadSettings(db: D1Database) {
  const s: Record<string, unknown> = { ...SETTINGS_DEFAULTS };
  for (const { setting_key: k, setting_value: v } of await all<{
    setting_key: string;
    setting_value: string;
  }>(db, "SELECT setting_key, setting_value FROM app_settings")) {
    switch (k) {
      case "theme_id":
        s.themeId = v;
        break;
      case "gain_colors":
        if (GAIN_COLORS.includes(v)) s.gainColors = v;
        break;
      case "theme":
        s.theme = v;
        break;
      case "font":
        s.font = v;
        break;
      case "text_size":
        s.textSize = v;
        break;
      case "language":
        s.language = v;
        break;
      case "formatting_region":
        s.formattingRegion = v;
        break;
      case "currency_formatting_regions":
        s.currencyFormattingRegions = parseOr(v, {});
        break;
      case "base_currency":
        s.baseCurrency = v;
        break;
      case "timezone":
        s.timezone = v;
        break;
      case "onboarding_completed":
        s.onboardingCompleted = boolOr(v, false);
        break;
      case "auto_update_check_enabled":
        s.autoUpdateCheckEnabled = boolOr(v, true);
        break;
      case "menu_bar_visible":
        s.menuBarVisible = boolOr(v, true);
        break;
      case "sync_enabled":
        s.syncEnabled = boolOr(v, true);
        break;
      case "restore_reconnect_required":
        s.restoreReconnectRequired = v === "true";
        break;
      case "default_return_metric":
        s.defaultReturnMetric = v;
        break;
      case "risk_free_rate_percent":
        if (v) s.riskFreeRatePercent = v;
        break;
      case "insights_overview_layout":
        s.insightsOverviewLayout = parseOr(v, null);
        break;
      case "account_order":
        s.accountOrder = parseOr(v, []);
        break;
    }
  }
  return s;
}

reads.get("/settings", async (c) => c.json(await loadSettings(c.env.DB)));
reads.get("/settings/auto-update-enabled", async (c) =>
  c.json((await loadSettings(c.env.DB)).autoUpdateCheckEnabled),
);

reads.get("/goals", async (c) =>
  c.json((await all(c.env.DB, "SELECT * FROM goals ORDER BY priority DESC")).map((r) => camel(r))),
);

const taxonomy = (r: Record<string, unknown>) => camel(r, { bool: ["is_system", "is_single_select"], naive: TS });

reads.get("/taxonomies", async (c) =>
  c.json((await all(c.env.DB, "SELECT * FROM taxonomies ORDER BY sort_order ASC")).map(taxonomy)),
);

reads.get("/taxonomies/:id", async (c) => {
  const id = c.req.param("id");
  const [t] = await all(c.env.DB, "SELECT * FROM taxonomies WHERE id = ?", id);
  if (!t) return c.json(null);
  const cats = await all(c.env.DB, "SELECT * FROM taxonomy_categories WHERE taxonomy_id = ? ORDER BY sort_order ASC", id);
  return c.json({ taxonomy: taxonomy(t), categories: cats.map((r) => camel(r, { naive: TS })) });
});

reads.get("/allocation-targets", async (c) =>
  c.json(
    (await all(c.env.DB, "SELECT * FROM allocation_targets")).map((r) =>
      camel(r, { bool: ["whole_shares_only", "allow_sells"] }),
    ),
  ),
);

reads.get("/entity-images", async (c) =>
  c.json((await all(c.env.DB, "SELECT * FROM entity_images")).map((r) => camel(r))),
);

// Addons, database encryption and app updates are features this deployment does not have.
reads.get("/addons/installed", (c) => c.json([]));
reads.get("/institutions", (c) => c.json([]));
reads.get("/utilities/database/encryption", (c) => c.json({ enabled: false, supported: false }));

// One profile: Cloudflare Access signs the user in, so there is nothing to pick or unlock.
const PROFILE_ID = "00000000-0000-4000-8000-000000000001";
const PROFILE = { id: PROFILE_ID, name: "Personal", avatarId: "default", lockEnabled: false, isLegacy: true, hasConnectBinding: false };
reads.post("/profiles/get_profile_state", (c) =>
  c.json({ profiles: [PROFILE], pendingDeletions: [], session: { profileId: PROFILE_ID, scopeId: PROFILE_ID }, starting: false }),
);

// Releases reach this deployment by redeploying the Worker.
reads.get("/app/check-update", (c) => c.json({ updateAvailable: false, latestVersion: "3.14.0" }));

const settingValue = async (db: D1Database, key: string) =>
  (await all<{ setting_value: string }>(db, "SELECT setting_value FROM app_settings WHERE setting_key = ?", key))[0]
    ?.setting_value;

// Mirrors SpendingSettingsService::read_settings.
reads.get("/spending/settings", async (c) => {
  const [enabled, accountIds, excluded] = await Promise.all(
    ["spending.enabled", "spending.account_ids", "spending.excluded_category_ids"].map((k) => settingValue(c.env.DB, k)),
  );
  return c.json({
    enabled: enabled === "true",
    accountIds: parseOr(accountIds ?? "", [] as string[]),
    excludedCategoryIds: parseOr(excluded ?? "", [] as string[]),
  });
});

reads.get("/spending/rules", async (c) =>
  c.json(
    (
      await all(c.env.DB, "SELECT * FROM spending_categorization_rules ORDER BY priority DESC, created_at ASC, id ASC")
    ).map((r) => camel(r, { bool: ["is_global", "preset_modified"], naive: TS })),
  ),
);

// Mirrors FxRepository::get_exchange_rates: FX assets by display code, each with its latest quote.
reads.get("/exchange-rates/latest", async (c) => {
  const [assets, quotes] = await Promise.all([
    all<{ id: string; instrument_symbol: string | null; quote_ccy: string; updated_at: string; provider_config: string | null }>(
      c.env.DB,
      "SELECT id, instrument_symbol, quote_ccy, updated_at, provider_config FROM assets WHERE kind = 'FX' ORDER BY display_code ASC",
    ),
    all<{ asset_id: string; source: string; close: string; timestamp: string }>(
      c.env.DB,
      `SELECT q.asset_id, q.source, q.close, q.timestamp FROM quotes q
       WHERE q.asset_id IN (SELECT id FROM assets WHERE kind = 'FX')
         AND (q.asset_id, q.timestamp) IN (SELECT asset_id, MAX(timestamp) FROM quotes GROUP BY asset_id)
       ORDER BY q.asset_id`,
    ),
  ]);
  const latest = new Map(quotes.map((q) => [q.asset_id, q])); // last row per asset wins, as in the HashMap collect
  return c.json(
    assets.map((a) => {
      const q = latest.get(a.id);
      const base = { id: a.id, fromCurrency: a.instrument_symbol ?? "", toCurrency: a.quote_ccy };
      if (q) return { ...base, rate: roundDp(q.close, 8), source: q.source, timestamp: utc(q.timestamp) };
      const provider = parseOr<{ preferred_provider?: string }>(a.provider_config ?? "", {}).preferred_provider;
      return { ...base, rate: "0", source: provider ?? "MANUAL", timestamp: utc(a.updated_at) };
    }),
  );
});
