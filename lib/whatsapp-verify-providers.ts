import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { decryptProviderSecret, encryptProviderSecret, maskApiKey } from "@/lib/provider-credentials";
import { normalizePhoneNumberStrict, NormalizedPhoneResult } from "@/lib/whatsapp-verify-phone";

export type WaProviderKey =
  | "e164_numbering_intel"
  | "meta_cloud_api"
  | "twilio_lookup"
  | "meta_custom_bsp";

export type WaVerificationStatus =
  | "WHATSAPP_AVAILABLE"
  | "WHATSAPP_NOT_AVAILABLE"
  | "INVALID_NUMBER"
  | "UNKNOWN"
  | "VERIFICATION_FAILED"
  | "PENDING";

export interface WaProviderCatalogSpec {
  provider_key: WaProviderKey;
  provider_name: string;
  official_docs_url: string;
  supports_consumer_lookup: boolean;
  supports_owned_business_profile: boolean;
  supports_profile_picture: "OWNED_WABA_ONLY" | "NONE";
  pricing_summary: string;
  rate_limit_summary: string;
  default_concurrency: number;
  default_delay_ms: number;
  honest_capability_summary: string;
  limitation_notice: string;
  credential_fields: Array<{ key: string; label: string; secret: boolean; placeholder: string }>;
}

export const WA_PROVIDER_CATALOG: WaProviderCatalogSpec[] = [
  {
    provider_key: "e164_numbering_intel",
    provider_name: "Built-In E.164 Numbering + Public Website Signal",
    official_docs_url: "https://www.itu.int/rec/T-REC-E.164/",
    supports_consumer_lookup: false,
    supports_owned_business_profile: false,
    supports_profile_picture: "NONE",
    pricing_summary: "$0.00 / lookup (100% local validation)",
    rate_limit_summary: "Unlimited local validation; website checks throttled politely (max 5 conc)",
    default_concurrency: 3,
    default_delay_ms: 250,
    honest_capability_summary:
      "Validates international E.164 numbering length/prefix via libphonenumber-js, builds verified wa.me links, detects cross-source duplicates, and optionally checks public business websites for published wa.me links.",
    limitation_notice:
      "Does NOT query WhatsApp servers or confirm consumer registration. Valid E.164 numbers remain UNKNOWN until checked by a permitted confirmation provider.",
    credential_fields: [],
  },
  {
    provider_key: "meta_cloud_api",
    provider_name: "Meta WhatsApp Business Cloud API (Official Graph API)",
    official_docs_url: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    supports_consumer_lookup: false,
    supports_owned_business_profile: true,
    supports_profile_picture: "OWNED_WABA_ONLY",
    pricing_summary: "$0 for Graph profile/owned-number reads (Meta per-template conversation rates apply only if sending messages — disabled here)",
    rate_limit_summary: "Graph API Business Use Case quotas (approx. 80–1,000 req/sec depending on WABA tier)",
    default_concurrency: 2,
    default_delay_ms: 400,
    honest_capability_summary:
      "Connects directly to graph.facebook.com to inspect your own WABA phone number & official Business Profile (verified name, description, email, websites, address, profile_picture_url).",
    limitation_notice:
      "Meta deprecated On-Premises /v1/contacts (Oct 23, 2025). Cloud API does NOT provide silent pre-send registration lookup for external consumer numbers without sending an approved template message.",
    credential_fields: [
      { key: "access_token", label: "Meta Permanent Access Token", secret: true, placeholder: "EAAG..." },
      { key: "phone_number_id", label: "Phone Number ID", secret: false, placeholder: "104567890123456" },
      { key: "waba_id", label: "WhatsApp Business Account (WABA) ID", secret: false, placeholder: "109876543210987" },
      { key: "graph_version", label: "Graph API Version", secret: false, placeholder: "v21.0" },
    ],
  },
  {
    provider_key: "twilio_lookup",
    provider_name: "Twilio Lookup v2 API (Carrier & Line Type Intelligence)",
    official_docs_url: "https://www.twilio.com/docs/lookup/v2-api",
    supports_consumer_lookup: false,
    supports_owned_business_profile: false,
    supports_profile_picture: "NONE",
    pricing_summary: "Basic format lookup free; Line Type Intelligence ~$0.008 / request (paid credits only used with explicit test/run)",
    rate_limit_summary: "Up to 100 requests/sec per Twilio account defaults",
    default_concurrency: 2,
    default_delay_ms: 500,
    honest_capability_summary:
      "Queries https://lookups.twilio.com/v2/PhoneNumbers for genuine telecom validity, carrier name, and line type (mobile, landline, VoIP, toll-free).",
    limitation_notice:
      "Twilio Lookup v2 confirms telecom numbering validity & mobile/landline type ONLY; it does NOT provide a WhatsApp registration flag without sending an outbound message.",
    credential_fields: [
      { key: "account_sid", label: "Twilio Account SID", secret: false, placeholder: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" },
      { key: "auth_token", label: "Twilio Auth Token", secret: true, placeholder: "your_auth_token" },
    ],
  },
  {
    provider_key: "meta_custom_bsp",
    provider_name: "Authorized Enterprise BSP / Licensed Verification Endpoint",
    official_docs_url: "https://developers.facebook.com/docs/whatsapp/solution-providers",
    supports_consumer_lookup: true,
    supports_owned_business_profile: false,
    supports_profile_picture: "NONE",
    pricing_summary: "Per your official BSP contract",
    rate_limit_summary: "Controlled by configured batch concurrency & request delay",
    default_concurrency: 1,
    default_delay_ms: 900,
    honest_capability_summary:
      "Connects to a legally authorized enterprise BSP verification REST endpoint configured by Master Owner. Never automates WhatsApp Web or unofficial scrapers.",
    limitation_notice:
      "Requires explicit authorized endpoint URL and API key. Unofficial QR/WhatsApp-Web scraper endpoints are rejected.",
    credential_fields: [
      { key: "endpoint_url", label: "Authorized HTTPS Endpoint URL", secret: false, placeholder: "https://api.your-bsp.com/v1/whatsapp/check" },
      { key: "api_key", label: "Bearer / Header Token", secret: true, placeholder: "bsp_live_..." },
      { key: "header_name", label: "Auth Header Name (default Authorization)", secret: false, placeholder: "Authorization" },
      { key: "provider_label", label: "Provider Name", secret: false, placeholder: "Licensed BSP" },
    ],
  },
];

export function isUnsafeUrlHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (!["http:", "https:"].includes(u.protocol)) return true;
    const h = u.hostname.toLowerCase();
    if (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h === "[::1]" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function resolveProviderConfig(providerKey: WaProviderKey): Promise<{
  configured: boolean;
  isEnabled: boolean;
  healthStatus: string;
  maskedPreview: string | null;
  lastError: string | null;
  lastTestedAt: string | null;
  secrets: Record<string, string>;
}> {
  if (!isNeonConfigured()) {
    return {
      configured: providerKey === "e164_numbering_intel",
      isEnabled: providerKey === "e164_numbering_intel",
      healthStatus: providerKey === "e164_numbering_intel" ? "CONNECTED" : "NOT_CONFIGURED",
      maskedPreview: null,
      lastError: null,
      lastTestedAt: null,
      secrets: {},
    };
  }
  const sql = getNeonSql()!;
  const rows = await sql
    .query(
      `SELECT provider_key, model_name, api_key_encrypted, masked_key, is_enabled, health_status, last_error_message, last_tested_at
       FROM owner_provider_credentials
       WHERE provider_key = $1 LIMIT 1`,
      [`wa_${providerKey}`]
    )
    .catch(() => []);

  const row = rows?.[0];
  if (!row) {
    // Also fallback to workspace Meta Cloud integration_connections if already setup
    if (providerKey === "meta_cloud_api") {
      const icRows = await sql
        .query(
          `SELECT config_json, credentials_encrypted, masked_preview, status, last_error, last_tested_at, is_enabled
           FROM integration_connections
           WHERE connector_key = 'whatsapp_cloud'
           ORDER BY updated_at DESC LIMIT 1`
        )
        .catch(() => []);
      const ic = icRows?.[0];
      if (ic && ic.credentials_encrypted) {
        const dec = decryptProviderSecret(ic.credentials_encrypted);
        if (dec) {
          const cfg = ic.config_json || {};
          return {
            configured: true,
            isEnabled: Boolean(ic.is_enabled),
            healthStatus: String(ic.status || "CONFIGURED"),
            maskedPreview: ic.masked_preview || maskApiKey(dec),
            lastError: ic.last_error || null,
            lastTestedAt: ic.last_tested_at || null,
            secrets: {
              access_token: dec,
              phone_number_id: String(cfg.phone_number_id || ""),
              waba_id: String(cfg.waba_id || ""),
              graph_version: "v21.0",
            },
          };
        }
      }
    }
    return {
      configured: providerKey === "e164_numbering_intel",
      isEnabled: providerKey === "e164_numbering_intel",
      healthStatus: providerKey === "e164_numbering_intel" ? "CONNECTED" : "NOT_CONFIGURED",
      maskedPreview: null,
      lastError: null,
      lastTestedAt: null,
      secrets: {},
    };
  }

  let parsedSecrets: Record<string, string> = {};
  if (row.api_key_encrypted) {
    const raw = decryptProviderSecret(row.api_key_encrypted);
    try {
      parsedSecrets = JSON.parse(raw);
    } catch {
      parsedSecrets = {};
    }
  }
  const hasToken = Object.values(parsedSecrets).some((v) => String(v || "").trim().length > 3);
  return {
    configured: providerKey === "e164_numbering_intel" || hasToken,
    isEnabled: Boolean(row.is_enabled),
    healthStatus: String(row.health_status || (hasToken ? "CONFIGURED" : "NOT_CONFIGURED")),
    maskedPreview: row.masked_key || null,
    lastError: row.last_error_message || null,
    lastTestedAt: row.last_tested_at || null,
    secrets: parsedSecrets,
  };
}

export async function listWaProvidersStatus() {
  const results = [];
  for (const spec of WA_PROVIDER_CATALOG) {
    const cfg = await resolveProviderConfig(spec.provider_key);
    results.push({
      ...spec,
      configured: cfg.configured,
      is_enabled: cfg.isEnabled,
      health_status: cfg.healthStatus,
      masked_preview: cfg.maskedPreview,
      last_error: cfg.lastError,
      last_tested_at: cfg.lastTestedAt,
      non_secret_config: Object.fromEntries(
        spec.credential_fields
          .filter((f) => !f.secret && cfg.secrets[f.key])
          .map((f) => [f.key, cfg.secrets[f.key]])
      ),
    });
  }
  return results;
}

export async function saveWaProviderCredentials(
  providerKey: WaProviderKey,
  fields: Record<string, string>,
  isEnabled = true
) {
  const sql = getNeonSql();
  if (!sql) throw new Error("Database not configured");
  const spec = WA_PROVIDER_CATALOG.find((p) => p.provider_key === providerKey);
  if (!spec) throw new Error("Unsupported provider key");

  const existing = await resolveProviderConfig(providerKey);
  const mergedSecrets: Record<string, string> = { ...existing.secrets };
  for (const field of spec.credential_fields) {
    if (fields[field.key] !== undefined && String(fields[field.key]).trim() !== "") {
      mergedSecrets[field.key] = String(fields[field.key]).trim();
    }
  }

  if (providerKey === "meta_custom_bsp" && mergedSecrets.endpoint_url) {
    const urlStr = mergedSecrets.endpoint_url;
    if (isUnsafeUrlHost(urlStr) || !urlStr.startsWith("https://")) {
      throw new Error("Authorized BSP endpoint must be a public HTTPS URL.");
    }
    if (/whatsapp\.com|web\.whatsapp|wa-web|baileys/i.test(urlStr)) {
      throw new Error("Unofficial WhatsApp Web automation endpoints are prohibited.");
    }
  }

  const secretKeyCandidate =
    mergedSecrets.access_token || mergedSecrets.auth_token || mergedSecrets.api_key || "";
  const masked = secretKeyCandidate ? maskApiKey(secretKeyCandidate) : "Configured";
  const encrypted = encryptProviderSecret(JSON.stringify(mergedSecrets));

  await sql.query(
    `INSERT INTO owner_provider_credentials (
       provider_key, provider_name, category, model_name, env_var_name,
       api_key_encrypted, masked_key, is_enabled, health_status, priority, updated_at
     ) VALUES ($1, $2, 'WHATSAPP_VERIFY', $3, '', $4, $5, $6, 'CONFIGURED', 50, NOW())
     ON CONFLICT (provider_key) DO UPDATE SET
       provider_name = EXCLUDED.provider_name,
       model_name = EXCLUDED.model_name,
       api_key_encrypted = EXCLUDED.api_key_encrypted,
       masked_key = EXCLUDED.masked_key,
       is_enabled = EXCLUDED.is_enabled,
       health_status = 'CONFIGURED',
       updated_at = NOW()`,
    [
      `wa_${providerKey}`,
      spec.provider_name,
      mergedSecrets.graph_version || mergedSecrets.provider_label || providerKey,
      encrypted,
      masked,
      Boolean(isEnabled),
    ]
  );

  return testWaProviderHealth(providerKey);
}

export async function testWaProviderHealth(providerKey: WaProviderKey): Promise<{
  ok: boolean;
  health_status: string;
  latency_ms: number;
  message: string;
  meta_profile?: any;
}> {
  const start = Date.now();
  const cfg = await resolveProviderConfig(providerKey);
  const sql = getNeonSql();

  const updateHealth = async (status: string, errMsg: string | null) => {
    const lat = Date.now() - start;
    if (sql) {
      await sql
        .query(
          `UPDATE owner_provider_credentials
           SET health_status = $1, last_test_latency_ms = $2, last_tested_at = NOW(), last_error_message = $3, updated_at = NOW()
           WHERE provider_key = $4`,
          [status, lat, errMsg, `wa_${providerKey}`]
        )
        .catch(() => {});
    }
    return { status, lat };
  };

  if (providerKey === "e164_numbering_intel") {
    return {
      ok: true,
      health_status: "CONNECTED",
      latency_ms: Date.now() - start,
      message: "Built-in E.164 libphonenumber-js engine ready ($0/request).",
    };
  }

  if (!cfg.configured) {
    return {
      ok: false,
      health_status: "NOT_CONFIGURED",
      latency_ms: Date.now() - start,
      message: "Provider credentials are not configured.",
    };
  }

  try {
    if (providerKey === "meta_cloud_api") {
      const { access_token, phone_number_id, graph_version = "v21.0" } = cfg.secrets;
      const res = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(graph_version)}/${encodeURIComponent(
          phone_number_id
        )}?fields=verified_name,display_phone_number,quality_rating`,
        {
          headers: { Authorization: `Bearer ${access_token}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message || `Meta Graph API HTTP ${res.status}`;
        await updateHealth("ERROR", msg);
        return { ok: false, health_status: "ERROR", latency_ms: Date.now() - start, message: msg };
      }
      await updateHealth("CONNECTED", null);
      return {
        ok: true,
        health_status: "CONNECTED",
        latency_ms: Date.now() - start,
        message: `Connected to WABA phone ${data.display_phone_number || phone_number_id} (${data.verified_name || "Verified"})`,
        meta_profile: data,
      };
    }

    if (providerKey === "twilio_lookup") {
      const { account_sid, auth_token } = cfg.secrets;
      const auth = Buffer.from(`${account_sid}:${auth_token}`).toString("base64");
      // Check account resource ONLY (does not consume paid Line Type Lookup credits during connectivity test)
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account_sid)}.json`, {
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.message || `Twilio HTTP ${res.status}`;
        await updateHealth("ERROR", msg);
        return { ok: false, health_status: "ERROR", latency_ms: Date.now() - start, message: msg };
      }
      await updateHealth("CONNECTED", null);
      return {
        ok: true,
        health_status: "CONNECTED",
        latency_ms: Date.now() - start,
        message: `Twilio account ${data.friendly_name || account_sid} active (${data.status || "active"}). $0 spent during auth check.`,
      };
    }

    if (providerKey === "meta_custom_bsp") {
      const { endpoint_url } = cfg.secrets;
      if (!endpoint_url || isUnsafeUrlHost(endpoint_url)) {
        await updateHealth("ERROR", "Invalid endpoint URL");
        return { ok: false, health_status: "ERROR", latency_ms: Date.now() - start, message: "Invalid BSP endpoint URL" };
      }
      await updateHealth("CONFIGURED", null);
      return {
        ok: true,
        health_status: "CONFIGURED",
        latency_ms: Date.now() - start,
        message: "Authorized BSP configuration stored safely (test using Owner single-number mode).",
      };
    }
  } catch (err: any) {
    const msg = err?.message || "Connection test failed";
    await updateHealth("ERROR", msg);
    return { ok: false, health_status: "ERROR", latency_ms: Date.now() - start, message: msg };
  }

  return { ok: false, health_status: "ERROR", latency_ms: Date.now() - start, message: "Unknown provider" };
}

export async function inspectPublicWebsiteWhatsAppSignal(
  websiteUrl: string | null | undefined,
  normalizedDigits: string
): Promise<{
  found: boolean;
  matchingNumber: boolean;
  detectedWaLinks: string[];
  sourceUrl: string | null;
  checked: boolean;
  note: string | null;
}> {
  const raw = String(websiteUrl || "").trim();
  if (!raw) {
    return { found: false, matchingNumber: false, detectedWaLinks: [], sourceUrl: null, checked: false, note: null };
  }
  const normalizedUrl = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (isUnsafeUrlHost(normalizedUrl)) {
    return { found: false, matchingNumber: false, detectedWaLinks: [], sourceUrl: null, checked: false, note: "Skipped unsafe/private host" };
  }

  try {
    const res = await fetch(normalizedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; UsmanAIGTM-ContactChecker/1.0)",
        Accept: "text/html,application/xhtml+xml",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      return {
        found: false,
        matchingNumber: false,
        detectedWaLinks: [],
        sourceUrl: normalizedUrl,
        checked: true,
        note: `Website returned HTTP ${res.status}`,
      };
    }
    const html = (await res.text()).slice(0, 220000);
    const links = new Set<string>();
    const matches = html.match(/https?:\/\/(?:wa\.me|api\.whatsapp\.com\/send)[^\s"'<>)]{1,140}/gi) || [];
    for (const m of matches) {
      links.add(m.trim());
    }
    const linkArr = Array.from(links).slice(0, 8);
    const matching = linkArr.some((l) => {
      const d = l.replace(/\D/g, "");
      return d.includes(normalizedDigits) || normalizedDigits.endsWith(d.slice(-9));
    });
    return {
      found: linkArr.length > 0,
      matchingNumber: matching,
      detectedWaLinks: linkArr,
      sourceUrl: res.url || normalizedUrl,
      checked: true,
      note: linkArr.length > 0
        ? matching
          ? "Official website publishes matching wa.me link (contact signal only; provider confirmation still required)."
          : "Official website links to a different WhatsApp URL."
        : "No public wa.me badge detected on website homepage.",
    };
  } catch (err: any) {
    return {
      found: false,
      matchingNumber: false,
      detectedWaLinks: [],
      sourceUrl: normalizedUrl,
      checked: false,
      note: err?.name === "TimeoutError" ? "Website request timed out" : "Website unreachable",
    };
  }
}

export interface WaVerificationExecutionOutput {
  normalized: NormalizedPhoneResult;
  whatsapp_status: WaVerificationStatus;
  verification_method: string;
  verification_provider: WaProviderKey;
  confidence_classification: string;
  provider_reference: string | null;
  error_details: string | null;
  verified_at: string;
  business_profile: {
    display_name: string | null;
    description: string | null;
    category: string | null;
    website: string | null;
    email: string | null;
    address: string | null;
    profile_picture_url: string | null;
    profile_picture_status: string;
    profile_source: string | null;
    profile_retrieved_at: string | null;
  };
  evidence_json: Record<string, any>;
}

const DEFAULT_NO_PIC_MSG = "Profile Picture Not Available Through Authorized Sources.";

export async function executeWhatsAppSingleVerification(params: {
  rawPhone: string;
  explicitCountry?: string | null;
  providerKey?: WaProviderKey;
  website?: string | null;
  checkWebsiteSignal?: boolean;
}): Promise<WaVerificationExecutionOutput> {
  const providerKey: WaProviderKey = params.providerKey || "e164_numbering_intel";
  const nowIso = new Date().toISOString();
  const normalized = normalizePhoneNumberStrict(params.rawPhone, params.explicitCountry);

  const emptyProfile = {
    display_name: null,
    description: null,
    category: null,
    website: null,
    email: null,
    address: null,
    profile_picture_url: null,
    profile_picture_status: DEFAULT_NO_PIC_MSG,
    profile_source: null,
    profile_retrieved_at: null,
  };

  if (!normalized.valid || !normalized.normalizedE164 || !normalized.phoneDigits) {
    return {
      normalized,
      whatsapp_status: "INVALID_NUMBER",
      verification_method: "E.164 Numbering Validation (libphonenumber-js)",
      verification_provider: providerKey,
      confidence_classification: "NUMBERING_INVALID",
      provider_reference: null,
      error_details: normalized.error || "Invalid or ambiguous phone number format",
      verified_at: nowIso,
      business_profile: emptyProfile,
      evidence_json: {
        stage: "E164_VALIDATION",
        ambiguous: normalized.ambiguous,
        error: normalized.error,
      },
    };
  }

  // Optional non-intrusive public website wa.me signal check
  const websiteSignal =
    params.checkWebsiteSignal && params.website
      ? await inspectPublicWebsiteWhatsAppSignal(params.website, normalized.phoneDigits)
      : null;

  if (providerKey === "e164_numbering_intel") {
    return {
      normalized,
      whatsapp_status: "UNKNOWN",
      verification_method: websiteSignal?.found
        ? "E.164 Validated + Public Website Signal"
        : "E.164 Numbering Validation Only",
      verification_provider: "e164_numbering_intel",
      confidence_classification: websiteSignal?.matchingNumber
        ? "PUBLIC_WEBSITE_WA_SIGNAL"
        : "TELECOM_VALID_WA_UNVERIFIED",
      provider_reference: null,
      error_details:
        "WhatsApp account registration cannot be verified silently via built-in E.164 validation alone; official Meta Cloud API requires an outbound message webhook.",
      verified_at: nowIso,
      business_profile: emptyProfile,
      evidence_json: {
        e164: normalized.normalizedE164,
        country_iso: normalized.countryIso,
        calling_code: normalized.countryCallingCode,
        website_signal: websiteSignal,
      },
    };
  }

  const cfg = await resolveProviderConfig(providerKey);
  if (!cfg.configured) {
    return {
      normalized,
      whatsapp_status: "VERIFICATION_FAILED",
      verification_method: providerKey,
      verification_provider: providerKey,
      confidence_classification: "PROVIDER_ERROR",
      provider_reference: null,
      error_details: `${providerKey} credentials are not configured in Owner Provider Settings.`,
      verified_at: nowIso,
      business_profile: emptyProfile,
      evidence_json: { stage: "PROVIDER_CONFIG_MISSING", website_signal: websiteSignal },
    };
  }

  // 1. Official Meta WhatsApp Business Cloud API
  if (providerKey === "meta_cloud_api") {
    const { access_token, phone_number_id, graph_version = "v21.0" } = cfg.secrets;
    try {
      const numRes = await fetch(
        `https://graph.facebook.com/${encodeURIComponent(graph_version)}/${encodeURIComponent(
          phone_number_id
        )}?fields=verified_name,display_phone_number,quality_rating`,
        {
          headers: { Authorization: `Bearer ${access_token}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      const numData = await numRes.json().catch(() => ({}));
      if (!numRes.ok) {
        return {
          normalized,
          whatsapp_status: "VERIFICATION_FAILED",
          verification_method: "Meta Cloud API Graph Check",
          verification_provider: "meta_cloud_api",
          confidence_classification: "PROVIDER_ERROR",
          provider_reference: null,
          error_details: numData?.error?.message || `Meta Graph API HTTP ${numRes.status}`,
          verified_at: nowIso,
          business_profile: emptyProfile,
          evidence_json: { meta_error: numData?.error || null, website_signal: websiteSignal },
        };
      }

      const ownedDigits = String(numData.display_phone_number || "").replace(/\D/g, "");
      if (ownedDigits && ownedDigits === normalized.phoneDigits) {
        // Owned WABA number! Retrieve genuine official whatsapp_business_profile!
        const profRes = await fetch(
          `https://graph.facebook.com/${encodeURIComponent(graph_version)}/${encodeURIComponent(
            phone_number_id
          )}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`,
          {
            headers: { Authorization: `Bearer ${access_token}` },
            signal: AbortSignal.timeout(8000),
          }
        );
        const profJson = await profRes.json().catch(() => ({}));
        const bp = profJson?.data?.[0] || {};
        const picUrl = typeof bp.profile_picture_url === "string" && bp.profile_picture_url.startsWith("http")
          ? bp.profile_picture_url
          : null;

        return {
          normalized,
          whatsapp_status: "WHATSAPP_AVAILABLE",
          verification_method: "Meta Cloud API Owned WABA Verification",
          verification_provider: "meta_cloud_api",
          confidence_classification: "CONFIRMED_BY_PROVIDER",
          provider_reference: String(numData.id || phone_number_id),
          error_details: null,
          verified_at: nowIso,
          business_profile: {
            display_name: numData.verified_name || null,
            description: bp.description || bp.about || null,
            category: bp.vertical || null,
            website: Array.isArray(bp.websites) ? bp.websites[0] || null : null,
            email: bp.email || null,
            address: bp.address || null,
            profile_picture_url: picUrl,
            profile_picture_status: picUrl ? "Authorized Meta Graph URL" : DEFAULT_NO_PIC_MSG,
            profile_source: "Meta Graph API whatsapp_business_profile",
            profile_retrieved_at: nowIso,
          },
          evidence_json: {
            owned_waba_match: true,
            quality_rating: numData.quality_rating || null,
            websites: bp.websites || [],
            website_signal: websiteSignal,
          },
        };
      }

      // External third-party number: Cloud API prohibits silent consumer directory lookup without sending messages
      return {
        normalized,
        whatsapp_status: "UNKNOWN",
        verification_method: "Meta Cloud API (Silent Lookup Unavailable for External Numbers)",
        verification_provider: "meta_cloud_api",
        confidence_classification: websiteSignal?.matchingNumber
          ? "PUBLIC_WEBSITE_WA_SIGNAL"
          : "TELECOM_VALID_WA_UNVERIFIED",
        provider_reference: `waba_connected:${phone_number_id}`,
        error_details:
          "Meta Cloud API verified your WABA connection, but Meta does not permit silent third-party consumer registration checks without sending a paid template message.",
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: {
          owned_waba_match: false,
          connected_waba_number: numData.display_phone_number || null,
          website_signal: websiteSignal,
        },
      };
    } catch (err: any) {
      return {
        normalized,
        whatsapp_status: "VERIFICATION_FAILED",
        verification_method: "Meta Cloud API Graph Check",
        verification_provider: "meta_cloud_api",
        confidence_classification: "PROVIDER_ERROR",
        provider_reference: null,
        error_details: err?.message || "Meta Graph API request failed",
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: { exception: err?.message || "network_error", website_signal: websiteSignal },
      };
    }
  }

  // 2. Twilio Lookup v2 (Telecom Line Type & Validity)
  if (providerKey === "twilio_lookup") {
    const { account_sid, auth_token } = cfg.secrets;
    try {
      const auth = Buffer.from(`${account_sid}:${auth_token}`).toString("base64");
      const res = await fetch(
        `https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(
          normalized.normalizedE164
        )}?Fields=line_type_intelligence`,
        {
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(9000),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          normalized,
          whatsapp_status: "VERIFICATION_FAILED",
          verification_method: "Twilio Lookup v2",
          verification_provider: "twilio_lookup",
          confidence_classification: "PROVIDER_ERROR",
          provider_reference: null,
          error_details: data?.message || `Twilio Lookup HTTP ${res.status}`,
          verified_at: nowIso,
          business_profile: emptyProfile,
          evidence_json: { twilio_error: data, website_signal: websiteSignal },
        };
      }

      const lineIntel = data.line_type_intelligence || {};
      const isTelecomValid = data.valid !== false;
      if (!isTelecomValid) {
        return {
          normalized,
          whatsapp_status: "INVALID_NUMBER",
          verification_method: "Twilio Lookup v2",
          verification_provider: "twilio_lookup",
          confidence_classification: "NUMBERING_INVALID",
          provider_reference: data.phone_number || normalized.normalizedE164,
          error_details:
            Array.isArray(data.validation_errors) && data.validation_errors.length
              ? `Twilio validation errors: ${data.validation_errors.join(", ")}`
              : "Twilio Lookup marked phone number invalid",
          verified_at: nowIso,
          business_profile: emptyProfile,
          evidence_json: { twilio: data, website_signal: websiteSignal },
        };
      }

      return {
        normalized,
        whatsapp_status: "UNKNOWN",
        verification_method: `Twilio Lookup v2 (${lineIntel.type || "valid line"})`,
        verification_provider: "twilio_lookup",
        confidence_classification: websiteSignal?.matchingNumber
          ? "PUBLIC_WEBSITE_WA_SIGNAL"
          : "TELECOM_VALID_WA_UNVERIFIED",
        provider_reference: data.phone_number || normalized.normalizedE164,
        error_details: `Telecom valid (${lineIntel.type || "unknown type"}, carrier: ${
          lineIntel.carrier_name || "unknown"
        }). Twilio Lookup v2 does not inspect WhatsApp registration without outbound messaging.`,
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: {
          twilio_valid: true,
          calling_country_code: data.calling_country_code,
          country_code: data.country_code,
          line_type: lineIntel.type || null,
          carrier_name: lineIntel.carrier_name || null,
          mobile_country_code: lineIntel.mobile_country_code || null,
          website_signal: websiteSignal,
        },
      };
    } catch (err: any) {
      return {
        normalized,
        whatsapp_status: "VERIFICATION_FAILED",
        verification_method: "Twilio Lookup v2",
        verification_provider: "twilio_lookup",
        confidence_classification: "PROVIDER_ERROR",
        provider_reference: null,
        error_details: err?.message || "Twilio Lookup failed",
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: { exception: err?.message || "network_error", website_signal: websiteSignal },
      };
    }
  }

  // 3. Authorized Official BSP REST Adapter
  if (providerKey === "meta_custom_bsp") {
    const { endpoint_url, api_key, header_name = "Authorization", provider_label = "Authorized BSP" } = cfg.secrets;
    try {
      const authVal =
        header_name.toLowerCase() === "authorization" && !/^bearer\s+/i.test(api_key)
          ? `Bearer ${api_key}`
          : api_key;
      const res = await fetch(endpoint_url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [header_name]: authVal,
        },
        body: JSON.stringify({ phone_number: normalized.normalizedE164 }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          normalized,
          whatsapp_status: "VERIFICATION_FAILED",
          verification_method: provider_label,
          verification_provider: "meta_custom_bsp",
          confidence_classification: "PROVIDER_ERROR",
          provider_reference: null,
          error_details: data?.message || data?.error || `BSP HTTP ${res.status}`,
          verified_at: nowIso,
          business_profile: emptyProfile,
          evidence_json: { bsp_error: data, website_signal: websiteSignal },
        };
      }

      const flag = data.whatsapp_registered ?? data.registered ?? data.exists;
      if (flag === true) {
        const bp = data.business_profile || {};
        const pic = typeof bp.profile_picture_url === "string" && bp.profile_picture_url.startsWith("http")
          ? bp.profile_picture_url
          : null;
        return {
          normalized,
          whatsapp_status: "WHATSAPP_AVAILABLE",
          verification_method: provider_label,
          verification_provider: "meta_custom_bsp",
          confidence_classification: "CONFIRMED_BY_PROVIDER",
          provider_reference: String(data.request_id || data.wa_id || normalized.phoneDigits),
          error_details: null,
          verified_at: nowIso,
          business_profile: {
            display_name: bp.display_name || null,
            description: bp.description || null,
            category: bp.category || null,
            website: bp.website || null,
            email: bp.email || null,
            address: bp.address || null,
            profile_picture_url: pic,
            profile_picture_status: pic ? `Authorized BSP Reference (${provider_label})` : DEFAULT_NO_PIC_MSG,
            profile_source: pic ? provider_label : null,
            profile_retrieved_at: pic ? nowIso : null,
          },
          evidence_json: { bsp_response: data, website_signal: websiteSignal },
        };
      }
      if (flag === false) {
        return {
          normalized,
          whatsapp_status: "WHATSAPP_NOT_AVAILABLE",
          verification_method: provider_label,
          verification_provider: "meta_custom_bsp",
          confidence_classification: "CONFIRMED_BY_PROVIDER",
          provider_reference: String(data.request_id || normalized.phoneDigits),
          error_details: "Provider explicitly confirmed number is not registered on WhatsApp.",
          verified_at: nowIso,
          business_profile: emptyProfile,
          evidence_json: { bsp_response: data, website_signal: websiteSignal },
        };
      }

      return {
        normalized,
        whatsapp_status: "UNKNOWN",
        verification_method: provider_label,
        verification_provider: "meta_custom_bsp",
        confidence_classification: "TELECOM_VALID_WA_UNVERIFIED",
        provider_reference: data.request_id ? String(data.request_id) : null,
        error_details: "Authorized BSP response was inconclusive (registered field missing/null).",
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: { bsp_response: data, website_signal: websiteSignal },
      };
    } catch (err: any) {
      return {
        normalized,
        whatsapp_status: "VERIFICATION_FAILED",
        verification_method: provider_label,
        verification_provider: "meta_custom_bsp",
        confidence_classification: "PROVIDER_ERROR",
        provider_reference: null,
        error_details: err?.message || "BSP endpoint error",
        verified_at: nowIso,
        business_profile: emptyProfile,
        evidence_json: { exception: err?.message || "network_error", website_signal: websiteSignal },
      };
    }
  }

  return {
    normalized,
    whatsapp_status: "UNKNOWN",
    verification_method: "Unclassified",
    verification_provider: providerKey,
    confidence_classification: "TELECOM_VALID_WA_UNVERIFIED",
    provider_reference: null,
    error_details: "Unsupported verification provider selected",
    verified_at: nowIso,
    business_profile: emptyProfile,
    evidence_json: {},
  };
}
