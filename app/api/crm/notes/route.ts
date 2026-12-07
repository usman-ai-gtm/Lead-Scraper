import { NextResponse } from "next/server";
import { unstable_noStore as noStore } from "next/cache";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { requireV3Feature } from "@/lib/v3-entitlements";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  noStore();
  const gate = await requireV3Feature(req, "advanced_crm", { routePath: "/api/crm/notes" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ notes: [] });

  const sql = getNeonSql()!;
  const notes = await sql.query(
    `SELECT n.*, u.username AS author_name, d.title AS deal_title
     FROM crm_notes_tasks n
     LEFT JOIN users u ON u.id = n.author_user_id
     LEFT JOIN crm_deals d ON d.id = n.deal_id
     WHERE n.workspace_id = $1
     ORDER BY n.created_at DESC LIMIT 80`,
    [gate.access.workspaceId]
  );
  return NextResponse.json({ notes });
}

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "advanced_crm", { routePath: "/api/crm/notes" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const content = String(body.content || "").trim();
  const entryType = ["NOTE", "TASK", "CALL"].includes(String(body.entry_type || "NOTE").toUpperCase())
    ? String(body.entry_type || "NOTE").toUpperCase()
    : "NOTE";
  const dealId = body.deal_id ? parseInt(String(body.deal_id), 10) : null;
  const dueDate = body.due_date ? new Date(body.due_date).toISOString() : null;
  if (!content) return NextResponse.json({ detail: "Note or task content is required" }, { status: 400 });

  const sql = getNeonSql()!;
  const ins = await sql.query(
    `INSERT INTO crm_notes_tasks (workspace_id, deal_id, author_user_id, entry_type, content, due_date)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
     RETURNING *`,
    [gate.access.workspaceId, dealId, gate.access.userId, entryType, content, dueDate]
  );
  return NextResponse.json({ status: "success", entry: ins[0] }, { status: 201 });
}

export async function PATCH(req: Request) {
  const gate = await requireV3Feature(req, "advanced_crm", { routePath: "/api/crm/notes" });
  if (!gate.allowed) return NextResponse.json({ detail: gate.detail }, { status: gate.statusCode });
  if (!isNeonConfigured()) return NextResponse.json({ detail: "DB unavailable" }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const id = parseInt(String(body.id || ""), 10);
  if (Number.isNaN(id)) return NextResponse.json({ detail: "Valid note id required" }, { status: 400 });

  const sql = getNeonSql()!;
  const upd = await sql.query(
    `UPDATE crm_notes_tasks SET is_completed = $3, updated_at = NOW() WHERE id = $1 AND workspace_id = $2 RETURNING *`,
    [id, gate.access.workspaceId, Boolean(body.is_completed)]
  );
  return NextResponse.json({ status: "success", entry: upd[0] || null });
}
