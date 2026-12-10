import { test } from "node:test";
import assert from "node:assert/strict";
import { formatInlineCitations, sourceLabel, statusNote } from "../apps/web/app/citations.js";

const sources = [
  { ref: 0, title: "policy.pdf", page: 3 },
  { ref: 2, title: "vendors.md" },
];

test("markers become file names with page numbers", () => {
  assert.equal(
    formatInlineCitations("Kept 35 days [source:0]. Reviewed yearly [source:2].", sources),
    "Kept 35 days (source: [policy.pdf p. 3]). Reviewed yearly (source: [vendors.md])."
  );
});

test("a marker with no matching source is removed, never shown as a citation", () => {
  assert.equal(formatInlineCitations("Made up [source:7].", sources), "Made up.");
  assert.equal(formatInlineCitations("Mixed [source:7][source:0].", sources), "Mixed (source: [policy.pdf p. 3]).");
});

test("repeated markers for the same source are shown once", () => {
  assert.equal(formatInlineCitations("A [source:0][source:0].", sources), "A (source: [policy.pdf p. 3]).");
});

test("source chips include the page when there is one", () => {
  assert.equal(sourceLabel({ ref: 0, title: "policy.pdf", page: 3 }), "policy.pdf p. 3");
  assert.equal(sourceLabel({ ref: 1, id: "notes.txt" }), "notes.txt");
});

test("only uncited answers get a warning", () => {
  assert.match(statusNote("uncited") ?? "", /cites no source/);
  assert.equal(statusNote("answered"), null);
  assert.equal(statusNote("no_context"), null);
  assert.equal(statusNote(undefined), null);
});
