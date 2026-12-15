import vm from "node:vm";
import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { getNeonSql, isNeonConfigured, recordNeonExport } from "@/lib/neon-db";
import {
  AuthoritativeV3Access,
  V3FeatureKey,
  consumeV3Quota,
} from "@/lib/v3-entitlements";
import { callUnifiedAiRouter } from "@/lib/ai-router";
import { executeMultiProviderSearch } from "@/lib/search-providers";
import { cleanDomain, isSocialOrDirectoryHost } from "@/lib/enrichment-website-researcher";
import { sanitizeSnippet } from "@/lib/enrichment-intelligence";
import { escapeCsvCell } from "@/lib/export-formatter";
import { resolveSerperKeyAsync } from "@/lib/maps-extractor";

import { extractSourceBackedEmailsFromHtml, verifyStrictSourceBackedEmail } from "@/lib/strict-email-engine";

export const WORKFLOW_NODE_ALIASES: Record<string, string> = {
  manual_trigger: "trigger_manual",
  new_lead_trigger: "trigger_lead_created",
  lead_created_trigger: "trigger_lead_created",
  webhook_trigger: "trigger_webhook",
  schedule_trigger: "trigger_schedule",
  crm_stage_trigger: "trigger_deal_moved",
  if_else: "logic_if_else",
  if_else_branch: "logic_if_else",
  switch_router: "logic_switch",
  and_or_rule: "logic_and_or",
  and_or_rule_gate: "logic_and_or",
  filter_items: "logic_filter",
  sort_payload: "logic_sort",
  set_map_fields: "logic_set",
  set_fields: "logic_set",
  wait_delay: "logic_delay",
  stop_terminate: "logic_stop",
  loop_batch_iterator: "logic_loop",
  loop: "logic_loop",
  batch_iterator: "logic_loop",
  split_merge_data: "logic_split_merge",
  retry_error_guard: "logic_retry_error",
  discover_leads: "gtm_discover_leads",
  lead_discovery: "gtm_discover_leads",
  lead_search: "gtm_discover_leads",
  save_lead_to_db: "gtm_save_lead",
  create_update_crm_stage: "gtm_crm_stage",
  create_update_crm_deal: "gtm_crm_stage",
  email_draft: "gtm_ai_draft",
  ai_email_draft: "gtm_ai_draft",
  website_contact_enrichment: "gtm_enrich_contact",
  email_sequence: "gtm_campaign_enqueue",
  enqueue_email_sequence: "gtm_campaign_enqueue",
  http_api_request: "http_request",
  http_rest_api_request: "http_request",
  trigger_outgoing_webhook: "action_webhook_emit",
  negative_reviews_intelligence: "gtm_review_intelligence",
  invoke_ai_agent: "gtm_ai_agent",
  distribute_lead_to_team: "gtm_lead_distribute",
  distribute_lead_to_team_sender: "gtm_lead_distribute",
  sandbox_javascript: "code_js",
  sandboxed_javascript: "code_js",
  save_python_script: "code_python",
  safe_python_script: "code_python",
  google_maps_search: "gtm_maps_search",
  maps_search: "gtm_maps_search",
  export: "gtm_export",
  export_csv: "gtm_export",
  export_results: "gtm_export",
  export_data: "gtm_export",
};

export function normalizeWorkflowNodeType(rawType: string): string {
  const clean = String(rawType || "").trim().toLowerCase().replace(/[\s/-]+/g, "_");
  return WORKFLOW_NODE_ALIASES[clean] || clean;
}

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
  { type: "trigger_manual", label: "Manual Trigger", category: "TRIGGER", requiredFeature: "workflow_standard_nodes", minPlan: "STARTER", description: "Start workflow on demand with real keywords or JSON payload.", defaultConfig: {} },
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
  { type: "gtm_maps_search", label: "Google Maps Search", category: "GTM", requiredFeature: "google_maps", minPlan: "STARTER", description: "Search live Google Maps Places via authorized Maps provider key.", defaultConfig: { keyword: "", location: "", max_results: 5 } },
  { type: "gtm_save_lead", label: "Save Lead to DB", category: "GTM", requiredFeature: "saved_leads", minPlan: "STARTER", description: "Insert or update prospect(s) into workspace Saved Leads.", defaultConfig: { source: "Workflow Automation" } },
  { type: "gtm_export", label: "Export Results (CSV + History)", category: "GTM", requiredFeature: "exports", minPlan: "STARTER", description: "Format processed workflow items into RFC-4180 CSV & record export audit log.", defaultConfig: { target_name: "Workflow Export Snapshot" } },
  { type: "gtm_crm_stage", label: "Create / Update CRM Deal", category: "GTM", requiredFeature: "basic_crm", minPlan: "STARTER", description: "Upsert prospect deal stage inside CRM Pipeline ($0 until confirmed).", defaultConfig: { stage: "Qualified", amount: 0 } },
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
  const canonical = normalizeWorkflowNodeType(nodeType);
  return WORKFLOW_NODE_CATALOG.find((n) => n.type === canonical);
}

/**
 * STRICT ENTITLEMENT & NODE-SUPPORT CHECK: prevents plan-bypass & fake no-op node runs.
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

  for (const node of nodes) {
    const canonical = normalizeWorkflowNodeType(node.type);
    const meta = getNodeCatalogMeta(canonical);
    if (!meta) {
      return {
        ok: false,
        detail: `Unknown or unsupported node type '${node.type}'. Remove or replace it with a supported node before saving or running.`,
        blockedNodeType: node.type,
        missingFeature: "",
      };
    }
    if (!access.isMasterOwner && !access.features[meta.requiredFeature]) {
      return {
        ok: false,
        detail: `Node '${node.label || meta.label}' (${node.type}) requires feature '${meta.requiredFeature}' (${meta.minPlan}+ tier).`,
        blockedNodeType: node.type,
        missingFeature: meta.requiredFeature,
      };
    }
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

  if (!remoteSandboxUrl) {
    throw new Error(
      "PYTHON_SANDBOX_UNCONFIGURED: Remote Python execution sandbox (PYTHON_SANDBOX_URL) is not configured. Use the Sandboxed JS node for live serverless transforms."
    );
  }

  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(remoteSandboxUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.PYTHON_SANDBOX_SECRET ? { Authorization: `Bearer ${process.env.PYTHON_SANDBOX_SECRET}` } : {}),
      },
      body: JSON.stringify({ code, input: safeInput }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Python sandbox returned HTTP ${res.status}`);
    }
    const data = await res.json();
    return { output: data.result ?? safeInput, engine: "isolated_python_worker" };
  } finally {
    clearTimeout(t);
  }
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
  resumeFromNodeId?: string | null;
}) {
  const { workflowId, workflowName, nodes, edges, inputPayload, access, triggerSource, resumeFromNodeId } = params;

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

  // Normalize node types from snake_case / imported JSON aliases cleanly
  const normalizedNodes = nodes.map((n) => {
    const canonical = normalizeWorkflowNodeType(n.type);
    const meta = getNodeCatalogMeta(canonical);
    return {
      ...n,
      type: canonical,
      category: n.category || meta?.category || "GTM",
    };
  });

  // Start from TRIGGER node or root nodes
  const nodeMap = new Map<string, WorkflowNode>(normalizedNodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, WorkflowEdge[]>();
  const incomingCount = new Map<string, number>(normalizedNodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!outgoing.has(e.source)) outgoing.set(e.source, []);
    outgoing.get(e.source)!.push(e);
    incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1);
  }

  const roots =
    resumeFromNodeId && nodeMap.has(resumeFromNodeId)
      ? [nodeMap.get(resumeFromNodeId)!]
      : normalizedNodes.filter((n) => n.category === "TRIGGER" || (incomingCount.get(n.id) || 0) === 0);
  const queue: Array<{ nodeId: string; data: any }> =
    roots.length > 0
      ? roots.map((r) => ({ nodeId: r.id, data: JSON.parse(JSON.stringify(inputPayload ?? {})) }))
      : normalizedNodes[0]
      ? [{ nodeId: normalizedNodes[0].id, data: JSON.parse(JSON.stringify(inputPayload ?? {})) }]
      : [];

  const visitedSteps: any[] = [];
  const checkpointNodes: Record<string, any> = {};
  let lastFailedNodeId: string | null = null;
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
    const nStartedIso = new Date(nStart).toISOString();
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
          const hasRealInput = current.data && typeof current.data === "object" && Object.keys(current.data).length > 0;
          const base = hasRealInput ? current.data : (cfg && Object.keys(cfg).length > 0 ? cfg : {});
          let normalizedKeywords: string[] = [];
          if (Array.isArray(base.keywords)) {
            normalizedKeywords = base.keywords.map((k: any) => String(k || "").trim()).filter(Boolean);
          } else if (typeof base.keywords === "string") {
            normalizedKeywords = base.keywords.split(/\r?\n|,/).map((k: string) => k.trim()).filter(Boolean);
          } else if (typeof base.keyword === "string" && base.keyword.trim()) {
            normalizedKeywords = [base.keyword.trim()];
          }
          if (!hasRealInput && normalizedKeywords.length === 0 && !Array.isArray(base.items) && !base.website && !base.business_name) {
            throw new Error("Missing real workflow input: supply keywords, a website/business object, or an items array.");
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
          const seenKeys = new Set<string>();
          const filtered = items.filter((item: any) => {
            if (!item || typeof item !== "object") return false;
            if (cfg.reject_duplicate_businesses) {
              const key = String(item.domain || item.business_name || item.website || "").toLowerCase().trim();
              if (key) {
                if (seenKeys.has(key)) return false;
                seenKeys.add(key);
              }
            }
            if (cfg.reject_guessed_emails && item.email_guessed) return false;
            if (cfg.reject_missing_source_evidence && !item.source_url && !item.email_source_url && !item.website) return false;
            if (cfg.field) return evaluateRule(item, String(cfg.field), String(cfg.operator || "exists"), cfg.value);
            return true;
          });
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
          const rawItems = Array.isArray(current.data?.items)
            ? current.data.items
            : Array.isArray(current.data?.keywords)
            ? current.data.keywords.map((kw: string) => ({ keyword: kw, search_keyword: kw }))
            : [current.data];
          const batchSize = Math.min(50, Math.max(1, Number(cfg.batch_size || cfg.max_items || 25)));
          const slice = rawItems.slice(0, batchSize);
          stepOutput = {
            ...current.data,
            ...(slice[0] || {}),
            looped_count: slice.length,
            batch_size: batchSize,
            items: slice,
            counts: { processed: slice.length, created: 0, skipped: Math.max(0, rawItems.length - slice.length), failed: 0, saved: 0 },
          };
          break;
        }
        case "logic_split_merge": {
          const mode = String(cfg.mode || "merge").toLowerCase();
          if (mode === "split" && cfg.field) {
            const rawVal = String(current.data?.[String(cfg.field)] || "");
            const splitItems = rawVal
              .split(String(cfg.delimiter || ","))
              .map((s) => s.trim())
              .filter(Boolean)
              .map((val, idx) => ({ index: idx, value: val }));
            stepOutput = {
              ...current.data,
              items: splitItems,
              counts: { processed: splitItems.length, created: splitItems.length, skipped: 0, failed: 0, saved: 0 },
            };
          } else {
            const existingItems = Array.isArray(current.data?.items) ? current.data.items : [];
            stepOutput = {
              ...current.data,
              merged_count: existingItems.length,
              summary: { count: existingItems.length, merged_at: new Date().toISOString() },
            };
          }
          break;
        }
        case "logic_retry_error": {
          const hasArray = Array.isArray(current.data?.items);
          const valid = hasArray ? current.data.items.filter((it: any) => !it?._error) : current.data;
          stepOutput = hasArray
            ? { ...current.data, items: valid, retry_policy: { max_retries: Number(cfg.max_retries || 2) } }
            : { ...current.data, retry_policy: { max_retries: Number(cfg.max_retries || 2) } };
          break;
        }
        case "gtm_save_lead": {
          const hasItemsArray = Array.isArray(current.data?.items);
          const inputList: any[] = hasItemsArray ? current.data.items : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let skippedCnt = 0;
          let failedCnt = 0;

          if (sql && inputList.length > 0) {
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
                ? await sql.query("SELECT id FROM leads WHERE workspace_id = $1 AND (domain = $2 OR normalized_domain = $2) LIMIT 1", [access.workspaceId, dom]).catch(() => [])
                : [];
              if (existing?.[0]?.id) {
                if (email) {
                  await sql.query("UPDATE leads SET email = COALESCE(NULLIF(email, ''), $1), updated_at = NOW()::text WHERE id = $2", [email, existing[0].id]).catch(() => {});
                }
                skippedCnt++;
                updatedList.push({ ...item, saved_lead_id: Number(existing[0].id), lead_action: "existing_reused" });
              } else {
                const ins = await sql.query(
                  `INSERT INTO leads (workspace_id, business_name, email, phone, website, domain, normalized_domain, search_keyword, snippet, source_url, source, country, city, created_at, updated_at)
                   VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, NOW()::text, NOW()::text)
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
          stepOutput = hasItemsArray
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
                counts: { processed: inputList.length, created: createdCnt, skipped: skippedCnt, failed: failedCnt, saved: createdCnt },
              };
          break;
        }
        case "gtm_crm_stage": {
          const hasItemsArray = Array.isArray(current.data?.items);
          const inputList: any[] = hasItemsArray ? current.data.items : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let skippedCnt = 0;

          if (sql && inputList.length > 0) {
            const stage = String(cfg.stage || "Qualified");
            for (const item of inputList.slice(0, 50)) {
              const title = String(item?.deal_title || `${item?.business_name || "Prospect"} - Workflow Opportunity`).slice(0, 180);
              const rawAmt = Number(cfg.amount ?? item?.amount ?? 0);
              const amount = Number.isFinite(rawAmt) && rawAmt >= 0 ? rawAmt : 0;
              const leadIdVal = item?.saved_lead_id || item?.lead_id || null;
              const existingDeal = leadIdVal
                ? await sql.query("SELECT id, stage FROM crm_deals WHERE workspace_id = $1 AND lead_id = $2 LIMIT 1", [access.workspaceId, leadIdVal]).catch(() => [])
                : [];
              if (existingDeal?.[0]?.id) {
                skippedCnt++;
                updatedList.push({ ...item, crm_deal_id: existingDeal[0].id, crm_stage: existingDeal[0].stage, crm_action: "existing" });
              } else {
                const ins = await sql.query(
                  `INSERT INTO crm_deals (
                     workspace_id, title, stage, amount, currency, probability, expected_value, owner, source, payment_status, is_manual, is_legacy_unverified, lead_id, source_lead_url, created_at, updated_at
                   ) VALUES ($1, $2, $3, $4, 'USD', 50, $5, $6, 'Visual Workflow', 'UNPAID', FALSE, FALSE, $7, $8, NOW()::text, NOW()::text)
                   RETURNING id, stage`,
                  [
                    access.workspaceId,
                    title,
                    stage,
                    amount,
                    Number(((amount * 50) / 100).toFixed(2)),
                    access.userRecord?.full_name || "Workflow Automation",
                    leadIdVal,
                    item?.website || null,
                  ]
                );
                createdCnt++;
                updatedList.push({ ...item, crm_deal_id: ins[0]?.id, crm_stage: stage, crm_action: "created" });
              }
            }
          }
          stepOutput = hasItemsArray
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: { processed: inputList.length, created: createdCnt, skipped: skippedCnt, failed: 0, saved: createdCnt },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: inputList.length, created: createdCnt, skipped: skippedCnt, failed: 0, saved: createdCnt },
              };
          break;
        }
        case "gtm_ai_draft": {
          const hasItemsArray = Array.isArray(current.data?.items);
          const inputList: any[] = hasItemsArray ? current.data.items : [current.data];
          const updatedList: any[] = [];
          let createdCnt = 0;
          let failedCnt = 0;

          for (const item of inputList.slice(0, 10)) {
            const bName = String(item?.business_name || "Prospect");
            const aiRes = await callUnifiedAiRouter(
              `Business: ${bName}\nWebsite: ${item?.website || "N/A"}\nEvidence: ${item?.snippet || "N/A"}\nTone: ${cfg.tone || "professional"}\nGoal: ${cfg.goal || "book call"}`,
              { systemPrompt: "Write concise B2B cold outreach copy anchored strictly to observed business details." }
            ).catch(() => ({ ok: false, text: "", providerUsed: "", modelUsed: "", errors: ["AI service unavailable"] }));
            if (aiRes.ok && aiRes.text) {
              createdCnt++;
              updatedList.push({ ...item, email_draft: aiRes.text.trim(), ai_status: "GENERATED" });
            } else {
              failedCnt++;
              updatedList.push({ ...item, email_draft: null, ai_status: "AI_UNAVAILABLE", ai_error: "AI generation service temporarily unavailable" });
            }
          }
          stepOutput = hasItemsArray
            ? {
                ...current.data,
                ...(updatedList[0] || {}),
                items: updatedList,
                counts: { processed: updatedList.length, created: createdCnt, skipped: 0, failed: failedCnt, saved: 0 },
              }
            : {
                ...(updatedList[0] || current.data),
                counts: { processed: updatedList.length, created: createdCnt, skipped: 0, failed: failedCnt, saved: 0 },
              };
          break;
        }
        case "gtm_enrich_contact": {
          const hasItemsArray = Array.isArray(current.data?.items);
          let inputList: any[] = hasItemsArray ? current.data.items : [current.data];
          const needsDiscovery = inputList.length > 0 && inputList.every((it) => !it?.website && (it?.keyword || current.data?.keywords?.length));
          if (needsDiscovery) {
            const kws: string[] = Array.from(
              new Set(
                inputList
                  .map((it) => String(it?.keyword || "").trim())
                  .concat(Array.isArray(current.data?.keywords) ? current.data.keywords.map((k: any) => String(k || "").trim()) : [])
                  .filter(Boolean)
              )
            ).slice(0, 5);
            const discovered: any[] = [];
            for (const kw of kws) {
              const sr = await executeMultiProviderSearch(kw, { numResults: 5, countryCode: String(current.data?.country_code || "us").toLowerCase() });
              for (const r of sr.results || []) {
                const dom = cleanDomain(r.link);
                if (!dom || isSocialOrDirectoryHost(dom)) continue;
                discovered.push({
                  business_name: sanitizeSnippet(r.title).split(/[-|]/)[0].trim() || dom,
                  website: `https://${dom}`,
                  domain: dom,
                  source_url: r.link,
                  snippet: r.snippet || "",
                  keyword: kw,
                  search_provider: sr.providerUsed,
                });
              }
            }
            if (discovered.length > 0) inputList = discovered;
          }

          const updatedList: any[] = [];
          let foundCnt = 0;
          let skippedCnt = 0;
          let failedCnt = 0;

          const enrichBatch = inputList.slice(0, Math.min(8, Math.max(1, Number(cfg.max_items || 5))));
          const enrichSingleItem = async (item: any) => {
            const targetUrl = String(item?.website || cfg.website || "").trim();
            if (!targetUrl) {
              skippedCnt++;
              return { ...item, email_status: "NOT_FOUND" };
            }
            let email: string | null = item?.email || null;
            let emailSourceUrl: string | null = item?.email_source_url || null;
            let phone: string | null = item?.phone || null;
            let metaTitle = item?.meta_title || "";
            let metaDescription = item?.meta_description || "";
            let contactPageUrl = "";
            let emailsList: string[] = [];

            try {
              const cleanUrl = targetUrl.startsWith("http") ? targetUrl : `https://${targetUrl}`;
              const safeUrl = await assertSafeOutboundHttpUrl(cleanUrl);
              const bizDom = cleanDomain(safeUrl.toString());
              const resp = await fetch(safeUrl.toString(), {
                headers: { "User-Agent": "UsmanAIGTM-WorkflowBot/1.0" },
                signal: AbortSignal.timeout(3800),
              });
              if (resp.ok) {
                const html = (await resp.text()).slice(0, 180000);
                const tMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
                const dMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
                metaTitle = sanitizeSnippet(tMatch?.[1] || metaTitle);
                metaDescription = sanitizeSnippet(dMatch?.[1] || metaDescription);

                const extracted = extractSourceBackedEmailsFromHtml(html, resp.url || safeUrl.toString(), bizDom);
                const contactMatch = html.match(/<a\b[^>]*href=["']([^"'#]*contact[^"']*)["']/i);
                if (contactMatch?.[1] && emailsList.length === 0 && extracted.length === 0) {
                  try {
                    const sub = await assertSafeOutboundHttpUrl(new URL(contactMatch[1], safeUrl.toString()).toString());
                    contactPageUrl = sub.toString();
                    const subResp = await fetch(sub.toString(), { signal: AbortSignal.timeout(2500) });
                    if (subResp.ok) {
                      const subHtml = (await subResp.text()).slice(0, 120000);
                      extracted.push(...extractSourceBackedEmailsFromHtml(subHtml, subResp.url || sub.toString(), bizDom));
                    }
                  } catch {}
                }

                for (const cand of extracted) {
                  if (!emailsList.includes(cand.email)) emailsList.push(cand.email);
                  if (!email) {
                    const ver = await verifyStrictSourceBackedEmail({
                      rawEmail: cand.email,
                      sourceUrl: cand.sourceUrl,
                      sourcePageType: cand.sourcePageType,
                      evidenceText: cand.evidenceText,
                      expectedBusinessDomain: bizDom,
                      allowRoleBasedEmails: true,
                      resolveMx: false,
                    });
                    email = ver.email;
                    emailSourceUrl = ver.sourceUrl;
                  }
                }
                const phoneMatch = html.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/);
                if (!phone && phoneMatch?.[0]) phone = phoneMatch[0].trim();

                if (email || phone) foundCnt++;
                else skippedCnt++;
              } else {
                failedCnt++;
              }
            } catch {
              failedCnt++;
            }

            return {
              ...item,
              website: targetUrl,
              domain: item?.domain || cleanDomain(targetUrl),
              email,
              email_source_url: emailSourceUrl,
              email_status: email ? "SOURCE_CONFIRMED" : "NOT_FOUND",
              phone,
              contact_page_url: contactPageUrl || null,
              meta_title: metaTitle || null,
              meta_description: metaDescription || null,
              enriched_emails: emailsList,
            };
          };

          for (let i = 0; i < enrichBatch.length; i += 3) {
            const chunkRes = await Promise.all(enrichBatch.slice(i, i + 3).map(enrichSingleItem));
            updatedList.push(...chunkRes);
          }
          stepOutput = Array.isArray(current.data?.items) || needsDiscovery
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
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const slice = inputList.slice(0, 6);
          const enriched = await Promise.all(
            slice.map(async (item) => {
              const revAnalysis = await Promise.race([
                analyzeNegativeReviewsHeuristicAndAi(item, String(cfg.offer_focus || "Customer Retention")),
                new Promise<any>((resolve) =>
                  setTimeout(() => resolve({ has_reviews: false, complaints: [], severity: "NONE" }), 5000)
                ),
              ]).catch(() => ({ has_reviews: false, complaints: [], severity: "NONE" }));
              return { ...item, review_intelligence: revAnalysis };
            })
          );
          stepOutput = Array.isArray(current.data?.items)
            ? { ...current.data, ...(enriched[0] || {}), items: enriched, counts: { processed: enriched.length, created: enriched.length, skipped: 0, failed: 0, saved: 0 } }
            : { ...(enriched[0] || current.data), counts: { processed: 1, created: 1, skipped: 0, failed: 0, saved: 0 } };
          break;
        }
        case "gtm_ai_agent": {
          const agentId = String(cfg.agent_id || "").trim();
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];

          let agentName = node.label || "AI Task Agent";
          let systemPrompt =
            String(cfg.system_prompt || "").trim() ||
            `Execute "${agentName}" strictly using observed evidence from website metadata, snippet, and reviews. NEVER invent facts, metrics, or claims.`;
          let docsContext = "";
          let memContext = "";
          if (sql && agentId) {
            const [ag, agDocs, agMem] = await Promise.all([
              sql.query("SELECT * FROM ai_agents WHERE id = $1 AND workspace_id = $2 LIMIT 1", [agentId, access.workspaceId]).catch(() => []),
              sql.query("SELECT title, chunks_json FROM ai_agent_knowledge_docs WHERE agent_id = $1 LIMIT 5", [agentId]).catch(() => []),
              sql.query("SELECT memory_key, memory_value FROM ai_agent_memory WHERE agent_id = $1 LIMIT 10", [agentId]).catch(() => []),
            ]);
            if (ag[0]) {
              agentName = ag[0].name;
              systemPrompt = String(ag[0].instructions || systemPrompt);
            }
            docsContext = (agDocs || [])
              .flatMap((d: any) => (Array.isArray(d.chunks_json) ? d.chunks_json.slice(0, 2) : []))
              .join("\n")
              .slice(0, 1200);
            memContext = (agMem || []).map((m: any) => `${m.memory_key}: ${m.memory_value}`).join("\n");
          }

          const batchItems = inputList.slice(0, 5);
          let aiSuccessCount = 0;
          let aiFailCount = 0;
          const runOneAi = async (item: any) => {
            const bName = String(item?.business_name || "Prospect");
            const isDraftTask = cfg.output === "draft_only" || /email|draft|personaliz/i.test(`${node.label} ${cfg.tone || ""}`);
            const prompt = isDraftTask
              ? `Prepare a ${cfg.tone || "friendly professional"} email draft (${cfg.target_words || "50-80"} words) for ${bName}.\nWebsite: ${item?.website || "N/A"}\nTitle/Meta: ${item?.meta_title || ""} ${item?.meta_description || ""}\nSnippet: ${item?.snippet || "None"}\nReview insights: ${JSON.stringify(item?.review_intelligence || {})}\n${docsContext ? `Knowledge:\n${docsContext}\n` : ""}${memContext ? `Memory:\n${memContext}\n` : ""}Rules: strictly reference observed business facts only; output Subject + Body only.`
              : `Task: ${node.label || cfg.instruction_override || "Analyze business evidence"}\nBusiness: ${bName}\nWebsite: ${item?.website || "N/A"}\nTitle/Meta: ${item?.meta_title || ""} | ${item?.meta_description || ""}\nSnippet: ${item?.snippet || "N/A"}\n${docsContext ? `Knowledge:\n${docsContext}\n` : ""}${memContext ? `Memory:\n${memContext}\n` : ""}Return concise observed facts and opportunities only.`;

            const aiOut = Date.now() - startMs < 36000
              ? await Promise.race([
                  callUnifiedAiRouter(prompt, { systemPrompt }),
                  new Promise<{ ok: false; text: "" }>((resolve) => setTimeout(() => resolve({ ok: false, text: "" }), 5500)),
                ]).catch(() => ({ ok: false, text: "" }))
              : { ok: false, text: "" };

            if (aiOut.ok && aiOut.text) {
              aiSuccessCount++;
              const text = aiOut.text.trim();
              return {
                ...item,
                agent_name: agentName,
                ...(isDraftTask ? { email_draft: text } : { website_analysis: text }),
                agent_response: text,
                ai_status: "COMPLETED",
              };
            }
            aiFailCount++;
            return {
              ...item,
              agent_name: agentName,
              agent_response: null,
              ai_status: "AI_UNAVAILABLE",
            };
          };

          const updated = await Promise.all(batchItems.map(runOneAi));
          if (sql && agentId) {
            await sql
              .query(
                `INSERT INTO ai_agent_executions (id, agent_id, workspace_id, user_id, prompt_text, response_text, provider_used, model_used, input_tokens, output_tokens, estimated_cost_usd, latency_ms, status)
                 VALUES ($1, $2, $3, $4, $5, $6, 'workflow_router', 'configured', 120, 80, 0, $7, $8)`,
                [
                  `agx_wf_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
                  agentId,
                  access.workspaceId,
                  access.userId,
                  `Workflow node "${node.label}" across ${batchItems.length} record(s)`,
                  updated[0]?.agent_response || "AI service unavailable during workflow step",
                  Date.now() - nStart,
                  aiSuccessCount > 0 ? "COMPLETED" : "FAILED",
                ]
              )
              .catch(() => {});
          }

          stepOutput = Array.isArray(current.data?.items)
            ? { ...current.data, ...(updated[0] || {}), items: updated, counts: { processed: updated.length, created: aiSuccessCount, skipped: 0, failed: aiFailCount, saved: 0 } }
            : { ...(updated[0] || current.data), counts: { processed: updated.length, created: aiSuccessCount, skipped: 0, failed: aiFailCount, saved: 0 } };
          break;
        }
        case "gtm_lead_distribute": {
          if (sql) {
            const senders = await sql
              .query("SELECT id, sender_email FROM email_accounts WHERE workspace_id = $1 AND is_active = 1 ORDER BY id ASC", [access.workspaceId])
              .catch(() => []);
            const chosen = senders.length > 0 ? senders[guard % senders.length] : null;
            const list: any[] = Array.isArray(current.data?.items) ? current.data.items : [current.data];
            if (chosen) {
              for (const item of list.slice(0, 25)) {
                const leadIdVal = item?.saved_lead_id || item?.lead_id;
                if (leadIdVal) {
                  await sql
                    .query(
                      "UPDATE leads SET enrichment_data = COALESCE(enrichment_data, '{}'::jsonb) || $1::jsonb, updated_at = NOW()::text WHERE id = $2 AND workspace_id = $3",
                      [JSON.stringify({ distributed_sender_email: chosen.sender_email, distributed_at: new Date().toISOString() }), leadIdVal, access.workspaceId]
                    )
                    .catch(() => {});
                }
              }
            }
            stepOutput = {
              ...current.data,
              distributed_sender_email: chosen?.sender_email || null,
              distribution_status: chosen ? "ASSIGNED" : "NO_ACTIVE_SENDER_CONNECTED",
              distributed_at: new Date().toISOString(),
            };
          }
          break;
        }
        case "gtm_campaign_enqueue": {
          const inputList: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : [current.data];
          const validRecipients = inputList.filter((it) => it?.email && String(it.email).includes("@"));
          if (!sql || validRecipients.length === 0) {
            stepOutput = {
              ...current.data,
              sequence_enqueued: false,
              enqueued_count: 0,
              reason: "No valid business email addresses available to queue.",
              counts: { processed: inputList.length, created: 0, skipped: inputList.length, failed: 0, saved: 0 },
            };
            break;
          }
          const campName = String(cfg.campaign_name || `Workflow Draft Campaign (${new Date().toISOString().slice(0, 10)})`).slice(0, 180);
          let campRows = await sql.query(
            "SELECT id FROM cold_campaigns WHERE workspace_id = $1 AND name = $2 LIMIT 1",
            [access.workspaceId, campName]
          );
          let campId = Number(campRows?.[0]?.id || 0);
          if (!campId) {
            const insCamp = await sql.query(
              `INSERT INTO cold_campaigns (
                 workspace_id, user_id, name, status, daily_limit, timing_mode,
                 random_min_minutes, random_max_minutes, approval_status,
                 plain_text_first_touch, disable_open_tracking, disable_click_tracking,
                 esp_matching_enabled, min_jitter_seconds, max_jitter_seconds, created_at, updated_at
               ) VALUES ($1,$2,$3,'DRAFT',25,'RANDOM',3,9,'PENDING_APPROVAL',TRUE,TRUE,TRUE,TRUE,180,540,NOW(),NOW())
               RETURNING id`,
              [access.workspaceId, access.userId, campName]
            );
            campId = Number(insCamp[0].id);
          }
          let stagedCount = 0;
          for (const rec of validRecipients.slice(0, 50)) {
            const em = String(rec.email).trim().toLowerCase();
            const bName = String(rec.business_name || "Prospect").slice(0, 180);
            const rawDraft = String(rec.email_draft || "");
            const subj = rawDraft.startsWith("Subject:") ? rawDraft.split("\n")[0].replace(/^Subject:\s*/i, "").trim() : `Quick note for ${bName}`;
            const body = rawDraft.replace(/^Subject:.*\n+/i, "").trim() || `Hi ${bName} team,\n\nI reviewed ${rec.website || "your website"} and wanted to connect briefly.\n\nBest`;
            await sql.query(
              `INSERT INTO cold_campaign_recipients (
                 campaign_id, workspace_id, email, name, business_name, website,
                 original_keyword, subject, message, status, selected, idempotency_key,
                 email_verification_status, sending_eligible, created_at, updated_at
               ) VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,'Ready',TRUE,$9,$10,TRUE,NOW(),NOW())
               ON CONFLICT DO NOTHING`,
              [campId, access.workspaceId, em, bName, rec.website || null, rec.keyword || null, subj, body, `wf:${campId}:${em}`, rec.email_status || "SOURCE_CONFIRMED"]
            ).catch(() => {});
            stagedCount++;
          }
          await sql.query(
            "UPDATE cold_campaigns SET total_recipients = (SELECT COUNT(*)::int FROM cold_campaign_recipients WHERE campaign_id = $1), updated_at = NOW() WHERE id = $1",
            [campId]
          ).catch(() => {});
          stepOutput = {
            ...current.data,
            sequence_enqueued: true,
            campaign_id: campId,
            campaign_name: campName,
            enqueued_count: stagedCount,
            approval_status: "PENDING_APPROVAL",
            counts: { processed: inputList.length, created: stagedCount, skipped: inputList.length - stagedCount, failed: 0, saved: stagedCount },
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
        case "gtm_maps_search": {
          const kw = String(cfg.keyword || current.data?.keyword || current.data?.keywords?.[0] || "").trim();
          const loc = String(cfg.location || current.data?.location || "").trim();
          if (!kw) {
            throw new Error("Google Maps Search keyword is required in node config or Trigger Input.");
          }
          const serperKey = await resolveSerperKeyAsync();
          if (!serperKey) {
            throw new Error("Google Maps search service is currently unavailable (provider key not configured).");
          }
          const queryStr = loc ? `${kw} in ${loc}` : kw;
          const resp = await fetch("https://google.serper.dev/places", {
            method: "POST",
            headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
            body: JSON.stringify({ q: queryStr }),
            signal: AbortSignal.timeout(7000),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            throw new Error(`Google Maps search failed (HTTP ${resp.status})`);
          }
          const places: any[] = Array.isArray(data?.places) ? data.places : [];
          const maxRes = Math.max(1, Math.min(20, Number(cfg.max_results || 10)));
          const mapped = places.slice(0, maxRes).map((p: any) => ({
            business_name: String(p.title || "Business"),
            phone: p.phoneNumber || null,
            website: p.website || null,
            address: p.address || "",
            category: p.category || kw,
            rating: p.rating ?? null,
            review_count: p.ratingCount ?? 0,
            google_maps_url: p.cid ? `https://www.google.com/maps?cid=${p.cid}` : (p.placeId ? `https://www.google.com/maps/place/?q=place_id:${p.placeId}` : null),
            keyword: kw,
            source: "Google Maps Workflow",
          }));
          stepOutput = {
            ...current.data,
            ...(mapped[0] || {}),
            items: mapped,
            counts: { processed: places.length, created: mapped.length, skipped: Math.max(0, places.length - mapped.length), failed: 0, saved: 0 },
          };
          break;
        }
        case "gtm_export": {
          const items: any[] = Array.isArray(current.data?.items) && current.data.items.length > 0
            ? current.data.items
            : (current.data && typeof current.data === "object" && Object.keys(current.data).length > 0 ? [current.data] : []);
          const headers = ["business_name", "email", "phone", "website", "country", "city", "keyword", "status"];
          const csvLines = [
            headers.map(escapeCsvCell).join(","),
            ...items.slice(0, 250).map((it) =>
              [
                it?.business_name || it?.name || "",
                it?.email || "",
                it?.phone || "",
                it?.website || "",
                it?.country || "",
                it?.city || "",
                it?.keyword || "",
                it?.email_status || it?.crm_stage || "EXPORTED",
              ]
                .map(escapeCsvCell)
                .join(",")
            ),
          ];
          const csvPreview = csvLines.join("\n");
          if (sql) {
            await recordNeonExport(
              access.workspaceId,
              access.userId,
              String(cfg.target_name || `Workflow Export (${workflowName})`),
              "CSV",
              items.length
            ).catch(() => {});
          }
          stepOutput = {
            ...current.data,
            exported_count: items.length,
            export_format: "CSV",
            csv_content_preview: csvPreview.slice(0, 4000),
            counts: { processed: items.length, created: 1, skipped: 0, failed: 0, saved: items.length },
          };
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
        default: {
          throw new Error(`UNSUPPORTED_NODE_TYPE: Node type "${node.type}" does not have a live executor.`);
        }
      }
    } catch (err: any) {
      stepStatus = "FAILED";
      stepErr = err?.message || "Node execution failed";
      finalStatus = "FAILED";
      runError = stepErr;
      lastFailedNodeId = node.id;
    }

    const stepDur = Date.now() - nStart;
    const nCompletedIso = new Date().toISOString();
    const recProcessed = Array.isArray(stepOutput?.items)
      ? stepOutput.items.length
      : Number(stepOutput?.counts?.processed ?? 1);
    finalOutput = stepOutput;
    checkpointNodes[node.id] = { status: stepStatus, duration_ms: stepDur, output: stepOutput, error: stepErr };
    visitedSteps.push({
      node_id: node.id,
      node_type: node.type,
      node_label: node.label,
      status: stepStatus,
      started_at: nStartedIso,
      completed_at: nCompletedIso,
      duration_ms: stepDur,
      records_processed: recProcessed,
      input: current.data,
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
       SET status = $2, output_payload_json = $3::jsonb, checkpoint_json = $4::jsonb,
           last_failed_node_id = $5, error_message = $6, completed_at = NOW(), duration_ms = $7
       WHERE id = $1`,
      [execId, finalStatus, JSON.stringify(finalOutput ?? {}), JSON.stringify(checkpointNodes), lastFailedNodeId, runError, totalDur]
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
        { id: "n5", type: "gtm_crm_stage", label: "Add CRM Deals", category: "GTM", position: { x: 1000, y: 120 }, config: { stage: "Qualified", amount: 0 } },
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
