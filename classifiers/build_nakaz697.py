# -*- coding: utf-8 -*-
"""
Білдер Переліку медичного обладнання за наказом МОЗ від 22.04.2025 № 697.

Наказ зобов'язує ЗОЗ вносити це обладнання до Реєстру суб'єктів господарювання
в ЕСОЗ — назву й код типу СУВОРО за Переліком. Для порталу це найцінніше з
усього, що є про обладнання: **нормативний** місток «назва договірною мовою ↔
код НК 031», якого більше ніде не існує. Специфікації пакетів говорять тією
самою мовою, що й Перелік, а НК 031 — своєю:

    C019004    наказ 697: «Система моніторингу фізіологічних показників»
               НК 031:    «СИСТЕМИ СЕРЦЕВО-СУДИННОГО МОНІТОРИНГУ»

Тому Перелік у білдері обладнання стоїть ВИЩЕ за будь-яке обчислене
зіставлення: це не здогад із ваг, а норма.

ПАСТКИ (перевірено 04.08.2026):
  1. Таблиця тягнеться через шість сторінок, і PyMuPDF подекуди зліплює хвіст
     одного рядка з початком наступного в один рядок тексту:
     «…загального призначення Z12010902 71 Електрохірургічний апарат…».
     Через це наївний парсер зупиняється на 70 позиціях замість 84.
  2. Назва типу може займати два-три візуальні рядки, код завжди останній.
  3. Перша позиція йде одразу за шапкою «№ з/п / Назва типу / Код» і рядком
     нумерації колонок «1 2 3» — його треба відкинути, інакше «1» шапки
     з'їдається як номер першої позиції.

ПРОЄКТ НОВОЇ РЕДАКЦІЇ (з 10.12.2026). МОЗ надіслав НСЗУ на погодження проєкт
наказу «Про внесення змін до Переліку медичного обладнання» — Перелік у новій
редакції (вх. 20654-08-26, доопрацьований — вх. 23393-08-26 від 07.12.2026).
Він НЕ чинний: набирає чинності з дня опублікування після реєстрації в Мін'юсті.
Тому це окремий розділ `draft`, а `types` — як і було, чинний Перелік. Назви в
проєкті вже не договірною мовою, а за НК 031:2024 і EMDN (англійською).
Коли наказ ухвалять: новий PDF на полицю замість чинного, `DRAFT` прибрати.
Таблицю проєкту PyMuPDF читає find_tables() — шапка повторюється, її відкидаємо.

Джерело: 0_10_класификатори/…Наказ № 697 від 22.04.2025…pdf
         0_10_класификатори/проєкти_МОЗ/697_нова_редакція_вх_23393-08-26/
Вихід: ./data/equipment/nakaz697.json
"""
import json, re, sys, time
from pathlib import Path

import fitz

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent
OUT = BASE / "data" / "equipment" / "nakaz697.json"
SRC = next(Path(r"D:\pmg-data\0_10_класификатори").glob("*697*.pdf"), None)
NK031 = BASE / "data" / "nk031" / "nk031_index.json"
DRAFT_DIR = Path(r"D:\pmg-data") / "0_10_класификатори" / "проєкти_МОЗ" / "697_нова_редакція_вх_23393-08-26"
DRAFT = {
    "title": "Проєкт нової редакції Переліку медичного обладнання",
    "act": "проєкт наказу МОЗ «Про внесення змін до Переліку медичного обладнання»",
    "status": "на погодженні в НСЗУ",
    "received": "доопрацьовану редакцію надіслано 07.12.2026 (перша — у жовтні 2026)",
    "effective": "не чинний; за проєктом набирає чинності з дня офіційного опублікування після державної реєстрації в Мін'юсті",
    "purpose": "Перелік викладається в новій редакції: позиції з кодами й назвами за НК 031:2024 і назвами англійською за EMDN.",
    "file": "Перелік_медичного_обладнання_проєкт_нової_редакції.pdf",
}

CODE = re.compile(r"^[A-ZА-Я]\d{4,}$")
# Код, що прилип до хвоста назви в тому самому рядку:
# «Електрохірургічний апарат (ЕХА) загального призначення Z12010902»
GLUED = re.compile(r"^(.*\S)[ \t]+([A-ZА-Я]\d{4,})$", re.M)


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def parse(path):
    doc = fitz.open(path)
    text = "\n".join(doc[i].get_text() for i in range(doc.page_count))

    # Таблиця йде від шапки «№ з/п / Назва типу / Код» і рядка нумерації
    # колонок «1 2 3» до підпису директора департаменту. Ріжемо саме так, а не
    # по номерах сторінок: у наказ вносили зміни, і сторінки попливуть.
    head = re.search(r"Назва\s+типу\s*\n\s*Код\s*\n\s*1\s*\n\s*2\s*\n\s*3\s*\n", text)
    if not head:
        sys.exit("Не знайдено шапку таблиці Переліку — перевір PDF")
    tail = text.find("Директор Департаменту", head.end())
    text = text[head.end(): tail if tail > 0 else len(text)]
    text = GLUED.sub(r"\1\n\2", text)            # пастка 1

    lines = [l.strip() for l in text.split("\n") if l.strip()]
    rows, i, expect = [], 0, 1
    while i < len(lines):
        if lines[i] == str(expect) and not CODE.match(lines[i]):
            i += 1
            name = []
            while i < len(lines) and not CODE.match(lines[i]):
                name.append(lines[i])
                i += 1
            if i < len(lines) and name:
                rows.append({"n": expect, "name": " ".join(name).strip(), "code": lines[i]})
                expect += 1
                i += 1
                continue
        i += 1
    doc.close()
    return rows


def parse_draft(path):
    """Таблиця проєкту: № / код НК 031 / назва НК 031 / назва EMDN."""
    doc = fitz.open(path)
    rows = []
    for page in doc:
        for t in page.find_tables().tables:
            for r in t.extract():
                if not r or not (r[0] or "").strip().isdigit():
                    continue                      # шапка, повторена на сторінках
                one = lambda x: re.sub(r"\s+", " ", (x or "")).strip()
                code = one(r[1])
                if not CODE.match(code):
                    sys.exit(f"Проєкт 697: рядок {r[0]} без коду — перевір PDF")
                rows.append({"n": int(r[0]), "code": code, "name": one(r[2]),
                             "en": one(r[3]) if len(r) > 3 else ""})
    # Останній рядок таблиці стоїть сам на сторінці підпису, і find_tables()
    # його таблицею не бачить. Дочитуємо такі «хвости» з тексту сторінок:
    # «156 / Z129010 / назва кирилицею / назва латиницею / В. о. директора…».
    text = "\n".join(pg.get_text() for pg in doc)
    while True:
        n = len(rows) + 1
        m = re.search(rf"(?m)^{n}\s*\n([A-Z]\d{{4,}})\s*\n(.*?)"
                      rf"(?=^\s*\d+\s*\n[A-Z]\d{{4,}}|^В\. ?о\.|^Директор|\Z)",
                      text, re.S)
        if not m or any(r["code"] == m.group(1) for r in rows):
            break
        body = [l.strip() for l in m.group(2).split("\n") if l.strip()]
        ua = " ".join(l for l in body if re.search(r"[А-ЯІЇЄҐ]", l))
        en = " ".join(l for l in body if not re.search(r"[А-ЯІЇЄҐа-яіїєґ]", l))
        rows.append({"n": n, "code": m.group(1), "name": ua, "en": en})
    doc.close()
    ns = [r["n"] for r in rows]
    if ns != list(range(1, len(rows) + 1)):
        sys.exit("Проєкт 697: нумерація позицій має розриви — перевір PDF")
    return rows


def build_draft(rows, nk):
    src = DRAFT_DIR / DRAFT["file"]
    if not src.exists():
        log("! проєкту нової редакції на полиці немає — розділ draft пропущено")
        return None
    dr = parse_draft(src)
    cur = {r["code"] for r in rows}
    new = {r["code"] for r in dr}
    for r in dr:
        r["in_force"] = r["code"] in cur
        if nk and r["code"] not in nk:
            r["nk031_missing"] = True
    removed = sorted(cur - new)
    log(f"Проєкт нової редакції: {len(dr)} позицій; нових {len(new - cur)}, "
        f"вилучаються {len(removed)}"
        + (f"; коду немає в НК 031: {[r['code'] for r in dr if r.get('nk031_missing')]}"
           if any(r.get("nk031_missing") for r in dr) else ""))
    return dict({k: v for k, v in DRAFT.items() if k != "file"},
                added=len(new - cur), removed=removed, types=dr)


def build():
    if not SRC or not SRC.exists():
        sys.exit("Не знайдено PDF наказу 697")
    rows = parse(SRC)
    log(f"Перелік: {len(rows)} типів обладнання")

    # Звірка з НК 031: код Переліку МУСИТЬ там бути. Якщо ні — або наказ
    # посилається на позицію, якої в нашій вигрузці немає, або зламався парсер.
    nk = {}
    if NK031.exists():
        nk = {r[0]: r[1] for r in json.loads(NK031.read_text(encoding="utf-8"))}
    miss = [r for r in rows if r["code"] not in nk]
    for r in rows:
        r["nk031"] = nk.get(r["code"], "")
    log(f"Звірка з НК 031: {len(rows) - len(miss)} з {len(rows)} кодів знайдено"
        + (f"; НЕ знайдено: {[r['code'] for r in miss]}" if miss else ""))

    out = {
        "generated": time.strftime("%Y-%m-%d"),
        "order": {
            "title": "Перелік медичного обладнання",
            "act": "наказ МОЗ від 22.04.2025 № 697",
            "registered": "Мін'юст 28.04.2025 за № 633/44039",
            "amended": "зі змінами за наказом МОЗ від 30.04.2025 № 754",
            "url": "https://zakon.rada.gov.ua/go/z0633-25",
            "purpose": "Обладнання з цього Переліку ЗОЗ вносить до Реєстру суб'єктів "
                       "господарювання в ЕСОЗ — назву й код типу вказують за Переліком.",
        },
        # Що саме ЗОЗ вносить у Реєстр (Зміни до Порядку, затвердженого наказом
        # МОЗ від 18.10.2021 № 2243) — питання, яке ставлять постійно.
        "attributes": [
            "назва та код типу — за Переліком",
            "місце надання медичних послуг, де знаходиться обладнання (за необхідності)",
            "виробник, дата виробництва, номер моделі, серійний номер (за наявності)",
            "інвентарний номер, номер закупівлі, строк експлуатації (за наявності)",
            "статус запису: активний / неактивний / внесено помилково",
            "статус доступності: доступний / відсутній / пошкоджений / не підлягає відновленню",
        ],
        "types": rows,
    }
    draft = build_draft(rows, nk)
    if draft:
        out["draft"] = draft
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")),
                   encoding="utf-8")
    log(f"  → {OUT.name}  {OUT.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    build()
