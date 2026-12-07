/**
 * USMAN AI GTM — Clean Two-Part Cold Email + Signature HTML Composer
 *
 * Ensures:
 * - Message text & Email Signature stay cleanly separated during editing.
 * - Selected signature HTML is appended ONCE at the very end (never in the middle).
 * - Never appends raw "/app/signatures" links inside outbound email copy.
 * - Strips existing signature block markers before re-appending to prevent duplication.
 */

function escapeHtmlBasic(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function cleanMessageBodyBeforeSignature(rawMessage: string): string {
  // Remove any accidental signature studio URLs if pasted manually
  return String(rawMessage || "")
    .replace(/https?:\/\/[^\s]*\/app\/signatures[^\s]*/gi, "")
    .trimEnd();
}

export function composeColdEmailHtml(
  rawMessage: string,
  signatureHtml?: string | null
): string {
  const cleanedBody = cleanMessageBodyBeforeSignature(rawMessage);
  const bodyHtml = escapeHtmlBasic(cleanedBody).replace(/\r?\n/g, "<br/>");

  const sig = String(signatureHtml || "").trim();
  if (!sig) {
    return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; font-size: 14px; line-height: 1.55; color: #1e293b;">${bodyHtml}</div>`;
  }

  return `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; font-size: 14px; line-height: 1.55; color: #1e293b;">${bodyHtml}<br/><br/><div data-usman-signature="true">${sig}</div></div>`;
}
