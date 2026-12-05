import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const csvContent =
    "\uFEFF" +
    [
      "email,subject,message,name",
      'client1@example.com,Partnership Opportunity,"Hello John,\n\nWe noticed your clinic in New York and would love to discuss a partnership.",John',
      'client2@example.com,Quick Business Inquiry,"Hello Sarah, hope your week is going well!",Sarah',
    ].join("\r\n");

  return new NextResponse(csvContent, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="cold_email_campaign_template.csv"',
    },
  });
}
