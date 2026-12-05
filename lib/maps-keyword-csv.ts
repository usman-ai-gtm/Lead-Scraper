import * as XLSX from "xlsx";
import { parseColdEmailCsv } from "@/lib/cold-csv";

export interface ParsedKeywordRow {
  rowNumber: number;
  keyword: string;
  valid: boolean;
  error?: string;
}

export function parseAndValidateKeywordLines(rawText: string): ParsedKeywordRow[] {
  const lines = rawText.split(/\r?\n/);
  const seen = new Set<string>();
  const rows: ParsedKeywordRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const kw = lines[i].trim();
    if (!kw) continue; // skip blank spacer lines cleanly
    const keyLower = kw.toLowerCase();
    if (seen.has(keyLower)) {
      rows.push({
        rowNumber: i + 1,
        keyword: kw,
        valid: false,
        error: "Duplicate keyword in batch",
      });
    } else {
      seen.add(keyLower);
      rows.push({ rowNumber: i + 1, keyword: kw, valid: true });
    }
  }
  return rows;
}

export async function parseAndValidateKeywordFile(file: File): Promise<{
  ok: boolean;
  headerError?: string;
  rows: ParsedKeywordRow[];
}> {
  const lowerName = file.name.toLowerCase();
  const isCsv = lowerName.endsWith(".csv");
  const isXlsx = lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls");

  if (!isCsv && !isXlsx) {
    return {
      ok: false,
      headerError: "Unsupported file format. Upload a .csv or .xlsx keyword file.",
      rows: [],
    };
  }

  let rawValues: string[] = [];

  if (isCsv) {
    const text = await file.text();
    const matrix = parseColdEmailCsv(text);
    if (matrix.length === 0) {
      return { ok: false, headerError: "CSV file is empty.", rows: [] };
    }
    const headers = matrix[0].map((h) => h.trim().toLowerCase());
    const kwIdx = headers.indexOf("keyword");
    const startIdx = kwIdx !== -1 ? 1 : 0;
    const colIdx = kwIdx !== -1 ? kwIdx : 0;
    for (let i = startIdx; i < matrix.length; i++) {
      rawValues.push(String(matrix[i][colIdx] ?? "").trim());
    }
  } else {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) {
      return { ok: false, headerError: "Excel workbook has no sheets.", rows: [] };
    }
    const aoa = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[firstSheet], { header: 1, defval: "" });
    if (aoa.length === 0) {
      return { ok: false, headerError: "Excel sheet has no rows.", rows: [] };
    }
    const headers = (aoa[0] || []).map((h) => String(h).trim().toLowerCase());
    const kwIdx = headers.indexOf("keyword");
    const startIdx = kwIdx !== -1 ? 1 : 0;
    const colIdx = kwIdx !== -1 ? kwIdx : 0;
    for (let i = startIdx; i < aoa.length; i++) {
      rawValues.push(String(aoa[i]?.[colIdx] ?? "").trim());
    }
  }

  const seen = new Set<string>();
  const rows: ParsedKeywordRow[] = [];

  for (let i = 0; i < rawValues.length; i++) {
    const rowNumber = i + 2;
    const keyword = rawValues[i];
    if (!keyword) {
      rows.push({ rowNumber, keyword: "", valid: false, error: "Empty keyword row" });
      continue;
    }
    const lower = keyword.toLowerCase();
    if (seen.has(lower)) {
      rows.push({ rowNumber, keyword, valid: false, error: "Duplicate keyword in file" });
      continue;
    }
    seen.add(lower);
    rows.push({ rowNumber, keyword, valid: true });
  }

  if (rows.length === 0) {
    return { ok: false, headerError: "No keyword rows found.", rows: [] };
  }

  return { ok: true, rows };
}
