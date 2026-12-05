export function sanitizeSafeUrl(raw?: string): string {
  const val = String(raw || "").trim();
  if (!val) return "";
  try {
    const u = new URL(val.startsWith("http") ? val : `https://${val}`);
    if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:") {
      return u.toString();
    }
    return "";
  } catch {
    return "";
  }
}

export function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildSignatureOutputs(input: {
  full_name?: string;
  job_title?: string;
  company?: string;
  contact_email?: string;
  whatsapp_url?: string;
  linkedin_url?: string;
  website_url?: string;
  portfolio_url?: string;
  calendly_url?: string;
  custom_links?: Array<{ label: string; url: string }>;
  cta_line?: string;
  logo_url?: string;
  alignment?: string;
  font_size?: string;
}): { html_body: string; text_body: string } {
  const align = ["left", "center", "right"].includes(String(input.alignment))
    ? String(input.alignment)
    : "left";
  const fontSize = ["12px", "13px", "14px", "15px", "16px"].includes(String(input.font_size))
    ? String(input.font_size)
    : "14px";

  const links: Array<{ label: string; url: string }> = [];
  const pushLink = (label: string, raw?: string) => {
    const safe = sanitizeSafeUrl(raw);
    if (safe) links.push({ label, url: safe });
  };
  pushLink("Website", input.website_url);
  pushLink("LinkedIn", input.linkedin_url);
  pushLink("WhatsApp", input.whatsapp_url);
  pushLink("Portfolio", input.portfolio_url);
  pushLink("Book a Call", input.calendly_url);
  if (Array.isArray(input.custom_links)) {
    for (const cl of input.custom_links) {
      if (cl?.label && cl?.url) pushLink(String(cl.label).slice(0, 40), cl.url);
    }
  }

  const safeLogo = sanitizeSafeUrl(input.logo_url);
  const htmlParts: string[] = [
    `<div style="font-family:Arial,sans-serif;font-size:${fontSize};line-height:1.5;text-align:${align};color:#1e293b;margin-top:16px;padding-top:12px;border-top:1px solid #e2e8f0;">`,
  ];
  if (safeLogo) {
    htmlParts.push(`<img src="${escapeHtml(safeLogo)}" alt="Logo" style="max-height:40px;margin-bottom:8px;display:inline-block;" /><br/>`);
  }
  if (input.full_name) {
    htmlParts.push(`<strong style="font-size:15px;color:#0f172a;">${escapeHtml(input.full_name)}</strong><br/>`);
  }
  if (input.job_title || input.company) {
    htmlParts.push(
      `<span style="color:#475569;">${escapeHtml([input.job_title, input.company].filter(Boolean).join(" • "))}</span><br/>`
    );
  }
  if (input.contact_email) {
    htmlParts.push(
      `<a href="mailto:${escapeHtml(input.contact_email)}" style="color:#0284c7;text-decoration:none;">${escapeHtml(input.contact_email)}</a><br/>`
    );
  }
  if (links.length > 0) {
    const linkHtml = links
      .map(
        (l) =>
          `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none;">${escapeHtml(l.label)}</a>`
      )
      .join(" &nbsp;|&nbsp; ");
    htmlParts.push(`<div style="margin-top:6px;">${linkHtml}</div>`);
  }
  if (input.cta_line) {
    htmlParts.push(`<div style="margin-top:6px;font-style:italic;color:#64748b;">${escapeHtml(input.cta_line)}</div>`);
  }
  htmlParts.push("</div>");

  const textLines: string[] = ["--"];
  if (input.full_name) textLines.push(input.full_name);
  if (input.job_title || input.company) {
    textLines.push([input.job_title, input.company].filter(Boolean).join(" | "));
  }
  if (input.contact_email) textLines.push(input.contact_email);
  for (const l of links) textLines.push(`${l.label}: ${l.url}`);
  if (input.cta_line) textLines.push(input.cta_line);

  return {
    html_body: htmlParts.join(""),
    text_body: textLines.join("\n"),
  };
}
