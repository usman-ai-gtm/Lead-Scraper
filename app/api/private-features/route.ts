import { NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/serverless-auth";
import { listAccessiblePrivateFeatures } from "@/lib/private-features";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ detail: "Authentication required" }, { status: 401 });
  }
  try {
    const features = await listAccessiblePrivateFeatures(user);
    return NextResponse.json({ features });
  } catch (e: any) {
    return NextResponse.json({ detail: e?.message || "Failed to load features" }, { status: 500 });
  }
}
