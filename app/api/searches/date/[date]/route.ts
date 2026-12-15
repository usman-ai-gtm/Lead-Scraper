import { NextResponse } from "next/server";
import { getNeonLeadsForDate, isNeonConfigured } from "@/lib/neon-db";
import { getCurrentUserFromRequest, verifyClientActiveSubscription, getServerlessLeadsForDate } from "@/lib/serverless-auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { date: string } }) {
  const currentUser = getCurrentUserFromRequest(req);
  if (!currentUser) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  const subCheck = await verifyClientActiveSubscription(currentUser);
  if (!subCheck.allowed) {
    return NextResponse.json({ detail: subCheck.message }, { status: subCheck.statusCode || 403 });
  }
  const workspaceId = Number(subCheck.userRecord?.workspace_id || currentUser.workspace_id || 0);
  const dateStr = decodeURIComponent(params.date);

  const leads = isNeonConfigured()
    ? await getNeonLeadsForDate(workspaceId, dateStr).catch(() => getServerlessLeadsForDate(workspaceId, dateStr))
    : getServerlessLeadsForDate(workspaceId, dateStr);

  return NextResponse.json({
    status: "success",
    workspace_id: workspaceId,
    date: dateStr,
    count: leads.length,
    leads,
  });
}
