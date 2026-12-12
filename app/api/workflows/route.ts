import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import crypto from "node:crypto";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";
import {
  WORKFLOW_NODE_CATALOG,
  getDefaultWorkflowTemplates,
  getNodeCatalogMeta,
  normalizeWorkflowNodeType,
  validateWorkflowGraphForEntitlements,
} from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: "/api/workflows" });
  if (!gate.allowed) {
    return NextResponse.json(
      {
        detail: gate.detail,
        code: "ENTITLEMENT_REQUIRED",
        node_catalog: WORKFLOW_NODE_CATALOG,
        templates: getDefaultWorkflowTemplates(),
      },
      { status: gate.statusCode }
    );
  }

  const sql = isNeonConfigured() ? getNeonSql() : null;
  if (!sql) {
    return NextResponse.json({
      workflows: [],
      node_catalog: WORKFLOW_NODE_CATALOG,
      templates: getDefaultWorkflowTemplates(),
      access: gate.access,
    });
  }

  const [workflows, executions] = await Promise.all([
    sql.query(
      "SELECT * FROM workflow_definitions WHERE workspace_id = $1 ORDER BY updated_at DESC",
      [gate.access.workspaceId]
    ),
    sql.query(
      `SELECT we.id, we.workflow_id, wd.name AS workflow_name, we.trigger_source, we.status, we.duration_ms,
              we.started_at, we.completed_at, we.error_message, we.last_failed_node_id, we.checkpoint_json
       FROM workflow_executions we
       LEFT JOIN workflow_definitions wd ON wd.id = we.workflow_id
       WHERE we.workspace_id = $1
       ORDER BY we.started_at DESC LIMIT 30`,
      [gate.access.workspaceId]
    ),
  ]);

  return NextResponse.json({
    workflows,
    executions,
    node_catalog: WORKFLOW_NODE_CATALOG,
    templates: getDefaultWorkflowTemplates(),
    quotas: gate.access.quotas,
    features: gate.access.features,
  });
}

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "workflow_builder", { routePath: "/api/workflows" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }
  if (!isNeonConfigured()) {
    return NextResponse.json({ detail: "Database unavailable" }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 160);
  const description = String(body.description || "").trim().slice(0, 500);
  const rawNodes = Array.isArray(body.nodes) ? body.nodes : [];
  const nodes = rawNodes.map((n: any) => {
    const canonical = normalizeWorkflowNodeType(n?.type || "");
    const meta = getNodeCatalogMeta(canonical);
    return { ...n, type: canonical, category: n?.category || meta?.category || "GTM" };
  });
  const edges = Array.isArray(body.edges) ? body.edges : [];
  const rawStatus = String(body.status || (body.is_active ? "ACTIVE" : "DRAFT")).toUpperCase();
  const status = ["DRAFT", "ACTIVE", "PAUSED", "DISABLED"].includes(rawStatus) ? rawStatus : "DRAFT";
  const isActive = status === "ACTIVE";
  const triggerType = String(body.trigger_type || "MANUAL").toUpperCase();

  if (!name) {
    return NextResponse.json({ detail: "Workflow name is required" }, { status: 400 });
  }

  // Enforce node-level entitlements BEFORE saving to DB
  const graphValidation = validateWorkflowGraphForEntitlements(nodes, gate.access);
  if (!graphValidation.ok) {
    return NextResponse.json(
      {
        detail: graphValidation.detail,
        blocked_node_type: graphValidation.blockedNodeType,
        missing_feature: graphValidation.missingFeature,
      },
      { status: graphValidation.missingFeature ? 403 : 400 }
    );
  }

  const sql = getNeonSql()!;

  // Check active workflow count limit when creating as active
  if (isActive && !gate.access.isMasterOwner) {
    const activeLimit = gate.access.quotas?.active_workflows?.limit ?? 0;
    const activeCount = gate.access.quotas?.active_workflows?.used ?? 0;
    if (activeLimit >= 0 && activeCount >= activeLimit) {
      return NextResponse.json(
        {
          detail: `Active workflow limit reached (${activeCount}/${activeLimit}) on ${gate.access.planName}. Deactivate another workflow or upgrade.`,
          code: "WORKFLOW_QUOTA_EXCEEDED",
        },
        { status: 403 }
      );
    }
  }

  const wfId = `wf_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const inserted = await sql.query(
    `INSERT INTO workflow_definitions (
       id, workspace_id, owner_user_id, name, description, trigger_type, is_active, status, current_version, nodes_json, edges_json
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9::jsonb, $10::jsonb)
     RETURNING *`,
    [
      wfId,
      gate.access.workspaceId,
      gate.access.userId,
      name,
      description,
      triggerType,
      isActive,
      status,
      JSON.stringify(nodes),
      JSON.stringify(edges),
    ]
  );

  await sql.query(
    `INSERT INTO workflow_versions (workflow_id, version_number, nodes_json, edges_json, created_by_user_id, change_summary)
     VALUES ($1, 1, $2::jsonb, $3::jsonb, $4, 'Initial version')`,
    [wfId, JSON.stringify(nodes), JSON.stringify(edges), gate.access.userId]
  );

  // Create inbound webhook token if workflow uses webhook trigger & entitled
  let webhookToken: string | null = null;
  if (gate.access.features.workflow_webhooks_http) {
    webhookToken = `wht_${crypto.randomBytes(16).toString("hex")}`;
    await sql.query(
      `INSERT INTO workflow_webhook_tokens (token, workflow_id, workspace_id) VALUES ($1, $2, $3)`,
      [webhookToken, wfId, gate.access.workspaceId]
    );
  }

  return NextResponse.json({
    status: "success",
    workflow: inserted[0],
    webhook_token: webhookToken,
  });
}
