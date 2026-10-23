"""Generates the synthetic golden-set fixtures. Run: python3 tests/fixtures/make_fixtures.py
Writes a minimal PDF by hand so no PDF library is needed.
The hand-written PDF is then rewritten by Ghostscript (gs), because the strict pdf.js 1.10
inside pdf-parse rejects its cross-reference table on first parse. Tests use the committed output."""
import subprocess, tempfile
from pathlib import Path

HERE = Path(__file__).parent
PAGES = [
    ["Acme Analytics Ltd - Information Security Policy - synthetic test document",
     "Section 1: Access control",
     "All administrator accounts must use multi-factor authentication.",
     "Passwords must be at least 14 characters long.",
     "Access rights are reviewed every quarter by the system owner.",
     "Leavers lose all access within 24 hours of their last working day."],
    ["Section 2: Encryption",
     "Customer data is encrypted at rest using AES-256.",
     "Data in transit is protected with TLS 1.2 or higher.",
     "Encryption keys are rotated every 12 months.",
     "All company laptops use full-disk encryption."],
    ["Section 3: Incident response and backups",
     "Customers are notified of a confirmed personal data breach within 72 hours.",
     "Backups run daily and are retained for 35 days.",
     "The recovery time objective is 4 hours and the recovery point objective is 1 hour.",
     "Incident response is tested once a year with a tabletop exercise."],
    ["Section 4: Secure development",
     "Every code change is reviewed by a second engineer before release.",
     "Third-party dependencies are scanned for known vulnerabilities every week.",
     "An external firm performs a penetration test once a year."],
    ["Section 5: Staff and physical security",
     "Staff with production access pass a background check before starting.",
     "Security awareness training happens at onboarding and every year after.",
     "Office visitors sign in at reception and are escorted at all times."],
]
MARKDOWN = """# Acme Analytics Ltd - Vendor Management - synthetic test document

New suppliers that process customer data complete a security questionnaire before contract signature.

Critical suppliers are reassessed every year.

Subprocessors are listed on the public trust page, and customers get 30 days notice of a new subprocessor.
"""

def esc(s):
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

def build_pdf(pages):
    n = len(pages)
    objs = {1: "<< /Type /Catalog /Pages 2 0 R >>", 3: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"}
    kids = []
    for i, lines in enumerate(pages):
        page_id, content_id = 4 + 2 * i, 5 + 2 * i
        kids.append(f"{page_id} 0 R")
        ops = ["BT", "/F1 11 Tf", "72 760 Td"]
        for j, line in enumerate(lines):
            if j:
                ops.append("0 -18 Td")
            ops.append(f"({esc(line)}) Tj")
        ops.append("ET")
        stream = "\n".join(ops)
        objs[content_id] = f"<< /Length {len(stream.encode())} >>\nstream\n{stream}\nendstream"
        objs[page_id] = (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                         f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>")
    objs[2] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {n} >>"
    out, offsets = bytearray(b"%PDF-1.4\n"), {}
    for oid in sorted(objs):
        offsets[oid] = len(out)
        out += f"{oid} 0 obj\n{objs[oid]}\nendobj\n".encode()
    xref = len(out)
    size = max(objs) + 1
    out += f"xref\n0 {size}\n0000000000 65535 f \n".encode()
    for oid in range(1, size):
        out += f"{offsets[oid]:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)

with tempfile.NamedTemporaryFile(suffix=".pdf") as raw:
    raw.write(build_pdf(PAGES)); raw.flush()
    subprocess.run(["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite",
                    f"-sOutputFile={HERE / 'acme-security-policy.pdf'}", raw.name], check=True)
(HERE / "acme-vendor-management.md").write_text(MARKDOWN)
print("fixtures written")
