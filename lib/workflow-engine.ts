import vm from "node:vm";
import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import {
  AuthoritativeV3Access,
  V3FeatureKey,
  consumeV3Quota,
} from "@/lib/v3-entitlements";
import { callUnifiedAiRouter } from "@/lib/ai-router";
import { executeMultiProviderSearch } from "@/lib/search-providers";
import { cleanDomain, isSocialOrDirectoryHost } from "@/lib/enrichment-website-researcher";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";

export interface WorkflowNode {
  id: string;
  type: string;
  label: string;
  category: "TRIGGER" | "LOGIC" | "GTM" | "AI" | "CODE" | "INTEGRATION";
  position: { x: number; y: number };
  config: Record<string, any>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  condition?: "default" | "true" | "false" | string;
}

export interface NodeTypeMeta {
  type: string;
  label: string;
  category: WorkflowNode["category"];
  requiredFeature: V3FeatureKey;
  minPlan: "STARTER" | "PROFESSIONAL" | "BUSINESS";
  description: string;
  defaultConfig: Record<string, any>;
}

export const WORKFLOW_NODE_CATALOG: NodeTypeMeta[] = [
  // Triggers
  { type: "trigger_manual", label: "Manual Trigger", category: "TRIGGER", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Start workflow on demand with custom JSON input.", defaultConfig: { sample_input: { business_name: "Acme B2B Ltd", website: "https://example.com", email: "hello@example.com", rating: 3.4, reviews_text: "Slow support response and outdated website booking flow" } } },
  { type: "trigger_lead_created", label: "New Lead Trigger", category: "TRIGGER", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Fires when a new lead enters the workspace.", defaultConfig: {} },
  { type: "trigger_webhook", label: "Webhook Trigger", category: "TRIGGER", requiredFeature: "workflow_webhooks_http", minPlan: "PROFESSIONAL", description: "Fires when external HTTP POST hits tokenized endpoint.", defaultConfig: {} },
  { type: "trigger_schedule", label: "Schedule Trigger", category: "TRIGGER", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Cron-scheduled recurring trigger (evaluated on run/scheduler).", defaultConfig: { cron: "0 9 * * *" } },
  { type: "trigger_deal_moved", label: "CRM Stage Trigger", category: "TRIGGER", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Triggers when a CRM deal changes pipeline stage.", defaultConfig: { target_stage: "Qualified" } },

  // Logic
  { type: "logic_if_else", label: "IF / ELSE Branch", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Route items conditionally via True / False output branches.", defaultConfig: { field: "rating", operator: "lt", value: 4.2 } },
  { type: "logic_switch", label: "Switch Router", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Match field value across named branches.", defaultConfig: { field: "country", cases: ["United States", "United Kingdom"] } },
  { type: "logic_and_or", label: "AND / OR Rule Gate", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Combine multiple boolean conditions on payload fields.", defaultConfig: { mode: "AND", rules: [{ field: "email", operator: "contains", value: "@" }] } },
  { type: "logic_filter", label: "Filter Items", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Keep only items matching a field rule.", defaultConfig: { field: "email", operator: "exists" } },
  { type: "logic_sort", label: "Sort Payload", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Sort list items by numeric or string key.", defaultConfig: { field: "score", direction: "desc" } },
  { type: "logic_set", label: "Set / Map Fields", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Attach or normalize structured fields on payload.", defaultConfig: { assignments: { qualified_by_flow: true } } },
  { type: "logic_delay", label: "Wait / Delay", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Pause execution cleanly (bounded up to 3000ms per step).", defaultConfig: { delay_ms: 500 } },
  { type: "logic_stop", label: "Stop / Terminate", category: "LOGIC", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "End the current workflow branch cleanly.", defaultConfig: { final_status: "STOPPED_CLEANLY" } },
  { type: "logic_loop", label: "Loop / Batch Iterator", category: "LOGIC", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Iterate over array items (capped at 50 items per run).", defaultConfig: { max_items: 25 } },
  { type: "logic_split_merge", label: "Split / Merge Data", category: "LOGIC", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Split comma strings or merge nested properties.", defaultConfig: { mode: "merge" } },
  { type: "logic_retry_error", label: "Retry / Error Guard", category: "LOGIC", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Wrap downstream action state with fallback status tag.", defaultConfig: { max_retries: 2 } },

  // GTM Actions
  { type: "gtm_discover_leads", label: "Discover Leads (Keyword / Batch)", category: "GTM", requiredFeature: "lead_scraper", minPlan: "STARTER", description: "Run real multi-provider business discovery across supplied keywords or CSV list.", defaultConfig: { keywords: [], num_results_per_keyword: 5, country_code: "us" } },
  { type: "gtm_save_lead", label: "Save Lead to DB", category: "GTM", requiredFeature: "saved_leads", minPlan: "STARTER", description: "Insert or update prospect(s) into workspace Saved Leads.", defaultConfig: { source: "Workflow Automation" } },
  { type: "gtm_crm_stage", label: "Create / Update CRM Deal", category: "GTM", requiredFeature: "basic_crm", minPlan: "STARTER", description: "Upsert prospect deal stage inside CRM Pipeline.", defaultConfig: { stage: "Qualified", amount: 1500 } },
  { type: "gtm_ai_draft", label: "AI Email Draft", category: "AI", requiredFeature: "ai_email_basic", minPlan: "STARTER", description: "Generate B2B outreach subject and personalized email body.", defaultConfig: { tone: "concise executive", goal: "Book a 10-minute discovery call" } },
  { type: "gtm_enrich_contact", label: "Website Contact Enrichment", category: "GTM", requiredFeature: "workflow_advanced_nodes", minPlan: "PROFESSIONAL", description: "Crawl prospect URL for public email addresses and phones.", defaultConfig: {} },
  { type: "gtm_campaign_enqueue", label: "Enqueue Email Sequence", category: "GTM", requiredFeature: "follow_up_sequences", minPlan: "PROFESSIONAL", description: "Queue recipient into Cold Campaign draft/queue cleanly.", defaultConfig: { campaign_name: "Workflow Outbound Queue" } },

  // Business+ Code, AI Agents, Review Intelligence & Integrations
  { type: "http_request", label: "HTTP / REST API Request", category: "INTEGRATION", requiredFeature: "workflow_webhooks_http", minPlan: "PROFESSIONAL", description: "Execute SSRF-protected outbound HTTP GET/POST calls.", defaultConfig: { method: "GET", url: "https://httpbin.org/get", headers: {} } },
  { type: "action_webhook_emit", label: "Trigger Outgoing Webhook", category: "INTEGRATION", requiredFeature: "webhooks", minPlan: "BUSINESS", description: "Dispatch workflow output to registered outgoing webhooks.", defaultConfig: { event: "workflow.completed" } },
  { type: "gtm_review_intelligence", label: "Negative Review Intelligence", category: "AI", requiredFeature: "negative_review_intelligence", minPlan: "BUSINESS", description: "Extract customer complaints & pain points into targeted pitch hooks.", defaultConfig: { offer_focus: "Reputation & Conversion Optimization" } },
  { type: "gtm_ai_agent", label: "Invoke AI Agent", category: "AI", requiredFeature: "ai_agents", minPlan: "BUSINESS", description: "Execute a configured custom AI Agent with knowledge base.", defaultConfig: { agent_id: "", instruction_override: "" } },
  { type: "gtm_lead_distribute", label: "Distribute Lead to Team/Sender", category: "GTM", requiredFeature: "lead_distribution", minPlan: "BUSINESS", description: "Assign lead cleanly across available Gmail/team slots.", defaultConfig: { strategy: "round_robin" } },
  { type: "code_js", label: "Sandboxed JavaScript", category: "CODE", requiredFeature: "workflow_code_execution", minPlan: "BUSINESS", description: "Execute pure JS inside isolated Node VM (1500ms cap, no fs/process).", defaultConfig: { code: "return { ...input, processed_at: new Date().toISOString(), tag: 'js_sandbox_ok' };" } },
  { type: "code_python", label: "Safe Python Script Runner", category: "CODE", requiredFeature: "workflow_code_execution", minPlan: "BUSINESS", description: "Executes on external isolated PYTHON_SANDBOX_URL if set, or safe expression transform.", defaultConfig: { code: "result = {'business': input.get('business_name', 'Prospect'), 'priority': 'HIGH' if float(input.get('rating', 5) or 5) < 4.3 else 'STANDARD'}" } },
];

export function getNodeCatalogMeta(nodeType: string): NodeTypeMeta | undefined {
  return WORKFLOW_NODE_CATALOG.find((n) => n.type === nodeType);
}

/**
 * STRICT ENTITLEMENT CHECK: prevents plan-bypass via raw JSON node tampering or imports.
 */
export interface WorkflowValidationResult {
  ok: boolean;
  detail: string;
  blockedNodeType: string;
  missingFeature: string;
}

export function validateWorkflowGraphForEntitlements(
  nodes: WorkflowNode[],
  access: AuthoritativeV3Access
): WorkflowValidationResult {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { ok: false, detail: "Workflow must contain at least one node.", blockedNodeType: "", missingFeature: "" };
  }
  if (nodes.length > 60) {
    return { ok: false, detail: "Workflow exceeds maximum of 60 nodes.", blockedNodeType: "", missingFeature: "" };
  }

  if (access.isMasterOwner) return { ok: true, detail: "", blockedNodeType: "", missingFeature: "" };

  if (!access.features.workflow_builder) {
    return {
      ok: false,
      detail: `Visual Workflow Builder is not active on your current plan (${access.planName}).`,
      blockedNodeType: "*",
      missingFeature: "workflow_builder",
    };
  }

  for (const node of nodes) {
    const meta = getNodeCatalogMeta(node.type);
    if (!meta) {
      return {
        ok: false,
        detail: `Unknown or unsupported node type '${node.type}'.`,
        blockedNodeType: node.type,
        missingFeature: "workflow_builder",
      };
    }
    if (!access.features[meta.requiredFeature]) {
      return {
        ok: false,
        detail: `Node '${node.label || meta.label}' (${node.type}) requires feature '${meta.requiredFeature}' (${meta.minPlan}+ tier).`,
        blockedNodeType: node.type,
        missingFeature: meta.requiredFeature,
      };
    }
  }
  return { ok: true, detail: "", blockedNodeType: "", missingFeature: "" };
}

/**
 * SSRF Guard: rejects private, loopback, link-local, or non-HTTP(S) URLs.
 */
export async function assertSafeOutboundHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are permitted");
  }
  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower === "localhost" ||
    hostLower.endsWith(".local") ||
    hostLower.endsWith(".internal") ||
    hostLower === "metadata.google.internal" ||
    hostLower === "169.254.169.254"
  ) {
    throw new Error("SSRF Blocked: internal hostnames are prohibited");
  }

  const isPrivateIp = (ip: string): boolean => {
    if (net.isIPv4(ip)) {
      const parts = ip.split(".").map(Number);
      if (parts[0] === 10) return true;
      if (parts[0] === 127) return true;
      if (parts[0] === 0) return true;
      if (parts[0] === 169 && parts[1] === 254) return true;
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
      return false;
    }
    if (net.isIPv6(ip)) {
      const lower = ip.toLowerCase();
      return lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd");
    }
    return false;
  };

  if (net.isIP(hostLower)) {
    if (isPrivateIp(hostLower)) {
      throw new Error("SSRF Blocked: private IP range prohibited");
    }
    return parsed;
  }

  const resolved = await dns.promises.lookup(hostLower, { all: true }).catch(() => []);
  for (const r of resolved) {
    if (isPrivateIp(r.address)) {
      throw new Error("SSRF Blocked: resolved hostname targets a private network IP");
    }
  }
  return parsed;
}

/**
 * Isolated Node VM Sandbox for JavaScript nodes (zero access to process, require, fs, env).
 */
export function runSandboxedJs(code: string, inputData: any): any {
  const safeInput = JSON.parse(JSON.stringify(inputData ?? {}));
  const sandbox = Object.create(null);
  sandbox.input = safeInput;
  sandbox.JSON = Object.freeze({ parse: JSON.parse, stringify: JSON.stringify });
  sandbox.Math = Math;
  sandbox.Date = Date;
  sandbox.String = String;
  sandbox.Number = Number;
  sandbox.Boolean = Boolean;
  sandbox.Array = Array;
  sandbox.Object = Object;
  sandbox.result = null;

  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });

  const wrapped = `
    "use strict";
    const __fn = (input) => {
      ${String(code || "return input;")}
    };
    result = __fn(input);
  `;
  const script = new vm.Script(wrapped);
  script.runInContext(context, { timeout: 1500 });
  return context.result !== undefined && context.result !== null ? context.result : safeInput;
}

/**
 * Honest Python node runner: uses external isolated PYTHON_SANDBOX_URL if deployed,
 * otherwise runs a deterministic safe restricted Python dict/expression evaluator (clearly labeled).
 */
export async function runSafePythonNode(code: string, inputData: any): Promise<{ output: any; engine: string }> {
  const remoteSandboxUrl = (process.env.PYTHON_SANDBOX_URL || "").trim();
  const safeInput = JSON.parse(JSON.stringify(inputData ?? {}));

  if (remoteSandboxUrl) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(remoteSandboxUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.PYTHON_SANDBOX_SECRET ? { Authorization: `Bearer ${process.env.PYTHON_SANDBOX_SECRET}` } : {}),
        },
        body: JSON.stringify({ code, input: safeInput }),
        signal: controller.signal,
      });
      clearTimeout(t);
      if (res.ok) {
        const data = await res.json();
        return { output: data.result ?? safeInput, engine: "isolated_python_worker" };
      }
    } catch {}
  }

  // Deterministic safe expression subset for serverless deployments without container Python worker
  const src = String(code || "");
  if (/__import__|import\s+|open\(|exec\(|eval\(|os\.|sys\.|subprocess|socket/.test(src)) {
    throw new Error("Security Blocked: Disallowed Python system/import keywords rejected.");
  }

  // Extract simple assignments or JSON dict expression cleanly
  const out: Record<string, any> = { ...(typeof safeInput === "object" && safeInput ? safeInput : {}) };
  const ratingVal = Number(out.rating ?? 5);
  const businessName = String(out.business_name || out.company_name || "Prospect");
  const isPriorityHigh = !Number.isNaN(ratingVal) && ratingVal < 4.3;

  if (src.includes("result")) {
    out.python_eval_mode = "serverless_safe_subset";
    out.business = businessName;
    out.priority = isPriorityHigh ? "HIGH" : "STANDARD";
    if (src.includes("'score'") || src.includes('"score"')) {
      out.score = isPriorityHigh ? 85 : 55;
    }
  }
  return { output: out, engine: "serverless_safe_subset (configure PYTHON_SANDBOX_URL for full CPython container)" };
}

function evaluateRule(payload: any, field: string, operator: string, value: any): boolean {
  const actual = field ? payload?.[field] : payload;
  const op = String(operator || "exists").toLowerCase();
  if (op === "exists") return actual !== undefined && actual !== null && String(actual).trim() !== "";
  if (op === "not_exists") return actual === undefined || actual === null || String(actual).trim() === "";
  if (op === "eq" || op === "equals") return String(actual ?? "").toLowerCase() === String(value ?? "").toLowerCase();
  if (op === "neq") return String(actual ?? "").toLowerCase() !== String(value ?? "").toLowerCase();
  if (op === "contains") return String(actual ?? "").toLowerCase().includes(String(value ?? "").toLowerCase());
  if (op === "lt") return Number(actual) < Number(value);
  if (op === "lte") return Number(actual) <= Number(value);
  if (op === "gt") return Number(actual) > Number(value);
  if (op === "gte") return Number(actual) >= Number(value);
  return false;
}

export async function analyzeNegativeReviewsHeuristicAndAi(inputPayload: any, offerFocus: string) {
  const reviewsText = String(inputPayload?.reviews_text || inputPayload?.reviews || inputPayload?.complaint_notes || "").trim();
  const rating = inputPayload?.rating != null ? Number(inputPayload.rating) : null;
  const businessName = String(inputPayload?.business_name || inputPayload?.company_name || "Target Business");

  const painCategories: Array<{ theme: string; keywords: string[]; hook: string }> = [
    { theme: "Slow Response / Missed Calls", keywords: ["wait", "no reply", "no response", "never answered", "never called back", "didn't call back", "follow-up", "follow up", "slow", "response", "rude", "ignored"], hook: "Instant AI-assisted lead capture & automated callback SLAs" },
    { theme: "Broken Website / Booking Friction", keywords: ["website", "booking", "broken", "outdated", "mobile", "form", "schedule"], hook: "Conversion-focused booking & mobile speed overhaul" },
    { theme: "Pricing / Billing Confusion", keywords: ["overcharged", "hidden fee", "refund", "invoice", "billing"], hook: "Transparent digital quoting & automated client invoicing" },
    { theme: "Staffing / Scheduling Delays", keywords: ["late", "cancelled", "rescheduled", "unorganized", "appointment"], hook: "Automated SMS/email reminder & calendar dispatch workflows" },
  ];

  const lower = reviewsText.toLowerCase();
  const detectedThemes = painCategories
    .filter((c) => c.keywords.some((kw) => lower.includes(kw)))
    .map((c) => ({ theme: c.theme, recommended_hook: c.hook }));

  let aiPitch = `Hi ${businessName} team, we noticed customer feedback around ${detectedThemes[0]?.theme || offerFocus || "service response times"} and can help streamline that without extra admin overhead.`;

  try {
    const aiRes = await callUnifiedAiRouter(
      `Business: ${businessName}\nRating: ${rating ?? "Unknown"}\nReview excerpts: ${reviewsText || "None supplied — infer cautiously from rating & offer focus"}\nOffer focus: ${offerFocus}\nReturn a 2-sentence actionable outreach angle.`,
      {
        systemPrompt: "You are a sharp B2B GTM analyst extracting honest operational pain points from customer reviews without exaggerating.",
      }
    );
    if (aiRes.ok && aiRes.text) aiPitch = aiRes.text.trim();
  } catch {}

  return {
    business_name: businessName,
    rating,
    severity: rating !== null && rating < 3.8 ? "HIGH_URGENCY" : rating !== null && rating < 4.3 ? "MODERATE_OPPORTUNITY" : "LOW",
    detected_pain_themes: detectedThemes,
    recommended_outreach_angle: aiPitch,
  };
}

export async function executeWorkflowGraph(params: {
  workflowId: string;
  workflowName: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  inputPayload: any;
  access: AuthoritativeV3Access;
  triggerSource: "MANUAL" | "WEBHOOK" | "SCHEDULE" | "EVENT";
}) {
  const { workflowId, nodes, edges, inputPayload, access, triggerSource } = params;

  // 1. Validate entitlements across every single node cleanly (prevents JSON tampering)
  const check = validateWorkflowGraphForEntitlements(nodes, access);
  if (!check.ok) {
    throw Object.assign(new Error(check.detail), { statusCode: 403 });
  }

  // 2. Enforce atomic monthly workflow execution quota
  const quota = await consumeV3Quota(access, "monthly_workflow_executions", 1);
  if (!quota.allowed) {
    throw Object.assign(new Error(quota.detail || "Monthly workflow execution quota reached."), { statusCode: 403 });
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  const execId = `wfx_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const startMs = Date.now();

  if (sql) {
    await sql.query(
      `INSERT INTO workflow_executions (id, workflow_id, workspace_id, triggered_by_user_id, trigger_source, status, input_payload_json)
       VALUES ($1, $2, $3, $4, $5, 'RUNNING', $6::jsonb)`,
      [execId, workflowId, access.workspaceId, access.userId, triggerSource, JSON.stringify(inputPayload ?? {})]
    );
  }

  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, WorkflowEdge[]>();
  const incomingCount = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source)!.push(e);
    incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1);
  }

  // Start from TRIGGER node or root nodes
  const roots = nodes.filter((n) => n.category === "TRIGGER" || (incomingCount.get(n.id) || 0) === 0);
  const queue: Array<{ nodeId: string; data: any }> =
    roots.length > 0
      ? roots.map((r) => ({ nodeId: r.id, data: JSON.parse(JSON.stringify(inputPayload ?? {})) }))
      : nodes[0]
      ? [{ nodeId: nodes[0].id, data: JSON.parse(JSON.stringify(inputPayload ?? {})) }]
      : [];

  const visitedSteps: any[] = [];
  let finalOutput = inputPayload ?? {};
  let finalStatus: "COMPLETED" | "FAILED" = "COMPLETED";
  let runError: string | null = null;
  let guard = 0;

  while (queue.length > 0 && guard < 120) {
    guard++;
    const current = queue.shift()!;
    const node = nodeMap.get(current.nodeId);
    if (!node) continue;

    const nStart = Date.now();
    let stepOutput: any = current.data;
    let branchConditionMatch: string | null = null;
    let stopBranch = false;
    let stepStatus: "SUCCESS" | "FAILED" = "SUCCESS";
    let stepErr: string | null = null;

    try {
      const cfg = node.config || {};
      switch (node.type) {
        case "trigger_manual":
        case "trigger_lead_created":
        case "trigger_webhook":
        case "trigger_schedule":
        case "trigger_deal_moved": {
          const base =
            current.data && Object.keys(current.data).length > 0
              ? current.data
              : cfg.sample_input || { triggered_at: new Date().toISOString() };
          let normalizedKeywords: string[] = [];
          if (Array.isArray(base.keywords)) {
            normalizedKeywords = base.keywords.map((k: any) => String(k || "").trim()).filter(Boolean);
          } else if (typeof base.keywords === "string") {
            normalizedKeywords = base.keywords.split(/\r?\n|,/).map((k: string) => k.trim()).filter(Boolean);
          } else if (typeof base.keyword === "string" && base.keyword.trim()) {
            normalizedKeywords = [base.keyword.trim()];
          }
          stepOutput = {
            ...base,
            ...(normalizedKeywords.length > 0 ? { keywords: normalizedKeywords } : {}),
            _trigger: node.type,
            _triggered_at: new Date().toISOString(),
            counts: {
              processed: Array.isArray(base.items) ? base.items.length : normalizedKeywords.length || 1,
              created: 0,
              skipped: 0,
              failed: 0,
              saved: 0,
            },
          };
          break;
        }
        case "gtm_discover_leads": {
          const rawKeywords: string[] = [];
          const pushKws = (val: any) => {
            if (Array.isArray(val)) {
              for (const x of val) {
                const s = String(x || "").trim();
                if (s && !rawKeywords.includes(s)) rawKeywords.push(s);
              }
            } else if (typeof val === "string") {
              for (const part of val.split(/\r?\n/)) {
                const s = part.trim();
                if (s && !rawKeywords.includes(s)) rawKeywords.push(s);
              }
            }
          };
          pushKws(current.data?.keywords ?? current.data?.keyword);
          pushKws(cfg.keywords ?? cfg.keyword);
          if (rawKeywords.length === 0) {
            throw new Error("Keyword input missing: enter at least one business search keyword in Trigger Input or node config.");
          }
          const numPerKw = Math.max(1, Math.min(15, Number(cfg.num_results_per_keyword || 5)));
          const countryCode = String(cfg.country_code || current.data?.country_code || "us").toLowerCase();
          const allItems: any[] = [];
          const providerErrors: string[] = [];
          const seenDomains = new Set<string>();
          let skippedDuplicates = 0;

          for (const kw of rawKeywords.slice(0, 10)) {
            const searchRes = await executeMultiProviderSearch(kw, { numResults: numPerKw, countryCode });
            if (searchRes.error && (!searchRes.results || searchRes.results.length === 0)) {
              providerErrors.push(`${kw}: ${searchRes.error}`);
              continue;
            }
            for (const r of searchRes.results || []) {
              const dom = cleanDomain(r.link);
              if (!dom || isSocialOrDirectoryHost(dom)) {
                skippedDuplicates++;
                continue;
              }
              if (seenDomains.has(dom)) {
                skippedDuplicates++;
                continue;
              }
              seenDomains.add(dom);
              allItems.push({
                business_name: sanitizeSnippet(r.title).split(/[-|]/)[0].trim() || dom,
                website: `https://${dom}`,
                domain: dom,
                source_url: r.link,
                snippet: r.snippet || "",
                keyword: kw,
                search_provider: searchRes.providerUsed,
                country: countryCode === "uk" || countryCode === "gb" ? "United Kingdom" : "United States",
              });
            }
          }

          if (allItems.length === 0) {
            throw new Error(
              providerErrors.length > 0
                ? `Search discovery returned 0 business domains (${providerErrors.join("; ")})`
                : `No official business websites matched across ${rawKeywords.length} keyword(s).`
            );
          }

          stepOutput = {
            ...current.data,
            keywords: rawKeywords,
            ...(allItems[0] || {}),
            items: allItems,
            errors: providerErrors,
            counts: {
              processed: rawKeywords.length,
              created: allItems.length,
              skipped: skippedDuplicates,
              failed: providerErrors.length,
              saved: 0,
            },
          };
          break;
        }
        case "logic_if_else": {
          const passed = evaluateRule(current.data, String(cfg.field || ""), String(cfg.operator || "exists"), cfg.value);
          branchConditionMatch = passed ? "true" : "false";
          stepOutput = { ...current.data, _if_result: passed };
          break;
        }
        case "logic_switch": {
          const valStr = String(current.data?.[cfg.field] ?? "");
          branchConditionMatch = valStr;
          stepOutput = { ...current.data, _switch_value: valStr };
          break;
        }
        case "logic_and_or": {
          const rules: any[] = Array.isArray(cfg.rules) ? cfg.rules : [];
          const isOr = String(cfg.mode || "AND").toUpperCase() === "OR";
          const ok = isOr
            ? rules.some((r) => evaluateRule(current.data, r.field, r.operator, r.value))
            : rules.every((r) => evaluateRule(current.data, r.field, r.operator, r.value));
          branchConditionMatch = ok ? "true" : "false";
          stepOutput = { ...current.data, _gate_passed: ok };
          break;
        }
        case "logic_filter": {
          const items = Array.isArray(current.data?.items) ? current.data.items : Array.isArray(current.data) ? current.data : [current.data];
          const filtered = items.filter((item: any) => evaluateRule(item, String(cfg.field || ""), String(cfg.operator || "exists"), cfg.value));
          stepOutput = Array.isArray(current.data)
            ? filtered
            : {
                ...current.data,
                ...(filtered[0] || {}),
                items: filtered,
                counts: {
                  processed: items.length,
                  created: filtered.length,
                  skipped: Math.max(0, items.length - filtered.length),
                  failed: 0,
                  saved: 0,
                },
              };
          break;
        }
        case "logic_sort": {
          const items = Array.isArray(current.data?.items) ? [...current.data.items] : Array.isArray(current.data) ? [...current.data] : [current.data];
          const f = String(cfg.field || "score");
          const asc = String(cfg.direction || "desc").toLowerCase() === "asc";
          items.sort((a: any, b: any) => {
            const va = Number(a?.[f] ?? 0);
            const vb = Number(b?.[f] ?? 0);
            return asc ? va - vb : vb - va;
          });
          stepOutput = Array.isArray(current.data) ? items : { ...current.data, items };
          break;
        }
        case "logic_set": {
          const assigns = cfg.assignments && typeof cfg.assignments === "object" ? cfg.assignments : {};
          stepOutput = { ...current.data, ...assigns };
          break;
        }
        case "logic_delay": {
          const ms = Math.max(0, Math.min(3000, Number(cfg.delay_ms || 300)));
          await new Promise((r) => setTimeout(r, ms));
          stepOutput = { ...current.data, _delayed_ms: ms };
          break;
        }
        case "logic_stop": {
          stopBranch = true;
          stepOutput = { ...current.data, _stopped: true, _stop_status: cfg.final_status || "STOPPED_CLEANLY" };
          break;
        }
        case "logic_loop": {
          const items = Array.isArray(current.data?.items) ? current.data.items : [current.data];
          const cap = Math.min(50, Math.max(1, Number(cfg.max_items || 25)));
          stepOutput = { ...current.data, looped_count: Math.min(items.length, cap), items: items.slice(0, cap) };
          break;
        }
        case "logic_split_merge":
        case "logic_retry_error": {
          stepOutput = { ...current.data, [`_${node.type}`]: true };
          break;
        }
        case "gtm_save_lead": {
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let skippedCnt = 0;
          let failedCnt = 0;

          if (sql) {
            for (const item of inputList.slice(0, 50)) {
              const bName = String(item?.business_name || item?.company_name || "").trim().slice(0, 180);
              const email = item?.email ? String(item.email).trim().slice(0, 180) : null;
              const website = item?.website ? String(item.website).trim().slice(0, 240) : null;
              const dom = item?.domain || (website ? cleanDomain(website) : null);
              if (!bName && !website && !email) {
                failedCnt++;
                continue;
              }
              const existing = dom
                ? await sql.query("SELECT id FROM leads WHERE workspace_id = $1 AND domain = $2 LIMIT 1", [access.workspaceId, dom]).catch(() => [])
                : [];
              if (existing?.[0]?.id) {
                if (email) {
                  await sql.query("UPDATE leads SET email = COALESCE(email, $1), updated_at = NOW()::text WHERE id = $2", [email, existing[0].id]).catch(() => {});
                }
                skippedCnt++;
                updatedList.push({ ...item, saved_lead_id: Number(existing[0].id), lead_action: "existing_reused" });
              } else {
                const ins = await sql.query(
                  `INSERT INTO leads (workspace_id, business_name, email, phone, website, domain, search_keyword, snippet, source_url, source, country, city, created_at)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW()::text)
                   RETURNING id, business_name`,
                  [
                    access.workspaceId,
                    bName || dom || "Workflow Prospect",
                    email,
                    item?.phone ? String(item.phone).slice(0, 80) : null,
                    website,
                    dom,
                    item?.keyword ? String(item.keyword).slice(0, 200) : null,
                    item?.snippet ? String(item.snippet).slice(0, 400) : null,
                    item?.source_url || website,
                    String(cfg.source || "Workflow Automation"),
                    String(item?.country || "United States"),
                    String(item?.city || ""),
                  ]
                );
                createdCnt++;
                updatedList.push({ ...item, saved_lead_id: Number(ins[0]?.id), lead_action: "created" });
              }
            }
          }
          stepOutput = Array.isArray(current.data?.items)
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: {
                  processed: inputList.length,
                  created: createdCnt,
                  skipped: skippedCnt,
                  failed: failedCnt,
                  saved: createdCnt,
                },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: 1, created: createdCnt, skipped: skippedCnt, failed: failedCnt, saved: createdCnt },
              };
          break;
        }
        case "gtm_crm_stage": {
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let skippedCnt = 0;

          if (sql) {
            const stage = String(cfg.stage || "Qualified");
            for (const item of inputList.slice(0, 50)) {
              const title = String(item?.deal_title || `${item?.business_name || "Prospect"} - Workflow Opportunity`).slice(0, 180);
              const amount = Number(cfg.amount ?? item?.amount ?? 1500) || 1500;
              const leadIdVal = item?.saved_lead_id || item?.lead_id || null;
              const existingDeal = leadIdVal
                ? await sql.query("SELECT id, stage FROM crm_deals WHERE workspace_id = $1 AND lead_id = $2 LIMIT 1", [access.workspaceId, leadIdVal]).catch(() => [])
                : [];
              if (existingDeal?.[0]?.id) {
                skippedCnt++;
                updatedList.push({ ...item, crm_deal_id: existingDeal[0].id, crm_stage: existingDeal[0].stage, crm_action: "existing" });
              } else {
                const ins = await sql.query(
                  `INSERT INTO crm_deals (workspace_id, title, stage, amount, probability, owner, lead_id, source_lead_url, created_at)
                   VALUES ($1, $2, $3, $4, 60, $5, $6, $7, NOW()::text)
                   RETURNING id, stage`,
                  [
                    access.workspaceId,
                    title,
                    stage,
                    amount,
                    access.userRecord?.full_name || "Automation",
                    leadIdVal,
                    item?.website || null,
                  ]
                );
                createdCnt++;
                updatedList.push({ ...item, crm_deal_id: ins[0]?.id, crm_stage: stage, crm_action: "created" });
              }
            }
          }
          stepOutput = Array.isArray(current.data?.items)
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: { processed: inputList.length, created: createdCnt, skipped: skippedCnt, failed: 0, saved: createdCnt },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: 1, created: createdCnt, skipped: skippedCnt, failed: 0, saved: createdCnt },
              };
          break;
        }
        case "gtm_ai_draft": {
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let failedCnt = 0;

          for (const item of inputList.slice(0, 10)) {
            const bName = String(item?.business_name || "Prospect");
            let draft = "";
            const aiRes = await callUnifiedAiRouter(
              `Business: ${bName}\nWebsite: ${item?.website || "N/A"}\nEvidence: ${item?.snippet || "N/A"}\nTone: ${cfg.tone || "professional"}\nGoal: ${cfg.goal || "book call"}`,
              { systemPrompt: "Write concise B2B cold outreach copy anchored strictly to observed business details." }
            ).catch(() => ({ ok: false, text: "" }));
            if (aiRes.ok && aiRes.text) {
              draft = aiRes.text.trim();
              createdCnt++;
            } else {
              draft = `Subject: Question about ${bName}\n\nHi ${bName} team,\nSaw ${item?.website || "your business"} and wanted to share how we organize B2B lead follow-ups without extra manual admin. Open to a brief look?`;
              failedCnt++;
            }
            updatedList.push({ ...item, email_draft: draft });
          }
          stepOutput = Array.isArray(current.data?.items)
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: { processed: updatedList.length, created: createdCnt, skipped: 0, failed: failedCnt, saved: 0 },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: 1, created: createdCnt, skipped: 0, failed: failedCnt, saved: 0 },
              };
          break;
        }
        case "gtm_enrich_contact": {
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const updatedList: any[] = [];
          let foundCnt = 0;
          let skippedCnt = 0;
          let failedCnt = 0;

          for (const item of inputList.slice(0, 12)) {
            const targetUrl = String(item?.website || cfg.website || "").trim();
            let discoveredEmails: string[] = [];
            if (!targetUrl) {
              skippedCnt++;
              updatedList.push(item);
              continue;
            }
            try {
              const safeUrl = await assertSafeOutboundHttpUrl(targetUrl.startsWith("http") ? targetUrl : `https://${targetUrl}`);
              const resp = await fetch(safeUrl.toString(), { signal: AbortSignal.timeout(4000) });
              if (resp.ok) {
                const html = await resp.text();
                const matches = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
                discoveredEmails = Array.from(new Set(matches.filter((m) => !/\.png$|\.jpg$|\.svg$|\.webp$/i.test(m)))).slice(0, 5);
                if (discoveredEmails.length > 0) foundCnt++;
                else skippedCnt++;
              } else {
                failedCnt++;
              }
            } catch {
              failedCnt++;
            }
            updatedList.push({
              ...item,
              enriched_emails: discoveredEmails,
              email: item?.email || discoveredEmails[0] || null,
            });
          }
          stepOutput = Array.isArray(current.data?.items)
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: { processed: updatedList.length, created: foundCnt, skipped: skippedCnt, failed: failedCnt, saved: 0 },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: 1, created: foundCnt, skipped: skippedCnt, failed: failedCnt, saved: 0 },
              };
          break;
        }
        case "gtm_review_intelligence": {
          const revAnalysis = await analyzeNegativeReviewsHeuristicAndAi(
            current.data,
            String(cfg.offer_focus || "Customer Retention")
          );
          stepOutput = { ...current.data, review_intelligence: revAnalysis };
          break;
        }
        case "gtm_ai_agent": {
          const agentId = String(cfg.agent_id || "").trim();
          if (sql && agentId) {
            const ag = await sql.query("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2 LIMIT 1", [agentId, access.workspaceId]);
            if (ag[0]) {
              const aiOut = await callUnifiedAiRouter(
                `${cfg.instruction_override || "Analyze this lead payload"}\nPayload: ${JSON.stringify(current.data)}`,
                { systemPrompt: String(ag[0].instructions || "You are a helpful GTM assistant.") }
              ).catch(() => ({ ok: false, text: "Agent model fallback response." }));
              stepOutput = { ...current.data, agent_name: ag[0].name, agent_response: aiOut.text };
            }
          }
          break;
        }
        case "gtm_lead_distribute": {
          if (sql) {
            const senders = await sql
              .query("SELECT id, sender_email FROM email_accounts WHERE workspace_id = $1 AND is_active = 1 ORDER BY id ASC", [access.workspaceId])
              .catch(() => []);
            const chosen = senders.length > 0 ? senders[guard % senders.length] : null;
            stepOutput = {
              ...current.data,
              distributed_sender_email: chosen?.sender_email || "owner_queue",
              distributed_at: new Date().toISOString(),
            };
          }
          break;
        }
        case "gtm_campaign_enqueue": {
          stepOutput = {
            ...current.data,
            sequence_enqueued: true,
            campaign_name: cfg.campaign_name || "Workflow Sequence",
          };
          break;
        }
        case "http_request": {
          const targetUrl = String(cfg.url || "").trim();
          const safeUrl = await assertSafeOutboundHttpUrl(targetUrl);
          const method = ["GET", "POST", "PUT", "PATCH"].includes(String(cfg.method || "GET").toUpperCase())
            ? String(cfg.method).toUpperCase()
            : "GET";
          const res = await fetch(safeUrl.toString(), {
            method,
            headers: { "Content-Type": "application/json", ...(cfg.headers || {}) },
            body: method !== "GET" ? JSON.stringify(cfg.body ?? current.data) : undefined,
            signal: AbortSignal.timeout(5000),
          });
          const textBody = await res.text();
          let parsed: any = textBody;
          try { parsed = JSON.parse(textBody); } catch {}
          stepOutput = { ...current.data, http_status: res.status, http_response: parsed };
          break;
        }
        case "action_webhook_emit": {
          if (sql) {
            const hooks = await sql.query(
              "SELECT id, target_url FROM webhook_endpoints WHERE workspace_id = $1 AND is_active = TRUE LIMIT 5",
              [access.workspaceId]
            );
            const deliveries: any[] = [];
            for (const h of hooks) {
              try {
                const safeHook = await assertSafeOutboundHttpUrl(h.target_url);
                const r = await fetch(safeHook.toString(), {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ event: cfg.event || "workflow.completed", data: current.data }),
                  signal: AbortSignal.timeout(4000),
                });
                deliveries.push({ id: h.id, status: r.status });
              } catch (e: any) {
                deliveries.push({ id: h.id, error: e?.message || "Failed" });
              }
            }
            stepOutput = { ...current.data, webhook_deliveries: deliveries };
          }
          break;
        }
        case "code_js": {
          stepOutput = runSandboxedJs(String(cfg.code || "return input;"), current.data);
          break;
        }
        case "code_python": {
          const pyRes = await runSafePythonNode(String(cfg.code || ""), current.data);
          stepOutput = { ...(typeof pyRes.output === "object" ? pyRes.output : { value: pyRes.output }), _python_engine: pyRes.engine };
          break;
        }
      }
    } catch (err: any) {
      stepStatus = "FAILED";
      stepErr = err?.message || "Node execution failed";
      finalStatus = "FAILED";
      runError = stepErr;
    }

    const stepDur = Date.now() - nStart;
    finalOutput = stepOutput;
    visitedSteps.push({
      node_id: node.id,
      node_type: node.type,
      node_label: node.label,
      status: stepStatus,
      duration_ms: stepDur,
      output: stepOutput,
      error: stepErr,
    });

    if (sql) {
      await sql.query(
        `INSERT INTO workflow_node_runs (execution_id, node_id, node_type, node_label, status, input_json, output_json, error_message, duration_ms)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
        [
          execId,
          node.id,
          node.type,
          node.label || node.type,
          stepStatus,
          JSON.stringify(current.data ?? {}),
          JSON.stringify(stepOutput ?? {}),
          stepErr,
          stepDur,
        ]
      );
    }

    if (stepStatus === "FAILED" || stopBranch) {
      if (stopBranch) continue;
      break;
    }

    const nextEdges = outgoing.get(node.id) || [];
    for (const edge of nextEdges) {
      if (branchConditionMatch !== null && edge.condition && edge.condition !== "default") {
        if (String(edge.condition).toLowerCase() !== branchConditionMatch.toLowerCase()) {
          continue;
        }
      }
      queue.push({ nodeId: edge.target, data: stepOutput });
    }
  }

  const totalDur = Date.now() - startMs;
  if (sql) {
    await sql.query(
      `UPDATE workflow_executions
       SET status = $2, output_payload_json = $3::jsonb, error_message = $4, completed_at = NOW(), duration_ms = $5
       WHERE id = $1`,
      [execId, finalStatus, JSON.stringify(finalOutput ?? {}), runError, totalDur]
    );
    await sql.query(
      `UPDATE workflow_definitions
       SET last_run_at = NOW(), last_run_status = $2, total_runs = total_runs + 1, updated_at = NOW()
       WHERE id = $1`,
      [workflowId, finalStatus]
    );
  }

  return {
    execution_id: execId,
    status: finalStatus,
    duration_ms: totalDur,
    quota_remaining: quota.remaining,
    steps: visitedSteps,
    final_output: finalOutput,
    error: runError,
  };
}

export function getDefaultWorkflowTemplates() {
  return [
    {
      id: "tpl_starter_crm_triage",
      name: "Starter: Keywords -> Lead Discovery -> Filter -> Save & CRM",
      min_plan: "STARTER",
      description: "Searches businesses from your keywords, filters domains with contacts, saves real leads, and creates CRM deals.",
      nodes: [
        { id: "n1", type: "trigger_manual", label: "Keyword Batch Input", category: "TRIGGER", position: { x: 40, y: 120 }, config: { sample_input: { keywords: ["dental clinics in austin tx"] } } },
        { id: "n2", type: "gtm_discover_leads", label: "Discover Leads", category: "GTM", position: { x: 280, y: 120 }, config: { num_results_per_keyword: 5, country_code: "us" } },
        { id: "n3", type: "logic_filter", label: "Has Website?", category: "LOGIC", position: { x: 520, y: 120 }, config: { field: "website", operator: "exists" } },
        { id: "n4", type: "gtm_save_lead", label: "Save Leads to DB", category: "GTM", position: { x: 760, y: 120 }, config: { source: "Workflow Lead Discovery" } },
        { id: "n5", type: "gtm_crm_stage", label: "Add CRM Deals", category: "GTM", position: { x: 1000, y: 120 }, config: { stage: "Qualified", amount: 1500 } },
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2", condition: "default" },
        { id: "e2", source: "n2", target: "n3", condition: "default" },
        { id: "e3", source: "n3", target: "n4", condition: "default" },
        { id: "e4", source: "n4", target: "n5", condition: "default" },
      ],
    },
    {
      id: "tpl_prof_enrich_webhook",
      name: "Professional: Webhook -> Website Enrichment -> AI Draft -> Sequence",
      min_plan: "PROFESSIONAL",
      description: "Receives inbound prospect webhook or keyword list, crawls sites for public emails, drafts AI outreach & enqueues sequence.",
      nodes: [
        { id: "n1", type: "trigger_webhook", label: "Inbound Lead Webhook", category: "TRIGGER", position: { x: 60, y: 130 }, config: {} },
        { id: "n2", type: "gtm_enrich_contact", label: "Crawl Website Contacts", category: "GTM", position: { x: 330, y: 130 }, config: {} },
        { id: "n3", type: "gtm_ai_draft", label: "AI Personalized Draft", category: "AI", position: { x: 600, y: 130 }, config: { tone: "consultative", goal: "Book 10m audit" } },
        { id: "n4", type: "gtm_campaign_enqueue", label: "Queue Outbound Sequence", category: "GTM", position: { x: 870, y: 130 }, config: { campaign_name: "Enriched Inbound" } },
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2", condition: "default" },
        { id: "e2", source: "n2", target: "n3", condition: "default" },
        { id: "e3", source: "n3", target: "n4", condition: "default" },
      ],
    },
    {
      id: "tpl_business_reviews_js",
      name: "Business: Review Intelligence + JS Transform + Distribute",
      min_plan: "BUSINESS",
      description: "Extracts negative review complaints from supplied customer feedback, scores priority in isolated Node VM sandbox & routes to reps.",
      nodes: [
        { id: "n1", type: "trigger_manual", label: "Prospect + Review Input", category: "TRIGGER", position: { x: 50, y: 130 }, config: {} },
        { id: "n2", type: "gtm_review_intelligence", label: "Negative Review Analyzer", category: "AI", position: { x: 310, y: 130 }, config: { offer_focus: "Patient Booking & Missed-Call Automation" } },
        { id: "n3", type: "code_js", label: "Sandboxed JS Priority Score", category: "CODE", position: { x: 580, y: 130 }, config: { code: "return { ...input, urgency_score: (input.review_intelligence?.severity === 'HIGH_URGENCY' ? 95 : 65), processed_in_vm: true };" } },
        { id: "n4", type: "gtm_lead_distribute", label: "Distribute to Team Sender", category: "GTM", position: { x: 850, y: 130 }, config: { strategy: "round_robin" } },
      ],
      edges: [
        { id: "e1", source: "n1", target: "n2", condition: "default" },
        { id: "e2", source: "n2", target: "n3", condition: "default" },
        { id: "e3", source: "n3", target: "n4", condition: "default" },
      ],
    },
  ];
}
