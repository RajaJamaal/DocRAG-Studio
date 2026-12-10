// Minimal RFC 4180 CSV: commas, double-quoted fields, "" escapes, LF or CRLF line ends.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const input = text.replace(/^﻿/, "");

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (inQuotes) throw new Error("Unterminated quoted field in CSV");
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

// TODO(user, Phase 1A piece): spreadsheet apps run cells that start with = + - @ (or a tab or
// carriage return) as formulas. Prefix such cells with a single quote. Tests: tests/csv.test.ts (skipped).
export function escapeFormula(cell: string): string {
  return cell;
}

function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((cell) => quote(escapeFormula(cell))).join(",")).join("\n") + "\n";
}
