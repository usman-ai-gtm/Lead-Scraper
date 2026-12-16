import { getNeonSql, isNeonConfigured, computeAuthoritativeUserStatus } from "@/lib/neon-db";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import {
  FeatureKey as LegacyFeatureKey,
  normalizeFeatures,
  resolveUserEntitlements,
  TRIAL_48H_FEATURES,
} from "@/lib/entitlements";
import { getClientFree48hStatus, Free48hStatus } from "@/lib/free-48h";

export type OfficialPlanKey = "STARTER" | "PROFESSIONAL" | "BUSINESS" | "AGENCY";
export type LegacyPlanKey = "LEGACY_BASIC" | "LEGACY_LIFETIME" | "LEGACY_CUSTOM";
export type SystemPlanKey = "FREE_48H_TRIAL" | "OWNER_LIFETIME";
export type V3PlanKey = OfficialPlanKey | LegacyPlanKey | SystemPlanKey;
export type BillingCurrency = "PKR" | "USD";

export type V3FeatureKey =
  | LegacyFeatureKey
  | "lead_scraper"
  | "basic_crm"
  | "advanced_crm"
  | "team_collaboration"
  | "lead_history"
  | "basic_exports"
  | "pdf_exports"
  | "gmail_connection"
  | "email_signature"
  | "email_signature_integration"
  | "email_templates"
  | "ai_email_basic"
  | "ai_email_advanced"
  | "ai_personalization"
  | "email_campaigns"
  | "campaign_scheduling"
  | "follow_up_sequences"
  | "whatsapp_outreach"
  | "contact_enrichment"
  | "contact_enrichment_advanced"
  | "negative_review_intelligence"
  | "lead_distribution"
  | "gmail_deliverability"
  | "gmail_multi_inbox"
  | "gmail_health_advanced"
  | "basic_analytics"
  | "advanced_analytics"
  | "ai_cost_analytics"
  | "workflow_builder"
  | "workflow_standard_nodes"
  | "workflow_advanced_nodes"
  | "workflow_webhooks_http"
  | "workflow_code_execution"
  | "ai_agents"
  | "webhooks"
  | "developer_api"
  | "custom_integrations"
  | "team_workspaces"
  | "agency_workspace_management"
  | "cross_workspace_reporting"
  | "client_level_quotas"
  | "google_maps_research_studio"
  | "google_sheets_mail_merge"
  | "daily_mail_merge_manager"
  | "ai_gtm_autopilot"
  | "inbound_growth_studio"
  | "automation_center";

export type V3QuotaKey =
  | "active_workflows"
  | "monthly_workflow_executions"
  | "monthly_leads"
  | "daily_emails"
  | "monthly_ai_agent_runs"
  | "workspaces";

export const OFFICIAL_PLAN_ORDER: OfficialPlanKey[] = [
  "STARTER",
  "PROFESSIONAL",
  "BUSINESS",
  "AGENCY",
];

export const OFFICIAL_PLAN_PRICES: Record<
  OfficialPlanKey,
  { PKR: { amount: number; display: string; startingFrom?: boolean }; USD: { amount: number; display: string; startingFrom?: boolean } }
> = {
  STARTER: {
    PKR: { amount: 1499, display: "PKR 1,499" },
    USD: { amount: 9, display: "$9" },
  },
  PROFESSIONAL: {
    PKR: { amount: 3999, display: "PKR 3,999" },
    USD: { amount: 19, display: "$19" },
  },
  BUSINESS: {
    PKR: { amount: 8999, display: "PKR 8,999" },
    USD: { amount: 49, display: "$49" },
  },
  AGENCY: {
    PKR: { amount: 19999, display: "PKR 19,999+", startingFrom: true },
    USD: { amount: 99, display: "$99+", startingFrom: true },
  },
};

export const OFFICIAL_YEARLY_PRICES: Record<
  OfficialPlanKey,
  Record<
    BillingCurrency,
    { amount: number; display: string; monthlyEquivalent: string; savingsText: string; startingFrom?: boolean }
  >
> = {
  STARTER: {
    USD: { amount: 80, display: "$80", monthlyEquivalent: "$9/mo", savingsText: "Save $28/yr vs monthly ($108/yr)" },
    PKR: { amount: 13324, display: "PKR 13,324", monthlyEquivalent: "PKR 1,499/mo", savingsText: "Save PKR 4,664/yr (26% OFF)" },
  },
  PROFESSIONAL: {
    USD: { amount: 177, display: "$177", monthlyEquivalent: "$19/mo", savingsText: "Save $51/yr vs monthly ($228/yr)" },
    PKR: { amount: 37254, display: "PKR 37,254", monthlyEquivalent: "PKR 3,999/mo", savingsText: "Save PKR 10,734/yr (22% OFF)" },
  },
  BUSINESS: {
    USD: { amount: 440, display: "$440", monthlyEquivalent: "$49/mo", savingsText: "Save $148/yr vs monthly ($588/yr)" },
    PKR: { amount: 80807, display: "PKR 80,807", monthlyEquivalent: "PKR 8,999/mo", savingsText: "Save PKR 27,181/yr (25% OFF)" },
  },
  AGENCY: {
    USD: { amount: 890, display: "$890+", monthlyEquivalent: "$99+/mo", savingsText: "Save $298+/yr vs monthly ($1,188+/yr)", startingFrom: true },
    PKR: { amount: 179789, display: "PKR 179,789+", monthlyEquivalent: "PKR 19,999+/mo", savingsText: "Save PKR 60,199+/yr (25% OFF)", startingFrom: true },
  },
};

export const OFFICIAL_DEFAULT_QUOTAS: Record<V3PlanKey, Record<V3QuotaKey, number>> = {
  STARTER: {
    active_workflows: 2,
    monthly_workflow_executions: 500,
    monthly_leads: 2500,
    daily_emails: 0,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  PROFESSIONAL: {
    active_workflows: 10,
    monthly_workflow_executions: 10000,
    monthly_leads: 15000,
    daily_emails: 200,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  BUSINESS: {
    active_workflows: 50,
    monthly_workflow_executions: 50000,
    monthly_leads: 100000,
    daily_emails: 500,
    monthly_ai_agent_runs: 1000,
    workspaces: 3,
  },
  AGENCY: {
    active_workflows: 200,
    monthly_workflow_executions: 250000,
    monthly_leads: 500000,
    daily_emails: 500,
    monthly_ai_agent_runs: 10000,
    workspaces: 25,
  },
  LEGACY_BASIC: {
    active_workflows: 0,
    monthly_workflow_executions: 0,
    monthly_leads: 2500,
    daily_emails: 10,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  LEGACY_LIFETIME: {
    active_workflows: 0,
    monthly_workflow_executions: 0,
    monthly_leads: -1,
    daily_emails: 500,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  LEGACY_CUSTOM: {
    active_workflows: 0,
    monthly_workflow_executions: 0,
    monthly_leads: 2500,
    daily_emails: 25,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  FREE_48H_TRIAL: {
    active_workflows: 0,
    monthly_workflow_executions: 0,
    monthly_leads: 30,
    daily_emails: 0,
    monthly_ai_agent_runs: 0,
    workspaces: 1,
  },
  OWNER_LIFETIME: {
    active_workflows: -1,
    monthly_workflow_executions: -1,
    monthly_leads: -1,
    daily_emails: 500,
    monthly_ai_agent_runs: -1,
    workspaces: -1,
  },
};

const STARTER_SET = new Set<string>([
  "lead_scraper",
  "find_leads",
  "google_maps",
  "saved_leads",
  "search_history",
  "lead_history",
  "basic_crm",
  "business_profile",
  "basic_exports",
  "exports",
  "email_signature",
  "email_templates",
  "ai_assistant",
  "ai_email_basic",
  "basic_analytics",
  "automation_center",
  "workflow_builder",
  "workflow_standard_nodes",
  "ai_gtm_autopilot",
  "inbound_growth_studio",
]);

const PROFESSIONAL_ONLY_SET = new Set<string>([
  "gmail_connection",
  "multi_country_search",
  "multi_country_maps",
  "pdf_exports",
  "email_signature_integration",
  "ai_email_advanced",
  "ai_personalization",
  "ai_research",
  "email_campaigns",
  "cold_email",
  "campaign_scheduling",
  "follow_up_sequences",
  "whatsapp_outreach",
  "contact_enrichment",
  "gmail_deliverability",
  "workflow_advanced_nodes",
  "workflow_webhooks_http",
]);

const BUSINESS_ONLY_SET = new Set<string>([
  "ai_agents",
  "workflow_code_execution",
  "negative_review_intelligence",
  "lead_distribution",
  "contact_enrichment_advanced",
  "advanced_crm",
  "team_collaboration",
  "gmail_multi_inbox",
  "gmail_health_advanced",
  "webhooks",
  "developer_api",
  "custom_integrations",
  "advanced_analytics",
  "ai_cost_analytics",
]);

const AGENCY_ONLY_SET = new Set<string>([
  "team_workspaces",
  "agency_workspace_management",
  "cross_workspace_reporting",
  "client_level_quotas",
]);

export function mapRawPlanToV3Key(rawPlan: string | null | undefined, accountType?: string | null, role?: string | null): V3PlanKey {
  const roleUp = String(role || "").toUpperCase();
  const typeUp = String(accountType || "").toUpperCase();
  const planUp = String(rawPlan || "").toUpperCase();
  if (roleUp === "SUPER_ADMIN" || typeUp === "MASTER_OWNER" || planUp === "OWNER_LIFETIME") {
    return "OWNER_LIFETIME";
  }
  if (planUp === "STARTER" || planUp === "PROFESSIONAL" || planUp === "BUSINESS" || planUp === "AGENCY") {
    return planUp;
  }
  if (planUp === "LEGACY_BASIC" || planUp === "BASIC") return "LEGACY_BASIC";
  if (planUp === "LEGACY_LIFETIME" || planUp === "LIFETIME") return "LEGACY_LIFETIME";
  if (planUp === "LEGACY_CUSTOM" || planUp === "CUSTOM" || planUp === "ANNUAL") return "LEGACY_CUSTOM";
  if (planUp === "FREE_48H_TRIAL" || planUp === "FREE_PREVIEW" || typeUp === "FREE_PREVIEW") {
    return "FREE_48H_TRIAL";
  }
  return "FREE_48H_TRIAL";
}

export function getDefaultFeatureSetForPlan(planKey: V3PlanKey, legacyUserRow?: any): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  if (planKey === "OWNER_LIFETIME") {
    Array.from(STARTER_SET)
      .concat(Array.from(PROFESSIONAL_ONLY_SET))
      .concat(Array.from(BUSINESS_ONLY_SET))
      .concat(Array.from(AGENCY_ONLY_SET))
      .concat(["google_maps_research_studio"])
      .forEach((k) => (map[k] = true));
    return map;
  }
  if (planKey === "STARTER") {
    STARTER_SET.forEach((k) => (map[k] = true));
    return map;
  }
  if (planKey === "PROFESSIONAL") {
    STARTER_SET.forEach((k) => (map[k] = true));
    PROFESSIONAL_ONLY_SET.forEach((k) => (map[k] = true));
    return map;
  }
  if (planKey === "BUSINESS") {
    STARTER_SET.forEach((k) => (map[k] = true));
    PROFESSIONAL_ONLY_SET.forEach((k) => (map[k] = true));
    BUSINESS_ONLY_SET.forEach((k) => (map[k] = true));
    return map;
  }
  if (planKey === "AGENCY") {
    STARTER_SET.forEach((k) => (map[k] = true));
    PROFESSIONAL_ONLY_SET.forEach((k) => (map[k] = true));
    BUSINESS_ONLY_SET.forEach((k) => (map[k] = true));
    AGENCY_ONLY_SET.forEach((k) => (map[k] = true));
    return map;
  }
  if (planKey === "FREE_48H_TRIAL") {
    Object.entries(TRIAL_48H_FEATURES).forEach(([k, v]) => (map[k] = Boolean(v)));
    map.basic_exports = Boolean(TRIAL_48H_FEATURES.exports);
    map.lead_scraper = true;
    map.basic_crm = true;
    return map;
  }
  if (planKey === "LEGACY_LIFETIME") {
    const legacyEnt = resolveUserEntitlements({ ...legacyUserRow, plan: "LIFETIME", status: "ACTIVE" });
    Object.entries(legacyEnt.features).forEach(([k, v]) => (map[k] = Boolean(v)));
    map.lead_scraper = true;
    map.basic_crm = true;
    map.basic_exports = true;
    map.pdf_exports = true;
    map.email_campaigns = true;
    map.email_templates = true;
    map.email_signature = true;
    map.email_signature_integration = true;
    map.gmail_connection = true;
    map.gmail_deliverability = true;
    map.basic_analytics = true;
    map.whatsapp_outreach = true;
    return map;
  }
  if (planKey === "LEGACY_CUSTOM") {
    const norm = normalizeFeatures(
      legacyUserRow?.features_json || {},
      typeof legacyUserRow?.google_maps_enabled === "boolean" ? legacyUserRow.google_maps_enabled : undefined
    );
    Object.entries(norm).forEach(([k, v]) => (map[k] = Boolean(v)));
    map.lead_scraper = map.find_leads;
    map.basic_crm = map.saved_leads;
    map.basic_exports = map.exports;
    map.gmail_connection = map.cold_email;
    map.email_campaigns = map.cold_email;
    map.email_templates = map.cold_email;
    map.email_signature = map.cold_email;
    map.basic_analytics = true;
    return map;
  }
  // LEGACY_BASIC
  const base = resolveUserEntitlements({ ...legacyUserRow, plan: "BASIC", status: "ACTIVE" });
  Object.entries(base.features).forEach(([k, v]) => (map[k] = Boolean(v)));
  map.lead_scraper = true;
  map.basic_crm = true;
  map.basic_exports = true;
  map.pdf_exports = true;
  map.email_campaigns = true;
  map.email_templates = true;
  map.email_signature = true;
  map.gmail_connection = true;
  map.basic_analytics = true;
  return map;
}

export function currentMonthPeriodKey(d = new Date()): string {
  return d.toISOString().slice(0, 7); // YYYY-MM UTC
}

export function currentDayPeriodKey(d = new Date()): string {
  return d.toISOString().slice(0, 10); // YYYY-MM-DD UTC
}

export async function getPlanCatalog(options?: { includeLegacy?: boolean }) {
  const includeLegacy = Boolean(options?.includeLegacy);
  if (!isNeonConfigured()) {
    return buildFallbackPlanCatalog(includeLegacy);
  }
  const sql = getNeonSql();
  if (!sql) return buildFallbackPlanCatalog(includeLegacy);

  try {
    const [plans, prices, features, planFeatures, quotas, flags] = await Promise.all([
      sql.query(
        includeLegacy
          ? "SELECT * FROM plans ORDER BY sort_order ASC"
          : "SELECT * FROM plans WHERE is_active_offering = TRUE AND is_visible_public = TRUE ORDER BY sort_order ASC"
      ),
      sql.query("SELECT * FROM plan_prices WHERE is_active = TRUE ORDER BY plan_key, currency"),
      sql.query("SELECT * FROM feature_catalog ORDER BY sort_order ASC"),
      sql.query("SELECT * FROM plan_features"),
      sql.query("SELECT * FROM plan_quota_defaults"),
      sql.query("SELECT * FROM platform_release_flags"),
    ]);

    const priceMap = new Map<string, any>();
    const intervalPriceMap = new Map<string, { monthly: Record<string, any>; yearly: Record<string, any> }>();
    for (const p of prices || []) {
      const k = String(p.plan_key);
      const cur = String(p.currency || "USD").toUpperCase();
      const iv = String(p.billing_interval || "monthly").toLowerCase() === "yearly" ? "yearly" : "monthly";
      if (!intervalPriceMap.has(k)) intervalPriceMap.set(k, { monthly: {}, yearly: {} });
      const entry = {
        currency: cur,
        amount: Number(p.amount),
        display_price: p.display_price,
        billing_interval: iv,
        is_starting_from: Boolean(p.is_starting_from),
      };
      intervalPriceMap.get(k)![iv][cur] = entry;
      if (!priceMap.has(k)) priceMap.set(k, {});
      if (iv === "monthly" || !priceMap.get(k)[cur]) {
        priceMap.get(k)[cur] = entry;
      }
    }

    const pfMap = new Map<string, Record<string, boolean>>();
    for (const pf of planFeatures || []) {
      const pk = String(pf.plan_key);
      if (!pfMap.has(pk)) pfMap.set(pk, {});
      pfMap.get(pk)![String(pf.feature_key)] = Boolean(pf.is_enabled);
    }

    const qMap = new Map<string, Record<string, { limit: number; label: string; unit: string }>>();
    for (const q of quotas || []) {
      const pk = String(q.plan_key);
      if (!qMap.has(pk)) qMap.set(pk, {});
      qMap.get(pk)![String(q.quota_key)] = {
        limit: q.default_limit === null ? -1 : Number(q.default_limit),
        label: q.label,
        unit: q.unit,
      };
    }

    const releaseFlags: Record<string, boolean> = {};
    for (const f of flags || []) {
      releaseFlags[String(f.flag_key)] = Boolean(f.is_enabled);
    }

    const mappedPlans = (plans || []).map((pl: any) => {
      const yearlyMeta = OFFICIAL_YEARLY_PRICES[pl.plan_key as OfficialPlanKey];
      const ivMap = intervalPriceMap.get(pl.plan_key) || { monthly: {}, yearly: {} };
      if (!ivMap.yearly.USD && yearlyMeta?.USD) {
        ivMap.yearly.USD = {
          currency: "USD",
          amount: yearlyMeta.USD.amount,
          display_price: yearlyMeta.USD.display,
          billing_interval: "yearly",
          is_starting_from: Boolean(yearlyMeta.USD.startingFrom),
        };
      }
      if (!ivMap.yearly.PKR && yearlyMeta?.PKR) {
        ivMap.yearly.PKR = {
          currency: "PKR",
          amount: yearlyMeta.PKR.amount,
          display_price: yearlyMeta.PKR.display,
          billing_interval: "yearly",
          is_starting_from: Boolean(yearlyMeta.PKR.startingFrom),
        };
      }
      return {
        plan_key: pl.plan_key,
        name: pl.name,
        tagline: pl.tagline,
        description: pl.description,
        inherits_plan_key: pl.inherits_plan_key,
        is_active_offering: Boolean(pl.is_active_offering),
        is_legacy: Boolean(pl.is_legacy),
        is_visible_public: Boolean(pl.is_visible_public),
        badge_text: pl.badge_text,
        sort_order: Number(pl.sort_order),
        prices: priceMap.get(pl.plan_key) || {},
        prices_by_interval: ivMap,
        yearly_meta: yearlyMeta || null,
        features: pfMap.get(pl.plan_key) || {},
        quotas: qMap.get(pl.plan_key) || {},
      };
    });

    return {
      plans: mappedPlans,
      feature_catalog: features || [],
      release_flags: releaseFlags,
    };
  } catch (err) {
    console.warn("[getPlanCatalog] DB fallback triggered:", err);
    return buildFallbackPlanCatalog(includeLegacy);
  }
}

function buildFallbackPlanCatalog(includeLegacy: boolean) {
  const defs: Array<{ plan_key: V3PlanKey; name: string; tagline: string; badge: string; legacy: boolean; sort: number }> = [
    { plan_key: "STARTER", name: "Starter", tagline: "Essential B2B Lead Discovery & Starter Automation", badge: "Best for Solo Founders", legacy: false, sort: 10 },
    { plan_key: "PROFESSIONAL", name: "Professional", tagline: "Full GTM Automation, Enrichment & Sequences", badge: "Most Popular", legacy: false, sort: 20 },
    { plan_key: "BUSINESS", name: "Business", tagline: "AI Agents, Code Nodes, Review Intelligence & API", badge: "Scale & AI Teams", legacy: false, sort: 30 },
    { plan_key: "AGENCY", name: "Agency", tagline: "Multi-Client Agency Workspaces & Custom Quotas", badge: "Custom Scale", legacy: false, sort: 40 },
  ];
  const plans = defs
    .filter((d) => includeLegacy || !d.legacy)
    .map((d) => {
      const off = OFFICIAL_PLAN_PRICES[d.plan_key as OfficialPlanKey];
      const yr = OFFICIAL_YEARLY_PRICES[d.plan_key as OfficialPlanKey];
      const q = OFFICIAL_DEFAULT_QUOTAS[d.plan_key];
      const monthlyPrices = {
        PKR: { currency: "PKR", amount: off.PKR.amount, display_price: off.PKR.display, billing_interval: "monthly", is_starting_from: Boolean(off.PKR.startingFrom) },
        USD: { currency: "USD", amount: off.USD.amount, display_price: off.USD.display, billing_interval: "monthly", is_starting_from: Boolean(off.USD.startingFrom) },
      };
      const yearlyPrices = {
        PKR: { currency: "PKR", amount: yr.PKR.amount, display_price: yr.PKR.display, billing_interval: "yearly", is_starting_from: Boolean(yr.PKR.startingFrom) },
        USD: { currency: "USD", amount: yr.USD.amount, display_price: yr.USD.display, billing_interval: "yearly", is_starting_from: Boolean(yr.USD.startingFrom) },
      };
      return {
        plan_key: d.plan_key,
        name: d.name,
        tagline: d.tagline,
        description: d.tagline,
        inherits_plan_key: null,
        is_active_offering: true,
        is_legacy: false,
        is_visible_public: true,
        badge_text: d.badge,
        sort_order: d.sort,
        prices: monthlyPrices,
        prices_by_interval: { monthly: monthlyPrices, yearly: yearlyPrices },
        yearly_meta: yr,
        features: getDefaultFeatureSetForPlan(d.plan_key),
        quotas: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, { limit: v, label: k.replace(/_/g, " "), unit: "count" }])),
      };
    });
  return {
    plans,
    feature_catalog: [],
    release_flags: { google_maps_research_studio_enabled: false },
  };
}

export interface AuthoritativeV3Access {
  authenticated: boolean;
  userId: number;
  workspaceId: number;
  isMasterOwner: boolean;
  isAdmin: boolean;
  planKey: V3PlanKey;
  planName: string;
  isLegacy: boolean;
  legacyPlanCode: string | null;
  billingCurrency: BillingCurrency;
  status: string;
  isLocked: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  features: Record<string, boolean>;
  overridesApplied: Array<{ feature_key: string; is_allowed: boolean; reason: string; expires_at: string | null }>;
  quotas: Record<
    V3QuotaKey,
    {
      limit: number; // -1 = unlimited
      used: number;
      remaining: number | null; // null = unlimited
      periodKey: string;
    }
  >;
  releaseFlags: {
    google_maps_research_studio_enabled: boolean;
  };
  trialStatus?: Free48hStatus;
  userRecord?: any;
  lockReason?: string;
}

export async function resolveAuthoritativeV3Access(tokenUser: any): Promise<AuthoritativeV3Access | null> {
  if (!tokenUser) return null;
  const rawId = Number(tokenUser.id || tokenUser.sub) || 0;
  const emailLower = String(tokenUser.email || tokenUser.username || "").trim().toLowerCase();
  if (!isNeonConfigured()) {
    const planKey = mapRawPlanToV3Key(tokenUser.plan, tokenUser.account_type, tokenUser.role);
    const isOwner = planKey === "OWNER_LIFETIME";
    const features = getDefaultFeatureSetForPlan(planKey, tokenUser);
    const defs = OFFICIAL_DEFAULT_QUOTAS[planKey];
    const quotas = Object.fromEntries(
      (Object.keys(defs) as V3QuotaKey[]).map((k) => [
        k,
        { limit: defs[k], used: 0, remaining: defs[k] < 0 ? null : defs[k], periodKey: currentMonthPeriodKey() },
      ])
    ) as AuthoritativeV3Access["quotas"];
    return {
      authenticated: true,
      userId: rawId,
      workspaceId: Number(tokenUser.workspace_id || 1),
      isMasterOwner: isOwner,
      isAdmin: isOwner || String(tokenUser.role || "").toUpperCase() === "ADMIN",
      planKey,
      planName: planKey,
      isLegacy: planKey.startsWith("LEGACY_"),
      legacyPlanCode: planKey.startsWith("LEGACY_") ? String(tokenUser.plan || planKey) : null,
      billingCurrency: "USD",
      status: "ACTIVE",
      isLocked: false,
      isExpired: false,
      expiresAt: null,
      features,
      overridesApplied: [],
      quotas,
      releaseFlags: { google_maps_research_studio_enabled: false },
      userRecord: tokenUser,
    };
  }

  const sql = getNeonSql();
  if (!sql) return null;

  const userRows = await sql.query(
    `SELECT id, username, email, full_name, role, account_type, workspace_id, status, plan, plan_type, plan_label,
            google_maps_enabled, daily_email_limit, max_leads_quota, features_json,
            custom_duration_value, custom_duration_unit, custom_price_usd, suggested_price_usd,
            subscription_start, subscription_expires_at, subscription_status, COALESCE(session_version, 1) AS session_version
     FROM users
     WHERE id = $1 OR (LOWER(email) = LOWER($2) AND $2 != '')
     LIMIT 1`,
    [rawId, emailLower]
  );

  if (!userRows || userRows.length === 0) return null;
  const u = userRows[0];
  const userId = Number(u.id);
  const workspaceId = Number(u.workspace_id) || 1;
  const roleUpper = String(u.role || "").toUpperCase();
  const typeUpper = String(u.account_type || "").toUpperCase();
  const planUpper = String(u.plan || "").toUpperCase();
  const isMasterOwner =
    roleUpper === "SUPER_ADMIN" || typeUpper === "MASTER_OWNER" || planUpper === "OWNER_LIFETIME";
  const isAdmin = isMasterOwner || roleUpper === "ADMIN";

  // Verify token session version for non-owners unless skipped internally
  const tokenSv = tokenUser.sv != null ? Number(tokenUser.sv) : 1;
  if (!isMasterOwner && tokenUser._skipSessionVersionCheck !== true && tokenSv !== Number(u.session_version || 1)) {
    return {
      authenticated: false,
      userId,
      workspaceId,
      isMasterOwner: false,
      isAdmin: false,
      planKey: "FREE_48H_TRIAL",
      planName: "Session Invalidated",
      isLegacy: false,
      legacyPlanCode: null,
      billingCurrency: "USD",
      status: "SESSION_INVALIDATED",
      isLocked: true,
      isExpired: false,
      expiresAt: null,
      features: {},
      overridesApplied: [],
      quotas: {} as any,
      releaseFlags: { google_maps_research_studio_enabled: false },
      lockReason: "Your session has been invalidated. Please sign in again.",
      userRecord: u,
    };
  }

  const [subRows, overrideRows, limitRows, counterRows, flagRows, activeWfRows] = await Promise.all([
    sql.query("SELECT * FROM customer_subscriptions WHERE user_id = $1 LIMIT 1", [userId]).catch(() => []),
    sql
      .query(
        `SELECT feature_key, is_allowed, reason, expires_at
         FROM feature_overrides
         WHERE user_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
         ORDER BY id ASC`,
        [userId]
      )
      .catch(() => []),
    sql.query("SELECT quota_key, limit_value FROM usage_limits WHERE user_id = $1", [userId]).catch(() => []),
    sql
      .query(
        "SELECT quota_key, period_key, used_value FROM usage_counters WHERE user_id = $1 AND period_key IN ($2, $3, 'lifetime')",
        [userId, currentMonthPeriodKey(), currentDayPeriodKey()]
      )
      .catch(() => []),
    sql.query("SELECT flag_key, is_enabled FROM platform_release_flags").catch(() => []),
    sql
      .query("SELECT COUNT(*)::int AS cnt FROM workflow_definitions WHERE workspace_id = $1 AND is_active = TRUE", [workspaceId])
      .catch(() => [{ cnt: 0 }]),
  ]);

  const releaseFlags = {
    google_maps_research_studio_enabled: Boolean(
      flagRows?.find((f: any) => f.flag_key === "google_maps_research_studio_enabled")?.is_enabled
    ),
  };

  const subRow = subRows?.[0] || null;
  let planKey: V3PlanKey = subRow?.plan_key
    ? (String(subRow.plan_key).toUpperCase() as V3PlanKey)
    : mapRawPlanToV3Key(u.plan_type || u.plan, u.account_type, u.role);

  if (isMasterOwner) planKey = "OWNER_LIFETIME";

  const isLegacy = Boolean(subRow?.is_legacy) || planKey.startsWith("LEGACY_");
  const billingCurrency: BillingCurrency =
    String(subRow?.billing_currency || "USD").toUpperCase() === "PKR" ? "PKR" : "USD";

  // Check authoritative lock & expiration status (legacy accounts strictly preserve pre-v3 status semantics)
  const legacyAuthoritative = computeAuthoritativeUserStatus(u);
  let statusUpper = isLegacy
    ? String(legacyAuthoritative.status || "LOCKED").toUpperCase()
    : String(subRow?.status || legacyAuthoritative.status || u.status || "LOCKED").toUpperCase();
  const expiresAtIso = subRow?.expires_at
    ? new Date(subRow.expires_at).toISOString()
    : u.subscription_expires_at
    ? new Date(u.subscription_expires_at).toISOString()
    : null;

  let isExpired =
    statusUpper === "EXPIRED" ||
    (isLegacy && legacyAuthoritative.isExpired) ||
    (expiresAtIso && planKey !== "OWNER_LIFETIME" && planKey !== "LEGACY_LIFETIME" && new Date(expiresAtIso).getTime() <= Date.now());

  if (isExpired && !isMasterOwner) {
    statusUpper = "EXPIRED";
  }

  let trialStatus: Free48hStatus | undefined;
  if (!isMasterOwner && (planKey === "FREE_48H_TRIAL" || String(u.account_type || "").toUpperCase() === "FREE_PREVIEW")) {
    trialStatus = await getClientFree48hStatus(userId).catch(() => undefined);
    if (trialStatus?.isActive) {
      statusUpper = "ACTIVE";
      isExpired = false;
      planKey = "FREE_48H_TRIAL";
    } else if (trialStatus?.isExpired) {
      statusUpper = "EXPIRED";
      isExpired = true;
    }
  }

  const isRevokedOrSuspended = ["REVOKED", "SUSPENDED", "CANCELLED"].includes(statusUpper);
  const isLocked = !isMasterOwner && (statusUpper !== "ACTIVE" || isExpired || isRevokedOrSuspended);

  // Resolve DB-backed plan features + defaults
  const dbPlanFeaturesRows = await sql
    .query("SELECT feature_key, is_enabled FROM plan_features WHERE plan_key = $1", [planKey])
    .catch(() => []);

  let features: Record<string, boolean> = getDefaultFeatureSetForPlan(planKey, u);
  if (!isLegacy && dbPlanFeaturesRows && dbPlanFeaturesRows.length > 0) {
    const dbMap: Record<string, boolean> = {};
    for (const r of dbPlanFeaturesRows) {
      dbMap[String(r.feature_key)] = Boolean(r.is_enabled);
    }
    features = { ...features, ...dbMap };
  }

  // If account is locked / expired / revoked, DENY BY DEFAULT on every paid feature
  if (isLocked) {
    Object.keys(features).forEach((k) => {
      features[k] = false;
    });
  }

  // Apply explicit non-expired, non-revoked feature overrides ONLY when account isn't revoked/suspended/expired
  const overridesApplied: AuthoritativeV3Access["overridesApplied"] = [];
  if (!isRevokedOrSuspended && !isExpired) {
    for (const ov of overrideRows || []) {
      const fk = String(ov.feature_key);
      features[fk] = Boolean(ov.is_allowed);
      overridesApplied.push({
        feature_key: fk,
        is_allowed: Boolean(ov.is_allowed),
        reason: String(ov.reason || ""),
        expires_at: ov.expires_at ? new Date(ov.expires_at).toISOString() : null,
      });
    }
  }

  // Dynamic Private Features & Client Access Sharing Resolution (Part 2)
  if (!isMasterOwner && !isRevokedOrSuspended && !isExpired) {
    const [privRows, privGrantRows] = await Promise.all([
      sql.query("SELECT feature_key, access_level FROM private_features").catch(() => []),
      sql
        .query("SELECT feature_key FROM private_feature_access WHERE user_id = $1 AND is_active = TRUE", [userId])
        .catch(() => []),
    ]);
    const activeClientSet = new Set((privGrantRows || []).map((r: any) => String(r.feature_key)));
    const applyDynamicAlias = (fk: string, allow: boolean) => {
      features[fk] = allow;
      if (fk === "lead_distribution_studio") features.lead_distribution = allow;
      if (fk === "lead_distribution") features.lead_distribution_studio = allow;
      if (fk === "cold_email") features.email_campaigns = allow;
      if (fk === "automation_center") features.workflow_builder = features.workflow_builder || allow;
    };

    for (const pf of privRows || []) {
      const fk = String(pf.feature_key);
      const lvl = String(pf.access_level || "MASTER_OWNER_ONLY").toUpperCase();
      if (lvl === "ALL_CLIENTS" && !isLocked) {
        applyDynamicAlias(fk, true);
      } else if (lvl === "SELECTED_CLIENTS" && activeClientSet.has(fk) && !isLocked) {
        applyDynamicAlias(fk, true);
      } else if (lvl === "DISABLED") {
        applyDynamicAlias(fk, false);
      } else if (
        lvl === "MASTER_OWNER_ONLY" &&
        ["google_maps_research_studio", "google_sheets_mail_merge", "daily_mail_merge_manager", "owner_live_research_studio", "business_contact_enrichment_studio"].includes(fk)
      ) {
        applyDynamicAlias(fk, false);
      }
    }
  } else if (isMasterOwner) {
    features.google_maps_research_studio = true;
    features.google_sheets_mail_merge = true;
    features.daily_mail_merge_manager = true;
    features.owner_live_research_studio = true;
    features.business_contact_enrichment_studio = true;
    features.lead_distribution_studio = true;
    features.automation_center = true;
  }

  // Resolve effective quotas & current usage
  const planQuotaDefaults = await sql
    .query("SELECT quota_key, default_limit FROM plan_quota_defaults WHERE plan_key = $1", [planKey])
    .catch(() => []);

  const defaultQuotaMap: Record<string, number> = { ...OFFICIAL_DEFAULT_QUOTAS[planKey] };
  for (const dq of planQuotaDefaults || []) {
    defaultQuotaMap[String(dq.quota_key)] = dq.default_limit === null ? -1 : Number(dq.default_limit);
  }
  if (u.daily_email_limit != null && isLegacy) {
    defaultQuotaMap.daily_emails = Number(u.daily_email_limit);
  }
  if (u.max_leads_quota != null && isLegacy) {
    defaultQuotaMap.monthly_leads = Number(u.max_leads_quota);
  }
  for (const ul of limitRows || []) {
    defaultQuotaMap[String(ul.quota_key)] = ul.limit_value === null ? -1 : Number(ul.limit_value);
  }

  const monthKey = currentMonthPeriodKey();
  const dayKey = currentDayPeriodKey();
  const counterLookup = new Map<string, number>();
  for (const c of counterRows || []) {
    counterLookup.set(`${c.quota_key}:${c.period_key}`, Number(c.used_value || 0));
  }

  const activeWfCount = Number(activeWfRows?.[0]?.cnt || 0);
  const quotaKeys: V3QuotaKey[] = [
    "active_workflows",
    "monthly_workflow_executions",
    "monthly_leads",
    "daily_emails",
    "monthly_ai_agent_runs",
    "workspaces",
  ];

  const quotas = {} as AuthoritativeV3Access["quotas"];
  for (const qk of quotaKeys) {
    const limit = defaultQuotaMap[qk] ?? 0;
    const pKey = qk === "daily_emails" ? dayKey : monthKey;
    const used =
      qk === "active_workflows"
        ? activeWfCount
        : counterLookup.get(`${qk}:${pKey}`) ?? 0;
    const remaining = limit < 0 ? null : Math.max(0, limit - used);
    quotas[qk] = { limit, used, remaining, periodKey: pKey };
  }

  const planNameMap: Record<V3PlanKey, string> = {
    STARTER: "Starter Plan",
    PROFESSIONAL: "Professional Plan",
    BUSINESS: "Business Plan",
    AGENCY: "Agency Plan",
    LEGACY_BASIC: "Legacy Basic ($25 • Retired)",
    LEGACY_LIFETIME: "Legacy Lifetime (Retired)",
    LEGACY_CUSTOM: "Legacy Custom (Retired)",
    FREE_48H_TRIAL: trialStatus?.isActive ? "48-Hour Free Trial" : "Free Preview (Locked)",
    OWNER_LIFETIME: "Master Owner Command",
  };

  let lockReason: string | undefined;
  if (isLocked) {
    if (statusUpper === "EXPIRED") lockReason = "Your subscription has expired. Renew or upgrade from Usage & Subscription.";
    else if (statusUpper === "REVOKED" || statusUpper === "SUSPENDED") lockReason = "Account suspended or revoked by administrator.";
    else if (planKey === "FREE_48H_TRIAL") lockReason = "Free Preview account — request a 48-hour trial or choose Starter, Professional, Business, or Agency.";
    else lockReason = "Account locked until an active plan is approved.";
  }

  return {
    authenticated: true,
    userId,
    workspaceId,
    isMasterOwner,
    isAdmin,
    planKey,
    planName: planNameMap[planKey] || planKey,
    isLegacy,
    legacyPlanCode: isLegacy ? String(subRow?.legacy_plan_code || u.plan || planKey) : null,
    billingCurrency,
    status: statusUpper,
    isLocked,
    isExpired: Boolean(isExpired),
    expiresAt: planKey === "LEGACY_LIFETIME" || planKey === "OWNER_LIFETIME" ? null : expiresAtIso,
    features,
    overridesApplied,
    quotas,
    releaseFlags,
    trialStatus,
    userRecord: u,
    lockReason,
  };
}

export async function logFeatureAccessAttempt(params: {
  userId?: number | null;
  workspaceId?: number | null;
  featureKey: string;
  allowed: boolean;
  reason?: string;
  routePath?: string;
  planKey?: string;
}) {
  if (!isNeonConfigured()) return;
  const sql = getNeonSql();
  if (!sql) return;
  await sql
    .query(
      `INSERT INTO feature_access_audit_logs (user_id, workspace_id, feature_key, allowed, reason, route_path, plan_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        params.userId ?? null,
        params.workspaceId ?? null,
        params.featureKey,
        params.allowed,
        params.reason ?? null,
        params.routePath ?? null,
        params.planKey ?? null,
      ]
    )
    .catch(() => {});
}

export interface RequireV3FeatureResult {
  allowed: boolean;
  statusCode: number;
  detail: string;
  access: AuthoritativeV3Access;
}

export async function requireV3Feature(
  req: Request,
  featureKey: V3FeatureKey | null,
  options?: { routePath?: string }
): Promise<RequireV3FeatureResult> {
  const tokenUser = getCurrentUserFromRequest(req);
  if (!tokenUser) {
    return { allowed: false, statusCode: 401, detail: "Authentication required.", access: null as any };
  }
  const access = await resolveAuthoritativeV3Access(tokenUser);
  if (!access || !access.authenticated) {
    return {
      allowed: false,
      statusCode: 401,
      detail: access?.lockReason || "Session invalid or expired. Please sign in again.",
      access: null as any,
    };
  }
  if (access.isMasterOwner) {
    return { allowed: true, statusCode: 200, detail: "", access };
  }
  if (access.isLocked) {
    await logFeatureAccessAttempt({
      userId: access.userId,
      workspaceId: access.workspaceId,
      featureKey: featureKey || "workspace_access",
      allowed: false,
      reason: access.lockReason || access.status,
      routePath: options?.routePath,
      planKey: access.planKey,
    });
    return {
      allowed: false,
      statusCode: 403,
      detail: access.lockReason || "Account locked. Please subscribe to unlock this feature.",
      access,
    };
  }
  if (featureKey) {
    const enabled = Boolean(access.features[featureKey]);
    if (!enabled) {
      const reason =
        featureKey === "google_maps_research_studio"
          ? "Google Maps Research Studio is currently restricted exclusively to the Master Owner."
          : `Feature '${featureKey.replace(/_/g, " ")}' is not included in your current plan (${access.planName}). Upgrade your plan to unlock it.`;
      await logFeatureAccessAttempt({
        userId: access.userId,
        workspaceId: access.workspaceId,
        featureKey,
        allowed: false,
        reason,
        routePath: options?.routePath,
        planKey: access.planKey,
      });
      return {
        allowed: false,
        statusCode: 403,
        detail: reason,
        access,
      };
    }
  }
  return { allowed: true, statusCode: 200, detail: "", access };
}

/**
 * Atomic transactional quota check and increment in PostgreSQL.
 * Prevents race conditions where concurrent workflows/requests exceed plan limits.
 */
export async function consumeV3Quota(
  access: AuthoritativeV3Access,
  quotaKey: Exclude<V3QuotaKey, "active_workflows" | "workspaces">,
  amount = 1
): Promise<{ allowed: boolean; used: number; limit: number; remaining: number | null; detail?: string }> {
  const safeAmt = Math.max(1, Math.floor(amount));
  if (access.isMasterOwner) {
    return { allowed: true, used: 0, limit: -1, remaining: null };
  }
  const qInfo = access.quotas[quotaKey];
  const limit = qInfo ? qInfo.limit : 0;
  if (limit === 0) {
    return {
      allowed: false,
      used: qInfo?.used || 0,
      limit: 0,
      remaining: 0,
      detail: `Quota '${quotaKey.replace(/_/g, " ")}' is 0 on your current plan (${access.planName}). Upgrade to unlock.`,
    };
  }

  if (!isNeonConfigured()) {
    return { allowed: true, used: safeAmt, limit, remaining: limit < 0 ? null : Math.max(0, limit - safeAmt) };
  }
  const sql = getNeonSql();
  if (!sql) return { allowed: false, used: 0, limit, remaining: 0, detail: "Database unavailable" };

  const periodKey = quotaKey === "daily_emails" ? currentDayPeriodKey() : currentMonthPeriodKey();

  // Upsert initial 0 row safely, then atomic conditional UPDATE
  await sql.query(
    `INSERT INTO usage_counters (user_id, period_key, quota_key, used_value, updated_at)
     VALUES ($1, $2, $3, 0, NOW())
     ON CONFLICT (user_id, period_key, quota_key) DO NOTHING`,
    [access.userId, periodKey, quotaKey]
  );

  if (limit < 0) {
    const upd = await sql.query(
      `UPDATE usage_counters
       SET used_value = used_value + $4, updated_at = NOW()
       WHERE user_id = $1 AND period_key = $2 AND quota_key = $3
       RETURNING used_value`,
      [access.userId, periodKey, quotaKey, safeAmt]
    );
    return { allowed: true, used: Number(upd[0]?.used_value || safeAmt), limit: -1, remaining: null };
  }

  const updated = await sql.query(
    `UPDATE usage_counters
     SET used_value = used_value + $4, updated_at = NOW()
     WHERE user_id = $1 AND period_key = $2 AND quota_key = $3 AND (used_value + $4) <= $5
     RETURNING used_value`,
    [access.userId, periodKey, quotaKey, safeAmt, limit]
  );

  if (!updated || updated.length === 0) {
    const curRows = await sql.query(
      `SELECT used_value FROM usage_counters WHERE user_id = $1 AND period_key = $2 AND quota_key = $3 LIMIT 1`,
      [access.userId, periodKey, quotaKey]
    );
    const cur = Number(curRows?.[0]?.used_value || limit);
    return {
      allowed: false,
      used: cur,
      limit,
      remaining: Math.max(0, limit - cur),
      detail: `Monthly/Daily quota exceeded for '${quotaKey.replace(/_/g, " ")}' (${cur}/${limit}). Contact Master Owner or upgrade plan.`,
    };
  }

  const newUsed = Number(updated[0].used_value);
  return {
    allowed: true,
    used: newUsed,
    limit,
    remaining: Math.max(0, limit - newUsed),
  };
}
