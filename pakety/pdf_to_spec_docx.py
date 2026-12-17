"""Специфікація пакета з PDF → docx, який читає build_packages_data.py.

Навіщо: погоджену МОЗ редакцію специфікації департамент іноді має лише в PDF з АСКОД (так було з
пакетом 64 у грудні 2026: СЗ 8.6-01/278-26 від 17.12.2026, додатки — PDF листа НСЗУ 28641/8-06-26).
Збирач навігатора бере docx, тому PDF перекладаємо в docx без жодного переписування тексту:
рядки PDF склеюються в абзаци, позначки «1.», «a.», «i.» стають справжньою нумерацією Word
(збирач відтворює їх з numbering.xml), штамп СЕД АСКОД (Calibri 8) відкидається.

Запуск:  python pakety/pdf_to_spec_docx.py <вхідний.pdf> <вихідний.docx>
Після запуску — звірка: скрипт друкує, скільки слів PDF не потрапило в docx (має бути 0).
"""
import re
import sys
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

import fitz  # PyMuPDF

HEADS = re.compile(r"^(Обсяг медичних послуг|Опис медичних послуг|Умови закупівлі медичних послуг|Умови надання послуг|"
                   r"Підстави надання послуг|Вимоги до |Інші вимоги|ЛІКУВАННЯ ДОРОСЛИХ|Послуга \d|"
                   r"[IVІ]{1,4}\. [А-ЯІЄЇ]|В операційній|У відділенні|За місцем надання|У лікарняному|\*)")
# Позначка рівня вимоги, що перенеслась на окремий рядок, — завжди продовження абзацу.
# Жирність рядка ознакою нового абзацу не є: у PDF нові пункти виділено жирним з другого рядка.
LEVEL_ONLY = re.compile(r"^\((?:критичні|базові|допоміжні)\*+\)[.;:]?$")
MARK = re.compile(r"^(\d{1,2}|[a-z]|[ivxl]{1,5})\.\s+(\S.*)$")
ROMAN = {"i": 1, "v": 5, "x": 10, "l": 50}


def roman_value(s):
    total = 0
    for i, ch in enumerate(s):
        v = ROMAN[ch]
        total += -v if i + 1 < len(s) and ROMAN[s[i + 1]] > v else v
    return total


def visual_lines(pdf_path):
    """Рядки сторінок: фрагменти з однаковою висотою склеєні зліва направо."""
    out = []
    for page in fitz.open(pdf_path):
        frags = []
        for block in page.get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                spans = [s for s in line["spans"] if s["text"].strip()]
                if not spans or spans[0]["font"].startswith("Calibri"):
                    continue  # штамп СЕД АСКОД
                text = "".join(s["text"] for s in line["spans"]).strip()
                bold = bool(spans[0]["flags"] & 16)  # «(критичні*)» у кінці рядка набрано курсивом/жирним — не ознака заголовка
                frags.append((round(line["bbox"][1]), line["bbox"][0], text, bold))
        frags.sort(key=lambda f: (f[0], f[1]))
        rows = []
        for y, x, text, bold in frags:
            if rows and abs(rows[-1]["y"] - y) <= 2:
                rows[-1]["text"] += " " + text
                pass
            else:
                rows.append({"y": y, "x": x, "text": text, "bold": bold})
        for i, r in enumerate(rows):
            r["gap"] = r["y"] - rows[i - 1]["y"] if i else 0
            r["page_start"] = i == 0
        out.extend(rows)
    return out


def paragraphs(rows):
    paras = []
    cur = None
    for r in rows:
        text = re.sub(r"\s+", " ", r["text"]).strip()
        m = MARK.match(text)
        starts = not LEVEL_ONLY.match(text) and (
            cur is None
            or (m is not None and paras)
            or HEADS.match(text)
            or text.startswith("-")
            or (not r["page_start"] and r["gap"] > 20)
            or (re.search(r"[.;:]$", cur["text"]) and r["x"] <= cur["x"] + 5)
        )
        if starts:
            cur = {"x": r["x"], "bold": r["bold"], "text": text, "mark": None}
            if m and len(paras) > 0:
                token, rest = m.group(1), m.group(2)
                if token.isdigit():
                    cur["mark"] = (0, int(token))
                elif r["x"] < 128 and len(token) == 1:
                    cur["mark"] = (1, ord(token) - 96)      # a. b. … (i. теж буква, якщо стоїть на рівні літер)
                else:
                    cur["mark"] = (2, roman_value(token))
                cur["text"] = rest
            paras.append(cur)
        else:
            joiner = "" if cur["text"].endswith("-") and not cur["text"].endswith(" -") else " "
            cur["text"] = (cur["text"] + joiner + text).strip()
    return paras


NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def write_docx(paras, path):
    body, nums = [], []
    for p in paras:
        ppr = ""
        if p["mark"]:
            ilvl, value = p["mark"]
            num_id = len(nums) + 1
            nums.append(f'<w:num w:numId="{num_id}"><w:abstractNumId w:val="0"/>'
                        f'<w:lvlOverride w:ilvl="{ilvl}"><w:startOverride w:val="{value}"/></w:lvlOverride></w:num>')
            ppr = f'<w:pPr><w:numPr><w:ilvl w:val="{ilvl}"/><w:numId w:val="{num_id}"/></w:numPr></w:pPr>'
        rpr = "<w:rPr><w:b/></w:rPr>" if p["bold"] else ""
        body.append(f'<w:p>{ppr}<w:r>{rpr}<w:t xml:space="preserve">{escape(p["text"])}</w:t></w:r></w:p>')
    levels = "".join(
        f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/><w:lvlText w:val="%{i + 1}."/>'
        f'<w:pPr><w:ind w:left="{720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>'
        for i, fmt in enumerate(["decimal", "lowerLetter", "lowerRoman"]))
    numbering = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering {NS}>'
                 f'<w:abstractNum w:abstractNumId="0">{levels}</w:abstractNum>{"".join(nums)}</w:numbering>')
    document = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NS}><w:body>'
                + "".join(body) +
                '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" '
                'w:left="1418" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>')
    styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {NS}><w:docDefaults><w:rPrDefault>'
              '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>'
              '<w:sz w:val="24"/><w:lang w:val="uk-UA"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>')
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
          '<Default Extension="xml" ContentType="application/xml"/>'
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
          '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
          '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
            '</Relationships>')
    doc_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'
                '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                '</Relationships>')
    with ZipFile(path, "w", ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", document)
        z.writestr("word/numbering.xml", numbering)
        z.writestr("word/styles.xml", styles)
        z.writestr("word/_rels/document.xml.rels", doc_rels)


def words(s):
    return re.findall(r"[0-9a-zа-яіїєґ’']+", s.lower().replace("-", " "))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    rows = visual_lines(src)
    paras = paragraphs(rows)
    write_docx(paras, dst)
    pdf_words = words(" ".join(r["text"] for r in rows))
    doc_words = words(" ".join((f"{p['mark'][1]}" if p["mark"] else "") + " " + p["text"] for p in paras))
    from collections import Counter
    lost = Counter(pdf_words) - Counter(doc_words)
    # Позначки a./i. у docx стали нумерацією — їх у тексті немає, це не втрата.
    lost = {w: n for w, n in lost.items() if not re.fullmatch(r"[a-z]|[ivxl]{1,5}|\d{1,2}", w)}
    print(f"{dst.name}: абзаців {len(paras)}, нумерованих {sum(1 for p in paras if p['mark'])}, "
          f"слів PDF не в docx: {sum(lost.values())} {lost}")


if __name__ == "__main__":
    main()
