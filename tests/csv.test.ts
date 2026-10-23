import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toCsv, escapeFormula } from "../packages/batch/csv.js";

test("parses quoted commas, escaped quotes, newlines, CRLF and a BOM", () => {
  const text = '﻿id,question\r\n1,"Do you use MFA, and where?"\r\n2,"He said ""yes""\nthen left"\r\n';
  assert.deepEqual(parseCsv(text), [
    ["id", "question"],
    ["1", "Do you use MFA, and where?"],
    ["2", 'He said "yes"\nthen left'],
  ]);
});

test("toCsv output parses back to the same cells", () => {
  const rows = [["a", "b,c"], ['say "hi"', "line1\nline2"]];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test("an unterminated quote is an error, not silent data loss", () => {
  assert.throws(() => parseCsv('id,question\n1,"oops'), /Unterminated/);
});

// TODO(user): implement escapeFormula in packages/batch/csv.ts, then remove .skip.
test.skip("cells that start a formula are neutralised", () => {
  for (const cell of ["=SUM(A1)", "+1", "-1", "@cmd", "\tx", "\rx"]) assert.equal(escapeFormula(cell), `'${cell}`);
});

test.skip("ordinary cells are unchanged", () => {
  assert.equal(escapeFormula("MFA is required"), "MFA is required");
});
