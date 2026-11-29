/**
 * A small, strict CSV reader/writer (RFC 4180 quoting, BOM and CRLF tolerant) with spreadsheet-formula protection:
 * text cells that start with = + - @ or a control character are written with a leading apostrophe so Excel or Sheets
 * never evaluates them, and the apostrophe is removed again on import.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch;
    } else if (ch === '"' && cell === "") inQ = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && src[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((c) => c !== "") || row.length > 1) rows.push(row); row = []; }
    else cell += ch;
  }
  if (inQ) throw new Error("The file has an unclosed quote. Check for a stray \" character.");
  row.push(cell); if (row.some((c) => c !== "") || row.length > 1) rows.push(row);
  return rows;
}

const DANGEROUS = /^[=+\-@\t\r]/;
export function csvCell(v: unknown): string {
  let s = v == null ? "" : typeof v === "string" ? v : String(v);
  if (typeof v === "string" && DANGEROUS.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
export const unprotect = (s: string) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);

/** First row is the header; returns objects keyed by lower-case header, remembering each row's line number. */
export function parseTable(text: string): { header: string[]; rows: { line: number; v: Record<string, string> }[] } {
  const all = parseCsv(text);
  if (!all.length) throw new Error("The file is empty.");
  const header = all[0].map((h) => h.trim().toLowerCase());
  return { header, rows: all.slice(1).map((r, i) => ({ line: i + 2, v: Object.fromEntries(header.map((h, j) => [h, unprotect((r[j] ?? "").trim())])) })) };
}
