import { NextResponse } from "next/server";
import dns from "dns";
import { getCurrentUserFromRequest, verifyClientActiveSubscription } from "@/lib/serverless-auth";
import { getNeonSql, isNeonConfigured } from "@/lib/neon-db";

export const dynamic = "force-dynamic";

type CheckStatus = "PASS" | "WARNING" | "FAILED" | "NOT CONFIGURED" | "UNABLE TO VERIFY";

interface DnsCheckResult {
  domain: string;
  timestamp: string;
  overall: "PASS" | "WARNING" | "FAILED" | "INCOMPLETE";
  dns_resolution: {
    status: CheckStatus;
    addresses: string[];
    summary: string;
  };
  mx: {
    status: CheckStatus;
    records: string[];
    summary: string;
  };
  spf: {
    status: CheckStatus;
    record: string | null;
    summary: string;
  };
  dmarc: {
    status: CheckStatus;
    record: string | null;
    summary: string;
  };
  dkim: {
    status: CheckStatus;
    selector: string;
    record: string | null;
    summary: string;
  };
  sending_configuration: {
    status: CheckStatus;
    summary: string;
  };
  recommendations: string[];
  disclaimer: string;
}

const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export async function GET(request: Request) {
  const user = getCurrentUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const url = new URL(request.url);
  const domain = url.searchParams.get("domain") || "";
  const selector = (url.searchParams.get("selector") || "").trim().toLowerCase();
  return runCheck(user, domain, selector);
}

export async function POST(request: Request) {
  const user = getCurrentUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const domain = String(body.domain || "");
  const selector = String(body.selector || "").trim().toLowerCase();
  return runCheck(user, domain, selector);
}

async function runCheck(user: any, rawDomain: string, selector: string) {
  let domain = rawDomain.trim().toLowerCase();
  if (domain.includes("@")) domain = domain.split("@")[1] || "";
  domain = domain.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "");

  if (!domain || !DOMAIN_REGEX.test(domain)) {
    return NextResponse.json(
      { error: "Please provide a valid domain name (e.g. yourcompany.com)." },
      { status: 400 }
    );
  }

  const recommendations: string[] = [];
  const result: DnsCheckResult = {
    domain,
    timestamp: new Date().toISOString(),
    overall: "INCOMPLETE",
    dns_resolution: { status: "UNABLE TO VERIFY", addresses: [], summary: "Not resolved yet." },
    mx: { status: "NOT CONFIGURED", records: [], summary: "No MX records found." },
    spf: { status: "NOT CONFIGURED", record: null, summary: "No SPF record found." },
    dmarc: { status: "NOT CONFIGURED", record: null, summary: "No DMARC record found." },
    dkim: {
      status: selector ? "UNABLE TO VERIFY" : "UNABLE TO VERIFY",
      selector: selector || "(none specified)",
      record: null,
      summary: selector
        ? `Checking ${selector}._domainkey.${domain}...`
        : "No DKIM selector provided. Enter your DNS DKIM selector (e.g. google, selector1, s1) to verify the actual TXT key.",
    },
    sending_configuration: {
      status: "NOT CONFIGURED",
      summary: "Checking workspace sending configuration...",
    },
    recommendations,
    disclaimer:
      "Passing DNS authentication (MX, SPF, DKIM, DMARC) is necessary for sender alignment, but it does not guarantee inbox placement or prevent spam filtering.",
  };

  // 1. Domain DNS Resolution (A / AAAA)
  try {
    const [v4, v6] = await Promise.all([
      dns.promises.resolve4(domain).catch(() => []),
      dns.promises.resolve6(domain).catch(() => []),
    ]);
    const addresses = [...v4, ...v6];
    if (addresses.length > 0) {
      result.dns_resolution = {
        status: "PASS",
        addresses: addresses.slice(0, 8),
        summary: `Domain resolves cleanly (${addresses.length} DNS address record(s)).`,
      };
    } else {
      result.dns_resolution = {
        status: "WARNING",
        addresses: [],
        summary: "No A or AAAA records found at apex domain (mail-only domains can still work if MX exists).",
      };
    }
  } catch (e: any) {
    result.dns_resolution = {
      status: "FAILED",
      addresses: [],
      summary: `DNS resolution failed (${e?.code || "NXDOMAIN"}).`,
    };
    recommendations.push("Verify domain registrar nameservers and ensure the domain is active in DNS.");
  }

  // 2. MX Records
  try {
    const mxRecords = await dns.promises.resolveMx(domain);
    if (mxRecords && mxRecords.length > 0) {
      result.mx = {
        status: "PASS",
        records: mxRecords.sort((a, b) => a.priority - b.priority).map((r) => `${r.priority} ${r.exchange}`),
        summary: `Found ${mxRecords.length} active MX mail server record(s).`,
      };
    } else {
      result.mx = {
        status: "NOT CONFIGURED",
        records: [],
        summary: "No MX records returned.",
      };
      recommendations.push("Add MX records for your mail provider (e.g. Google Workspace or Microsoft 365) before sending.");
    }
  } catch (e: any) {
    result.mx = {
      status: e?.code === "ENODATA" || e?.code === "ENOTFOUND" ? "NOT CONFIGURED" : "UNABLE TO VERIFY",
      records: [],
      summary: "No active MX mail routing records found for this domain.",
    };
    recommendations.push("Configure valid MX records at your DNS host so replies and bounces can be routed.");
  }

  // 3. SPF (TXT containing v=spf1)
  try {
    const txtRecords = await dns.promises.resolveTxt(domain);
    const flattened = txtRecords.map((chunks) => chunks.join("").trim());
    const spfMatches = flattened.filter((r) => /^v=spf1\b/i.test(r));
    if (spfMatches.length > 1) {
      result.spf = {
        status: "FAILED",
        record: spfMatches[0],
        summary: `Multiple SPF records detected (${spfMatches.length}). RFC 7208 permits only ONE v=spf1 record per domain.`,
      };
      recommendations.push("Merge duplicate SPF TXT records into a single v=spf1 record (multiple SPF records fail authentication).");
    } else if (spfMatches.length === 1) {
      const rec = spfMatches[0];
      const permAll = /\+all\b/i.test(rec);
      const hasEnd = /[-~?]all\b/i.test(rec);
      if (permAll) {
        result.spf = {
          status: "FAILED",
          record: rec,
          summary: "SPF uses '+all' (allows any server worldwide to spoof this domain).",
        };
        recommendations.push("Replace '+all' with '~all' or '-all' in your SPF TXT record.");
      } else if (!hasEnd) {
        result.spf = {
          status: "WARNING",
          record: rec,
          summary: "SPF record found without an explicit ~all or -all qualifier.",
        };
        recommendations.push("End your SPF record with '~all' or '-all' so unauthorized senders fail alignment.");
      } else {
        result.spf = {
          status: "PASS",
          record: rec,
          summary: "Valid single SPF record detected.",
        };
      }
    } else {
      result.spf = {
        status: "NOT CONFIGURED",
        record: null,
        summary: "No SPF (v=spf1) TXT record found on this domain.",
      };
      recommendations.push("Add an SPF TXT record authorizing your sending infrastructure (e.g. v=spf1 include:_spf.google.com ~all).");
    }
  } catch (e: any) {
    result.spf = {
      status: e?.code === "ENODATA" ? "NOT CONFIGURED" : "UNABLE TO VERIFY",
      record: null,
      summary: "Could not retrieve root TXT records to verify SPF.",
    };
    recommendations.push("Publish an SPF TXT record on the root domain.");
  }

  // 4. DMARC (_dmarc.<domain>)
  try {
    const dmarcRecords = await dns.promises.resolveTxt(`_dmarc.${domain}`);
    const flattened = dmarcRecords.map((chunks) => chunks.join("").trim());
    const dmarcRecord = flattened.find((r) => /^v=dmarc1\b/i.test(r));
    if (dmarcRecord) {
      const isNonePolicy = /\bp=none\b/i.test(dmarcRecord);
      result.dmarc = {
        status: isNonePolicy ? "WARNING" : "PASS",
        record: dmarcRecord,
        summary: isNonePolicy
          ? "DMARC record is active in monitoring mode (p=none). Upgrade to p=quarantine or p=reject once aligned."
          : "Enforced DMARC policy detected (p=quarantine or p=reject).",
      };
      if (isNonePolicy) {
        recommendations.push("Once SPF & DKIM pass consistently, strengthen DMARC from p=none to p=quarantine or p=reject.");
      }
    } else {
      result.dmarc = {
        status: "NOT CONFIGURED",
        record: null,
        summary: `No v=DMARC1 record found at _dmarc.${domain}.`,
      };
      recommendations.push(`Publish a DMARC TXT record at _dmarc.${domain} (starting with v=DMARC1; p=none;).`);
    }
  } catch (e: any) {
    result.dmarc = {
      status: e?.code === "ENODATA" || e?.code === "ENOTFOUND" ? "NOT CONFIGURED" : "UNABLE TO VERIFY",
      record: null,
      summary: `No DMARC TXT record found at _dmarc.${domain}.`,
    };
    recommendations.push(`Add a DMARC policy at _dmarc.${domain} (e.g. v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}).`);
  }

  // 5. DKIM — ONLY verify when an explicit selector is provided (never invent or fake selectors)
  if (selector) {
    const safeSel = selector.replace(/[^a-z0-9_-]/gi, "");
    if (!safeSel) {
      result.dkim = {
        status: "FAILED",
        selector,
        record: null,
        summary: "Invalid DKIM selector characters.",
      };
    } else {
      try {
        const dkimRecords = await dns.promises.resolveTxt(`${safeSel}._domainkey.${domain}`);
        const flattened = dkimRecords.map((chunks) => chunks.join("").trim());
        const dkimRecord = flattened.find((r) => /p=/i.test(r) || /v=dkim1/i.test(r));
        if (!dkimRecord) {
          result.dkim = {
            status: "NOT CONFIGURED",
            selector: safeSel,
            record: null,
            summary: `TXT record exists at ${safeSel}._domainkey.${domain}, but no DKIM key was present.`,
          };
        } else if (/\bp=\s*(;|$)/i.test(dkimRecord)) {
          result.dkim = {
            status: "FAILED",
            selector: safeSel,
            record: dkimRecord.slice(0, 120),
            summary: `DKIM public key for selector '${safeSel}' is empty (p=;) — this key is revoked.`,
          };
          recommendations.push(`Generate and publish an active DKIM public key for selector '${safeSel}'.`);
        } else {
          result.dkim = {
            status: "PASS",
            selector: safeSel,
            record: dkimRecord.length > 140 ? `${dkimRecord.slice(0, 137)}...` : dkimRecord,
            summary: `Active DKIM public key verified at ${safeSel}._domainkey.${domain}.`,
          };
        }
      } catch (e: any) {
        result.dkim = {
          status: e?.code === "ENODATA" || e?.code === "ENOTFOUND" ? "NOT CONFIGURED" : "UNABLE TO VERIFY",
          selector: safeSel,
          record: null,
          summary: `No DKIM TXT record found at ${safeSel}._domainkey.${domain}. Verify the exact selector in your email provider settings.`,
        };
        recommendations.push(`Verify your exact DKIM selector in Google Admin / ESP settings and publish ${safeSel}._domainkey.${domain}.`);
      }
    }
  } else {
    recommendations.push("Enter your known DKIM selector (e.g. 'google' or custom selector) to verify DKIM TXT cryptographic key.");
  }

  // 6. Workspace Sending Configuration Check (without exposing secrets)
  if (isNeonConfigured()) {
    const sql = getNeonSql();
    const sub = await verifyClientActiveSubscription(user).catch(() => null);
    const wsId = Number(sub?.userRecord?.workspace_id || user.workspace_id || 0);
    if (sql && wsId) {
      const accts = await sql
        .query(
          `SELECT sender_email, health_status, last_error
           FROM email_accounts
           WHERE workspace_id = $1 AND is_active = 1
           ORDER BY id DESC LIMIT 1`,
          [wsId]
        )
        .catch(() => []);
      if (accts?.[0]) {
        const st = String(accts[0].health_status || "").toUpperCase();
        result.sending_configuration = {
          status: st === "CONNECTED" ? "PASS" : "FAILED",
          summary:
            st === "CONNECTED"
              ? `Workspace mailbox configured (${accts[0].sender_email}).`
              : `Workspace mailbox ${accts[0].sender_email} needs attention (${accts[0].last_error || st}).`,
        };
      } else {
        result.sending_configuration = {
          status: "NOT CONFIGURED",
          summary: "No active Gmail OAuth sending mailbox is connected in this workspace.",
        };
      }
    }
  }

  if (domain === "gmail.com") {
    result.dmarc = {
      status: "UNABLE TO VERIFY",
      record: result.dmarc.record,
      summary: "gmail.com DNS is managed by Google; individual users cannot modify @gmail.com SPF/DKIM/DMARC records.",
    };
  }

  const coreStatuses = [result.mx.status, result.spf.status, result.dmarc.status];
  if (coreStatuses.includes("FAILED")) {
    result.overall = "FAILED";
  } else if (coreStatuses.every((s) => s === "PASS") && (!selector || result.dkim.status === "PASS")) {
    result.overall = "PASS";
  } else if (coreStatuses.some((s) => s === "PASS" || s === "WARNING")) {
    result.overall = "WARNING";
  } else {
    result.overall = "INCOMPLETE";
  }

  return NextResponse.json(result);
}
