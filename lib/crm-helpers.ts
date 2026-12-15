export const CRM_PAYMENT_STATUSES = [
  "UNPAID",
  "Pending",
  "Approved",
  "Payment Received",
  "Rejected",
  "Cancelled",
  "Refunded",
] as const;

export function isConfirmedRevenueDeal(d: any): boolean {
  if (Boolean(d.is_legacy_unverified)) return false;
  const ps = String(d.payment_status || "UNPAID").trim().toLowerCase();
  return ps === "payment received" || ps === "approved";
}

export function isExcludedFromPipeline(d: any): boolean {
  if (Boolean(d.is_legacy_unverified)) return true;
  const stg = String(d.stage || "").trim().toLowerCase();
  const ps = String(d.payment_status || "").trim().toLowerCase();
  return (
    stg === "lost" ||
    ps === "rejected" ||
    ps === "cancelled" ||
    ps === "refunded"
  );
}
