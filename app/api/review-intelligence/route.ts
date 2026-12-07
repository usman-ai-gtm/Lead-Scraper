import { NextResponse } from "next/server";
import { requireV3Feature } from "@/lib/v3-entitlements";
import { analyzeNegativeReviewsHeuristicAndAi } from "@/lib/workflow-engine";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const gate = await requireV3Feature(req, "negative_review_intelligence", { routePath: "/api/review-intelligence" });
  if (!gate.allowed) {
    return NextResponse.json({ detail: gate.detail, code: "ENTITLEMENT_REQUIRED" }, { status: gate.statusCode });
  }

  const body = await req.json().catch(() => ({}));
  const businessName = String(body.business_name || "").trim();
  const reviewsText = String(body.reviews_text || "").trim();
  if (!businessName && !reviewsText) {
    return NextResponse.json({ detail: "Supply business_name and/or reviews_text to analyze." }, { status: 400 });
  }

  const analysis = await analyzeNegativeReviewsHeuristicAndAi(
    {
      business_name: businessName || "Target Business",
      rating: body.rating,
      reviews_text: reviewsText,
    },
    String(body.offer_focus || "Customer Retention & Automation")
  );

  return NextResponse.json({ status: "success", analysis });
}
