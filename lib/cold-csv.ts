/**
 * RFC-4180 compliant CSV parser supporting UTF-8 BOM, quoted fields,
 * escaped quotes (""), commas inside quotes, and multiline bodies.
 */
export function parseColdEmailCsv(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r" && next === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export function isValidEmailSyntax(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export interface ParsedColdRecipientRow {
  rowNumber: number;
  email: string;
  subject: string;
  message: string;
  name: string;
  valid: boolean;
  error?: string;
  isDuplicate?: boolean;
}

export function validateColdCsvRows(rawRows: string[][]): {
  headersValid: boolean;
  headerError?: string;
  recipients: ParsedColdRecipientRow[];
} {
  if (rawRows.length === 0) {
    return { headersValid: false, headerError: "CSV file is empty", recipients: [] };
  }

  const headers = rawRows[0].map((h) => h.trim().toLowerCase());
  const emailIdx = headers.indexOf("email");
  const subjectIdx = headers.indexOf("subject");
  const messageIdx = headers.indexOf("message");
  const nameIdx = headers.indexOf("name");

  if (emailIdx === -1 || subjectIdx === -1 || messageIdx === -1) {
    return {
      headersValid: false,
      headerError: "Missing required columns. Required: email, subject, message (optional: name).",
      recipients: [],
    };
  }

  const seenEmails = new Set<string>();
  const recipients: ParsedColdRecipientRow[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const r = rawRows[i];
    const rowNumber = i + 1;
    const email = String(r[emailIdx] ?? "").trim();
    const subject = String(r[subjectIdx] ?? "").trim();
    const message = String(r[messageIdx] ?? "").trim();
    const name = nameIdx >= 0 ? String(r[nameIdx] ?? "").trim() : "";

    const errors: string[] = [];
    if (!email) errors.push("Missing email");
    else if (!isValidEmailSyntax(email)) errors.push("Invalid email format");

    if (!subject) errors.push("Missing subject");
    if (!message) errors.push("Missing message");

    const normEmail = email.toLowerCase();
    const isDuplicate = Boolean(normEmail && seenEmails.has(normEmail));
    if (isDuplicate) errors.push("Duplicate recipient email in CSV");
    if (normEmail) seenEmails.add(normEmail);

    recipients.push({
      rowNumber,
      email,
      subject,
      message,
      name,
      valid: errors.length === 0,
      error: errors.length > 0 ? errors.join("; ") : undefined,
      isDuplicate,
    });
  }

  return { headersValid: true, recipients };
}
