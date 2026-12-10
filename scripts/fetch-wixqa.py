#!/usr/bin/env python3
"""Downloads WixQA (MIT licence, Wix.com AI Research) and builds a labelled sample corpus.
Usage: python3 scripts/fetch-wixqa.py [--docs 1000] [--holdout 40] [--out data/samples/wixqa]

Unanswerable questions are made by removing their source articles from the corpus. Similar
articles may remain, so a few of those questions could still be answerable."""
import argparse, hashlib, json, random, re, shutil, urllib.request
from pathlib import Path

BASE = "https://huggingface.co/datasets/Wix/WixQA/resolve/main"
ap = argparse.ArgumentParser()
ap.add_argument("--docs", type=int, default=1000)
ap.add_argument("--holdout", type=int, default=40)
ap.add_argument("--out", default="data/samples/wixqa")
args = ap.parse_args()
out = Path(args.out)
cache = out / "raw"
cache.mkdir(parents=True, exist_ok=True)

def rows(rel):
    path = cache / rel.replace("/", "_")
    if not path.exists():
        urllib.request.urlretrieve(f"{BASE}/{rel}", path)
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]

corpus = {r["id"]: r for r in rows("wix_kb_corpus/wix_kb_corpus.jsonl")}
questions = []
for q in rows("wixqa_expertwritten/test.jsonl"):
    ids = q["article_ids"] if isinstance(q["article_ids"], list) else json.loads(q["article_ids"].replace("'", '"'))
    if ids and all(i in corpus for i in ids):
        questions.append({**q, "ids": ids})
dropped = 200 - len(questions)

rng = random.Random(20261105)
rng.shuffle(questions)
held, kept = [], list(questions)
for q in list(questions):
    if len(held) == args.holdout:
        break
    others = {i for o in kept if o is not q for i in o["ids"]}
    if not set(q["ids"]) & others:
        held.append(q)
        kept.remove(q)

removed = {i for q in held for i in q["ids"]}
gold = {i for q in kept for i in q["ids"]}
pool = sorted(set(corpus) - removed - gold, key=lambda i: hashlib.sha256(i.encode()).hexdigest())
chosen = sorted(gold) + pool[: max(0, args.docs - len(gold))]

docs = out / "docs"
shutil.rmtree(docs, ignore_errors=True)
docs.mkdir(parents=True)
name = lambda i: f"{i[:16]}.md"
for i in chosen:
    (docs / name(i)).write_text(f"# {corpus[i]['title']}\n\n{corpus[i]['contents']}\n")

items = [{"id": f"a{n:03d}", "question": q["question"], "answerable": True, "reference": q["answer"],
          "gold": {"source": name(q["ids"][0]), "page": None, "alsoSources": [name(i) for i in q["ids"][1:]]}}
         for n, q in enumerate(kept)]
items += [{"id": f"u{n:03d}", "question": q["question"], "answerable": False, "gold": None} for n, q in enumerate(held)]
(out / "questions.json").write_text(json.dumps({"source": "WixQA expert-written, MIT licence, Wix.com AI Research, snapshot 2024-12-02", "questions": items}, indent=1))

chars = sum(len(corpus[i]["contents"]) for i in chosen)
print(json.dumps({"docs": len(chosen), "goldDocs": len(gold), "answerable": len(kept), "unanswerable": len(held), "questionsDropped": dropped,
                  "chars": chars, "medianDocChars": sorted(len(corpus[i]["contents"]) for i in chosen)[len(chosen)//2],
                  "multiGold": sum(len(q["ids"]) > 1 for q in kept)}))
