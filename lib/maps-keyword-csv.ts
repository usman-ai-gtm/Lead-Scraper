import * as XLSX from "xlsx";
import { parseColdEmailCsv } from "@/lib/cold-csv";

export interface ParsedKeywordRow {
  rowNumber: number;
  keyword: string;
  location: string;
  country: string;
  max_results: number;
  valid: boolean;
  error?: string;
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
      headerError: "Unsupported file format. Please upload a .csv or .xlsx keyword file.",
      rows: [],
    };
  }

  let objects: Array<Record<string, any>> = [];

  if (isCsv) {
    const text = await file.text();
    const matrix = parseColdEmailCsv(text);
    if (matrix.length === 0) {
      return { ok: false, headerError: "CSV file is empty.", rows: [] };
    }
    const headers = matrix[0].map((h) => h.trim().toLowerCase());
    if (!headers.includes("keyword") || !headers.includes("location") || !headers.includes("country")) {
      return {
        ok: false,
        headerError: "Missing required columns. Required: keyword, location, country, max_results.",
        rows: [],
      };
    }
    for (let i = 1; i < matrix.length; i++) {
      const obj: Record<string, any> = {};
      headers.forEach((h, idx) => {
        obj[h] = matrix[i][idx] ?? "";
      });
      objects.push(obj);
    }
  } else {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) {
      return { ok: false, headerError: "Excel workbook has no sheets.", rows: [] };
    }
    const rawObjs = XLSX.utils.sheet_to_json<Record<string, any>>(wb.Sheets[firstSheet], { defval: "" });
    if (rawObjs.length === 0) {
      return { ok: false, headerError: "Excel sheet has no data rows.", rows: [] };
    }
    const firstKeys = Object.keys(rawObjs[0]).map((k) => k.trim().toLowerCase());
    if (!firstKeys.includes("keyword") || !firstKeys.includes("location") || !firstKeys.includes("country")) {
      return {
        ok: false,
        headerError: "Missing required columns. Required: keyword, location, country, max_results.",
        rows: [],
      };
    }
    objects = rawObjs.map((o) => {
      const norm: Record<string, any> = {};
      for (const [k, v] of Object.entries(o)) {
        norm[k.trim().toLowerCase()] = v;
      }
      return norm;
    });
  }

  const seenCombos = new Set<string>();
  const rows: ParsedKeywordRow[] = [];

  for (let i = 0; i < objects.length; i++) {
    const rowNumber = i + 2;
    const raw = objects[i];
    const keyword = String(raw.keyword ?? "").trim();
    const location = String(raw.location ?? "").trim();
    const country = String(raw.country ?? "").trim();
    const maxRaw = raw.max_results ?? "100";
    const maxNum = Number(maxRaw);

    const errs: string[] = [];
    if (!keyword) errs.push("Missing keyword");
    if (!location) errs.push("Missing location");
    if (!country) errs.push("Missing country");
    if (Number.isNaN(maxNum) || !Number.isInteger(maxNum) || maxNum < 1 || maxNum > 1000) {
      errs.push("Invalid max_results (must be integer 1–1000)");
    }

    const comboKey = `${keyword.toLowerCase()}|${location.toLowerCase()}|${country.toLowerCase()}`;
    if (keyword && location && seenCombos.has(comboKey)) {
      errs.push("Duplicate keyword/location/country combination");
    }
    if (keyword && location) seenCombos.add(comboKey);

    rows.push({
      rowNumber,
      keyword,
      location,
      country,
      max_results: !Number.isNaN(maxNum) && maxNum > 0 ? Math.min(1000, Math.round(maxNum)) : 100,
      valid: errs.length === 0,
      error: errs.length > 0 ? errs.join("; ") : undefined,
    });
  }

  return { ok: true, rows };
}
