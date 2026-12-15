import { NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";
import { sanitizeSpreadsheetCell, escapeCsvCell } from "@/lib/export-formatter";
import { buildStandardPdfBuffer } from "@/lib/pdf-table-export";
import {
  CRM_PAYMENT_STATUSES,
  isConfirmedRevenueDeal,
  isExcludedFromPipeline,
} from "@/lib/crm-helpers";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id || 0);
  if (!workspaceId) {
    return NextResponse.json({ detail: "Workspace required" }, { status: 400 });
  }

  const isOwner =
    String(subCheck.userRecord?.account_type || "").toUpperCase() === "MASTER_OWNER" ||
    String(subCheck.userRecord?.role || "").toUpperCase() === "SUPER_ADMIN";

  const { searchParams } = new URL(req.url);
  const format = String(searchParams.get("format") || "").toLowerCase();
  const includeLegacy = searchParams.get("include_legacy") === "true";

  if (!isNeonConfigured()) {
    return NextResponse.json({
      status: "success",
      deals: [],
      legacy_deals: [],
      count: 0,
      summary: { total_deals: 0, pipeline_value: 0, confirmed_revenue: 0, pending_payments_count: 0, pending_payments_amount: 0, legacy_count: 0 },
      clients: [],
      payment_requests: [],
    });
  }

  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ status: "success", deals: [], legacy_deals: [], count: 0 });
  }

  try {
    const deals = await sql.query(
      `SELECT d.*,
              l.business_name as company_name, l.email as contact_email, l.phone as contact_phone,
              l.website, l.lead_score, l.final_lead_score, l.qualification_level,
              l.buying_intent_score, l.buying_intent_level, l.buying_intent_category,
              cu.full_name as client_name, cu.email as client_email
       FROM crm_deals d
       LEFT JOIN leads l ON d.lead_id = l.id AND l.workspace_id = d.workspace_id
       LEFT JOIN users cu ON d.client_user_id = cu.id
       WHERE d.workspace_id = $1
       ORDER BY d.id DESC`,
      [workspaceId]
    );

    const mapDeal = (d: any) => ({
      id: d.id,
      workspace_id: d.workspace_id,
      title: d.title || "Opportunity",
      company_name: d.company_name || d.title?.split(" - ")[0] || "Account",
      amount: Number(d.amount) || 0,
      currency: d.currency || "USD",
      stage: d.stage || "New Lead",
      win_probability: Number(d.probability ?? 0),
      contact_name: d.owner || "",
      contact_email: d.contact_email || null,
      contact_phone: d.contact_phone || null,
      website: d.website || null,
      expected_close_date: d.expected_close_date || null,
      payment_status: d.payment_status || "UNPAID",
      payment_method: d.payment_method || null,
      deal_date: d.deal_date
        ? (d.deal_date instanceof Date ? d.deal_date.toISOString().slice(0, 10) : String(d.deal_date).slice(0, 10))
        : null,
      notes: d.notes || null,
      client_user_id: d.client_user_id ? Number(d.client_user_id) : null,
      client_name: d.client_name || null,
      client_email: d.client_email || null,
      is_manual: Boolean(d.is_manual),
      is_legacy_unverified: Boolean(d.is_legacy_unverified),
      source: d.source || "Outreach",
      created_at: d.created_at,
      lead_score: d.lead_score != null ? Number(d.lead_score) : undefined,
      final_lead_score: d.final_lead_score != null ? Number(d.final_lead_score) : undefined,
      qualification_level: d.qualification_level || undefined,
      buying_intent_score: d.buying_intent_score != null ? Number(d.buying_intent_score) : undefined,
      buying_intent_level: d.buying_intent_level || undefined,
      buying_intent_category: d.buying_intent_category || undefined,
    });

    const allMapped = (deals || []).map(mapDeal);
    const activeDeals = allMapped.filter((d) => !d.is_legacy_unverified);
    const legacyDeals = allMapped.filter((d) => d.is_legacy_unverified);

    if (format === "csv" || format === "xlsx" || format === "pdf") {
      const exportRows = activeDeals.map((d) => ({
        id: d.id,
        title: d.title,
        company_name: d.company_name,
        client: d.client_name || d.contact_name || "-",
        stage: d.stage,
        payment_status: d.payment_status,
        payment_method: d.payment_method || "-",
        amount: `${d.currency} ${d.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        deal_date: d.deal_date || String(d.created_at || "").slice(0, 10),
        notes: d.notes || "-",
      }));

      if (format === "pdf") {
        const pdfBuf = buildStandardPdfBuffer({
          title: "USMAN AI GTM — CRM Deals & Payment Ledger",
          subtitle: `Workspace #${workspaceId} • Active Verified Deals`,
          filenamePrefix: "crm_deals_report",
          orientation: "landscape",
          columns: [
            { header: "ID", key: "id", width: 12 },
            { header: "Deal Title", key: "title", width: 50 },
            { header: "Company", key: "company_name", width: 38 },
            { header: "Client / Contact", key: "client", width: 36 },
            { header: "Stage", key: "stage", width: 22 },
            { header: "Payment Status", key: "payment_status", width: 26 },
            { header: "Method", key: "payment_method", width: 22 },
            { header: "Amount", key: "amount", width: 26 },
            { header: "Date", key: "deal_date", width: 22 },
            { header: "Notes", key: "notes", width: 35 },
          ],
          rows: exportRows,
        });
        return new NextResponse(new Uint8Array(pdfBuf), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="crm_deals_${Date.now()}.pdf"`,
          },
        });
      }

      if (format === "xlsx") {
        const ws = XLSX.utils.json_to_sheet(
          exportRows.map((r) => ({
            ID: r.id,
            Title: sanitizeSpreadsheetCell(r.title),
            Company: sanitizeSpreadsheetCell(r.company_name),
            Client: sanitizeSpreadsheetCell(r.client),
            Stage: sanitizeSpreadsheetCell(r.stage),
            "Payment Status": sanitizeSpreadsheetCell(r.payment_status),
            "Payment Method": sanitizeSpreadsheetCell(r.payment_method),
            Amount: sanitizeSpreadsheetCell(r.amount),
            Date: sanitizeSpreadsheetCell(r.deal_date),
            Notes: sanitizeSpreadsheetCell(r.notes),
          }))
        );
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "CRM Deals");
        const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
        return new NextResponse(new Uint8Array(buf), {
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="crm_deals_${Date.now()}.xlsx"`,
          },
        });
      }

      const csvHeaders = ["ID", "Title", "Company", "Client", "Stage", "Payment Status", "Payment Method", "Amount", "Deal Date", "Notes"];
      const csvLines = [
        csvHeaders.map((h) => escapeCsvCell(h)).join(","),
        ...exportRows.map((r) =>
          [r.id, r.title, r.company_name, r.client, r.stage, r.payment_status, r.payment_method, r.amount, r.deal_date, r.notes]
            .map((v) => escapeCsvCell(sanitizeSpreadsheetCell(v)))
            .join(",")
        ),
      ].join("\r\n");
      return new NextResponse("\uFEFF" + csvLines, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="crm_deals_${Date.now()}.csv"`,
        },
      });
    }

    // Strict financial calculation: zero fake deals, zero pending counted as revenue
    let pipelineValue = 0;
    let confirmedRevenue = 0;
    let pendingCount = 0;
    let pendingAmount = 0;

    for (const d of activeDeals) {
      if (!isExcludedFromPipeline(d)) {
        pipelineValue += d.amount;
      }
      if (isConfirmedRevenueDeal(d)) {
        confirmedRevenue += d.amount;
      }
      if (String(d.payment_status || "").toLowerCase() === "pending") {
        pendingCount++;
        pendingAmount += d.amount;
      }
    }

    let clientsList: any[] = [];
    let paymentRequests: any[] = [];

    if (isOwner) {
      clientsList = await sql
        .query(
          `SELECT id, full_name, email, plan, status
           FROM users
           WHERE role NOT IN ('SUPER_ADMIN', 'ADMIN') AND COALESCE(account_type, '') != 'MASTER_OWNER'
           ORDER BY full_name ASC NULLS LAST, id DESC
           LIMIT 200`
        )
        .catch(() => []);

      paymentRequests = await sql
        .query(
          `SELECT id, user_id, workspace_id, username, email, request_code, requested_plan, requested_plan_key,
                  plan_label, billing_interval, billing_currency, currency, agreed_price_usd, quoted_amount,
                  payment_method_name, payment_reference, status, admin_notes, reviewed_at, created_at
           FROM payment_submissions
           ORDER BY created_at DESC
           LIMIT 50`
        )
        .catch(() => []);
    } else {
      paymentRequests = await sql
        .query(
          `SELECT id, user_id, request_code, requested_plan, plan_label, billing_interval, billing_currency,
                  currency, agreed_price_usd, quoted_amount, payment_method_name, payment_reference, status,
                  admin_notes, reviewed_at, created_at
           FROM payment_submissions
           WHERE user_id = $1
           ORDER BY created_at DESC
           LIMIT 25`,
          [subCheck.userRecord?.id || user.id]
        )
        .catch(() => []);
    }

    return NextResponse.json({
      status: "success",
      deals: activeDeals,
      legacy_deals: includeLegacy ? legacyDeals : [],
      count: activeDeals.length,
      summary: {
        total_deals: activeDeals.length,
        pipeline_value: pipelineValue,
        confirmed_revenue: confirmedRevenue,
        pending_payments_count: pendingCount,
        pending_payments_amount: pendingAmount,
        legacy_count: legacyDeals.length,
      },
      clients: clientsList,
      payment_requests: paymentRequests,
    });
  } catch (err: any) {
    console.error("[CRM Deals GET Error]:", err);
    return NextResponse.json({ status: "success", deals: [], legacy_deals: [], count: 0 });
  }
}

export async function POST(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(user, "saved_leads");
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }

  const workspaceId = Number(subCheck.userRecord?.workspace_id || user.workspace_id || 0);
  if (!workspaceId) {
    return NextResponse.json({ error: "Workspace required" }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const title = String(body.title || "").trim();
  const companyName = String(body.company_name || "").trim();
  const rawAmount = Number(body.amount);
  const amount = Number.isFinite(rawAmount) && rawAmount >= 0 ? Number(rawAmount.toFixed(2)) : 0;
  const currency = String(body.currency || "USD").toUpperCase() === "PKR" ? "PKR" : "USD";
  const stage = String(body.stage || "New Lead").trim();
  const rawProb = Number(body.probability ?? body.win_probability);
  const probability = Number.isFinite(rawProb) ? Math.min(100, Math.max(0, Math.round(rawProb))) : 0;
  const leadId = body.lead_id ? Number(body.lead_id) : null;
  const clientUserId = body.client_user_id ? Number(body.client_user_id) : null;
  const paymentStatusRaw = String(body.payment_status || "UNPAID").trim();
  const paymentStatus = (CRM_PAYMENT_STATUSES as readonly string[]).includes(paymentStatusRaw)
    ? paymentStatusRaw
    : "UNPAID";
  const paymentMethod = body.payment_method ? String(body.payment_method).trim() : null;
  const dealDate = body.deal_date ? String(body.deal_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
  const notes = body.notes ? String(body.notes).trim() : null;
  const expectedCloseDate = body.expected_close_date ? String(body.expected_close_date).slice(0, 10) : null;
  const owner = String(body.contact_name || subCheck.userRecord?.full_name || user.full_name || "Owner").trim();

  if (!title && !companyName) {
    return NextResponse.json({ error: "Deal title or company name is required" }, { status: 400 });
  }

  const effectiveTitle = title || `${companyName} Deal`;

  if (!isNeonConfigured()) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  const sql = getNeonSql();
  if (!sql) {
    return NextResponse.json({ error: "Database connection failed" }, { status: 503 });
  }

  try {
    const now = new Date().toISOString();
    const expectedValue = Number(((amount * probability) / 100).toFixed(2));
    const rows = await sql.query(
      `INSERT INTO crm_deals (
        workspace_id, title, lead_id, stage, amount, currency, probability,
        expected_value, expected_close_date, owner, source,
        payment_status, payment_method, deal_date, notes, client_user_id, is_manual, is_legacy_unverified,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14::date, $15, $16, TRUE, FALSE,
        $17, $17
      ) RETURNING *`,
      [
        workspaceId,
        effectiveTitle,
        leadId,
        stage,
        amount,
        currency,
        probability,
        expectedValue,
        expectedCloseDate,
        owner,
        String(body.source || "Manual Deal"),
        paymentStatus,
        paymentMethod,
        dealDate,
        notes,
        clientUserId,
        now,
      ]
    );

    return NextResponse.json({
      status: "success",
      deal_id: rows[0]?.id,
      deal: rows[0],
      message: "Deal saved to database.",
    });
  } catch (err: any) {
    console.error("[CRM Deals POST Error]:", err);
    return NextResponse.json({ error: err?.message || "Failed to create deal" }, { status: 500 });
  }
}
