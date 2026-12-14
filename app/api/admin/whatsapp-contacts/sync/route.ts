import { NextResponse } from "next/server";
import { verifyStrictOwnerModule, getOwnerModuleSql } from "@/lib/owner-only-auth";
import { syncOwnerContactsFromSources } from "@/lib/whatsapp-contacts-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const auth = await verifyStrictOwnerModule(req, "whatsapp_contacts_management");
  if (!auth.ok) return NextResponse.json({ detail: auth.detail }, { status: auth.status });

  const body = await req.json().catch(() => ({}));
  const mode = body.mode === "INCREMENTAL" ? "INCREMENTAL" : "FULL_CHUNK";
  const chunkLimit = Math.max(100, Math.min(1800, Number(body.chunk_limit || 1200)));

  const sql = getOwnerModuleSql()!;
  const result = await syncOwnerContactsFromSources(sql, {
    ownerUserId: auth.ownerUser.id,
    workspaceId: auth.workspaceId || 5,
    mode,
    chunkLimit,
  });

  return NextResponse.json({ synced: true, ...result });
}
