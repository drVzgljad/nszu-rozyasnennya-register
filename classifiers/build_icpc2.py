"""ICPC-2-E українською → classifiers/data/icpc2/icpc2.json (читають Кодер і збирач тем).

Першоджерело — наказ МОЗ від 04.01.2018 № 13 «Про деякі питання застосування україномовного
варіанту Міжнародної класифікації первинної медичної допомоги (ICPC-2-E)», два додатки з сайту МОЗ
на полиці 0_10_класификатори/icpc2_moz_13:
  2955-…_dod_icpc.pdf — сама класифікація (назви рубрик і коди процесів, аркуш WONCA у два стовпці);
  2954-…_dod.pdf      — Таблиця співставлення кодів ICPC-2-E та МКХ-10.

Збирач зупиняється, якщо код таблиці співставлення не має назви в класифікації, якщо код трапився
двічі з різними назвами або правка тексту (FIXES) уже не знаходить свого місця.

    python classifiers/build_icpc2.py
"""
import json
import re
import sys
from pathlib import Path

from pypdf import PdfReader

WEB = Path(__file__).resolve().parent.parent
SHELF = WEB.parent / "0_10_класификатори" / "icpc2_moz_13"
NAMES_PDF = SHELF / "2955-dn_20180104_13_dod_icpc.pdf"
MAP_PDF = SHELF / "2954-dn_20180104_13_dod.pdf"
OUT = WEB / "classifiers" / "data" / "icpc2" / "icpc2.json"

# Кирилиця, що в PDF стоїть замість латинської літери коду (К99, В02 …).
CY = str.maketrans("АВСЕНКМОРТХУ", "ABCEHKMOPTXY")
TOK = re.compile(r"(?<![\w/])([A-ZАВСЕНКМОРТХУ]\d{2}|-\d{2})\s+")
ICD = re.compile(r"\b([A-Z]\d{2}(?:\.\d)?)\b")

# Правки розкладки аркуша: «було» мусить знайтися рівно раз, інакше збірку зупинено.
FIXES = [
    # назва T99 перенесена на другий рядок
    ("T99 Інші ендокринні розлади/порушення \nметаболізму/харчування",
     "T99 Інші ендокринні розлади/порушення метаболізму/харчування"),
    # до назви X20 приклеївся заголовок колонки скорочень
    ("мол.зал Скорочення", "мол.зал"),
]


def text_of(pdf):
    return "\n".join(p.extract_text() or "" for p in PdfReader(str(pdf)).pages)


def names():
    raw = text_of(NAMES_PDF)
    for old, new in FIXES:
        if raw.count(old) != 1:
            sys.exit(f"Збірку зупинено: правка «{old[:40]}…» знайшлась {raw.count(old)} раз(и)")
        raw = raw.replace(old, new)
    out, errors = {}, []
    for line in raw.splitlines():
        ms = list(TOK.finditer(line))
        for i, m in enumerate(ms):
            end = ms[i + 1].start() if i + 1 < len(ms) else len(line)
            code = m.group(1).translate(CY)
            name = re.sub(r"\s+", " ", line[m.end():end]).strip()
            if code in out and out[code] != name:
                errors.append(f"{code}: «{out[code]}» і «{name}»")
            out[code] = name
    if errors:
        sys.exit("Збірку зупинено, код з двома назвами:\n  " + "\n  ".join(errors))
    return out


def mapping(known):
    out, cur = {}, None
    for line in text_of(MAP_PDF).splitlines():
        s = line.strip()
        # Рядок нового коду ICPC: перший токен — «A71» без крапки й крапки з комою, код є в
        # класифікації і стоїть далі за попередній (таблиця йде за зростанням). Продовження
        # переліку МКХ починається з «B53.8;», «A94;» або самотнього «M45».
        m = re.match(r"^([A-ZАВСЕНКМОРТХУ]\d{2})(?:\s+(.*))?$", s)
        cand = m.group(1).translate(CY) if m else None
        if cand and cand in known and (cur is None or cand > cur):
            cur = cand
            if cur in out:
                sys.exit(f"Збірку зупинено: код {cur} у таблиці співставлення двічі")
            out.setdefault(cur, [])
            s = m.group(2) or ""
        if cur is None:
            continue
        for c in ICD.findall(s):
            if c not in out[cur]:
                out[cur].append(c)
    return out


def main():
    for p in (NAMES_PDF, MAP_PDF):
        if not p.exists():
            sys.exit(f"Збірку зупинено: немає першоджерела {p}")
    nm = names()
    mp = mapping(nm)
    empty = [c for c, v in mp.items() if not v]
    if empty:
        sys.exit("Збірку зупинено: у таблиці співставлення коди без жодного коду МКХ-10: " + ", ".join(empty))
    codes = []
    for c in sorted(nm, key=lambda c: (c[0] == "-", c)):
        row = {"c": c, "n": nm[c]}
        if mp.get(c):
            row["icd"] = mp[c]
        codes.append(row)
    data = {"about": "ICPC-2-E українською й Таблиця співставлення ICPC-2-E та МКХ-10.",
            "source": "Наказ МОЗ від 04.01.2018 № 13, додатки",
            "url": "https://moz.gov.ua/uk/decrees/nakaz-moz-ukraini-vid-04012018--13-pro-dejaki-pitannja-zastosuvannja-ukrainomovnogo-variantu-mizhnarodnoi-klasifikacii-pervinnoi-medichnoi-dopomogiicpc-2-e",
            "codes": codes}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
        OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"ICPC-2: {len(codes)} кодів, із них зі співставленням МКХ-10: {sum(1 for r in codes if 'icd' in r)} → {OUT.relative_to(WEB)}")


if __name__ == "__main__":
    main()
