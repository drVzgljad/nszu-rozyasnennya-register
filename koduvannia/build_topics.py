"""Бібліотека тем кодування → koduvannia/data/topics.json (читає Кодер).

Два джерела, обидва ведуться руками:
  data/coding_topics.json        — теми: id, назва, як питають (q), сусідні теми (see). Кодів тут немає.
  data/coding_topics_table.csv   — таблиця «тема × код»: кожен код окремим рядком, у своїй клітинці,
                                   з підставою і позначкою, хто перевірив. Кодер бере коди лише звідси.

Клітинки: НК 025 — основний / поруч / не плутати / не належить; НК 026 — втручання / не належить;
ЕСОЗ — послуга / не належить; ICPC-2 — відповідає / ширший / не належить. «Не належить» на сайт не
йде: рядок лишається в таблиці, щоб той самий код не пропонувався вдруге.

Збирач нічого не додумує і зупиняється, якщо рядок без клітинки, підстави чи перевірки, якщо коду
немає в класифікаторі (НК 025, НК 026, послуги ЕСОЗ, ICPC-2 наказу МОЗ № 13), якщо одна назва запиту
належить двом темам або тема посилається на неіснуючу сусідку.

Нова тема: запис у coding_topics.json → `--draft <id>` дописує в таблицю кандидатів (коди, у назвах
яких є слова запиту, коди ICPC-2 за таблицею наказу № 13) з порожньою клітинкою → експерт з кодування
розносить кожен рядок → звичайна збірка.

Оплату, пакети й групи ДСГ збирач не пише: Кодер рахує їх із Таблиці співставлення
й постанови, як і для одного коду.

    python koduvannia/build_topics.py
    python koduvannia/build_topics.py --draft [id …]
"""
import csv
import io
import json
import re
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
SRC = WEB / "data" / "coding_topics.json"
OUT = WEB / "koduvannia" / "data" / "topics.json"
NK025 = WEB / "classifiers" / "data" / "nk025_index.json"
NK026 = WEB / "classifiers" / "data" / "nk026_index.json"
ESOZ = WEB / "classifiers" / "data" / "esoz" / "esoz_index.json"
ICPC2 = WEB / "classifiers" / "data" / "icpc2" / "icpc2.json"
TABLE = WEB / "data" / "coding_topics_table.csv"

COLS = ["тема", "система", "код", "назва", "пропозиція", "комірка", "підстава", "перевірив"]
SYSTEMS = ["НК 025", "НК 026", "ЕСОЗ", "ICPC-2"]
CELLS = {
    "НК 025": {"основний": "dx", "поруч": "also", "не плутати": "not", "не належить": None},
    "НК 026": {"втручання": "iv", "не належить": None},
    "ЕСОЗ": {"послуга": "esoz", "не належить": None},
    "ICPC-2": {"відповідає": "icpc2", "ширший": "icpc2", "не належить": None},
}
STEM_CAP = {"НК 025": 60, "НК 026": 40, "ICPC-2": 15}

RE_RUB = re.compile(r"^[A-Z]\d{2}$")
RE_ICD = re.compile(r"^[A-Z]\d{2}(\.\d{1,2})?$")
RE_RANGE = re.compile(r"^([A-Z])(\d{2})-([A-Z])(\d{2})$")


def load(p):
    return json.loads(p.read_text(encoding="utf-8"))


def norm_q(s):
    return re.sub(r"\s+", " ", s.replace("ʼ", "'").replace("’", "'").strip().lower())


class Fail(Exception):
    pass


def expand_icd(item, codes):
    """«J09-J11» → усі рубрики між ними з підрубриками; «J10» → рубрика й підрубрики; «J10.0» → сам код."""
    m = RE_RANGE.match(item)
    if m:
        a, x, b, y = m.group(1), int(m.group(2)), m.group(3), int(m.group(4))
        if a != b or x > y:
            raise Fail(f"діапазон {item}: межі мусять бути однієї літери і за зростанням")
        rubs = {f"{a}{n:02d}" for n in range(x, y + 1)}
        out = sorted(c for c in codes if c[:3] in rubs)
    elif RE_RUB.match(item):
        out = sorted(c for c in codes if c == item or c.startswith(item + "."))
    elif RE_ICD.match(item):
        out = [item] if item in codes else []
    else:
        raise Fail(f"«{item}» — не код НК 025 і не діапазон")
    if not out:
        raise Fail(f"«{item}» не охоплює жодного коду НК 025")
    return out


def icpc_for(dx, icpc):
    """Коди ICPC-2, у співставленні яких є код теми. «J10» у таблиці охоплює J10.0, J10.1 …;
    «O80.0» у таблиці (МКХ-10 ВООЗ) відповідає рубриці O80 НК 025, яка підрубрик не має."""
    def same(c, i):
        return c == i or c.startswith(i) or i.startswith(c + ".")
    out = []
    for r in icpc:
        hit = [c for c in dx if any(same(c, i) for i in r.get("icd", []))]
        if not hit:
            continue
        row = {"c": r["c"], "n": r["n"], "icd": hit}
        if any(not any(same(c, i) for c in dx) for i in r["icd"]):
            row["wide"] = True
        out.append(row)
    return out


def read_table():
    if not TABLE.exists():
        return []
    rows = list(csv.DictReader(io.StringIO(TABLE.read_text(encoding="utf-8-sig")), delimiter=";"))
    for r in rows:
        for k in COLS:
            r[k] = (r.get(k) or "").strip()
    return rows


def write_table(rows):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=COLS, delimiter=";", lineterminator="\r\n")
    w.writeheader()
    w.writerows({k: r.get(k, "") for k in COLS} for r in rows)
    TABLE.write_text("\ufeff" + buf.getvalue(), encoding="utf-8", newline="")


def nonleaf_codes(codes):
    """Коди НК 025, під якими є довші (J10 → J10.0; E10.1 → E10.11): у випадку їх не ставлять."""
    have, out = set(codes), set()
    for c in codes:
        for n in range(3, len(c)):
            p = c[:n].rstrip(".")
            if p != c and p in have:
                out.add(p)
    return out


def stems(t):
    """Основи слів запиту для добору кандидатів: «апендицит» → «апендиц». Лише для чернетки."""
    out = set()
    for w in re.findall(r"[а-яіїєґa-z']+", " ".join(t["q"] + [t["title"]]).lower()):
        if len(w) >= 4:
            out.add(w[:len(w) - 2] if len(w) >= 7 else w[:len(w) - 1] if len(w) >= 5 else w)
    return out


def draft(src, only):
    """Дописує в таблицю кандидатів для тем (усіх або названих) з порожньою клітинкою.
    Наявні рядки не чіпає. «пропозиція» — підказка з колишнього джерела тем, не рішення."""
    n25, n26, ez = load(NK025), load(NK026), load(ESOZ)
    icpc = load(ICPC2)["codes"]
    codes = [e["c"] for e in n25]
    nonleaf = nonleaf_codes(codes)
    leaf = lambda c: c not in nonleaf
    names = {"НК 025": {e["c"]: e["n"] for e in n25}, "НК 026": {e["c"]: e["n"] for e in n26},
             "ЕСОЗ": {e["c"]: e["n"] for e in ez}, "ICPC-2": {e["c"]: e["n"] for e in icpc}}
    rows = read_table()
    have = {(r["тема"], r["система"], r["код"]) for r in rows}
    added = 0
    for t in src["topics"]:
        tid = t["id"]
        if only and tid not in only:
            continue
        prop = {s: {} for s in SYSTEMS}
        for item in t.get("dx", []):
            for c in expand_icd(item, codes):
                prop["НК 025"].setdefault(c, "основний")
        for key, cell in (("also", "поруч"), ("not", "не плутати")):
            for r in t.get(key, []):
                for item in r["codes"]:
                    for c in expand_icd(item, codes):
                        prop["НК 025"].setdefault(c, cell)
        for key, sysn, cell in (("iv", "НК 026", "втручання"), ("esoz", "ЕСОЗ", "послуга")):
            for r in t.get(key, []):
                for c in r["codes"]:
                    prop[sysn].setdefault(c, cell)
        st = stems(t)
        for sysn in ("НК 025", "НК 026", "ICPC-2"):
            for s in st:
                hit = [c for c, n in names[sysn].items() if s in n.lower()]
                if len(hit) <= STEM_CAP[sysn]:
                    for c in hit:
                        prop[sysn].setdefault(c, "")
        dx = [c for c, v in prop["НК 025"].items() if v == "основний"]
        for r in icpc_for(dx, icpc):
            prop["ICPC-2"][r["c"]] = "ширший" if r.get("wide") else "відповідає"
        for sysn in SYSTEMS:
            for c in sorted(prop[sysn]):
                if sysn == "НК 025" and not leaf(c):
                    continue
                if (tid, sysn, c) in have:
                    continue
                rows.append({"тема": tid, "система": sysn, "код": c, "назва": names[sysn].get(c, ""),
                             "пропозиція": prop[sysn][c]})
                have.add((tid, sysn, c))
                added += 1
    order = {t["id"]: i for i, t in enumerate(src["topics"])}
    rows.sort(key=lambda r: (order.get(r["тема"], 999), SYSTEMS.index(r["система"]), r["код"]))
    write_table(rows)
    print(f"Дописано рядків: {added}; усього в таблиці: {len(rows)} → {TABLE.relative_to(WEB)}")


def main():
    src = load(SRC)
    if "--draft" in sys.argv:
        draft(src, set(sys.argv[sys.argv.index("--draft") + 1:]))
        return
    icpc = load(ICPC2)["codes"]
    nonleaf = nonleaf_codes([e["c"] for e in load(NK025)])
    known = {"НК 025": {e["c"]: e["n"] for e in load(NK025)}, "НК 026": {e["c"] for e in load(NK026)},
             "ЕСОЗ": {e["c"] for e in load(ESOZ)}, "ICPC-2": {e["c"]: e for e in icpc}}
    ids = [t["id"] for t in src["topics"]]
    errors, owner = [], {}
    if len(ids) != len(set(ids)):
        errors.append("повторюється id теми")

    rows = read_table()
    by_topic, seen = {}, set()
    for i, r in enumerate(rows, start=2):
        where = f"таблиця, рядок {i} ({r['тема']} {r['код']})"
        if r["тема"] not in ids:
            errors.append(f"{where}: теми «{r['тема']}» немає в coding_topics.json")
            continue
        if r["система"] not in CELLS:
            errors.append(f"{where}: невідома система «{r['система']}»")
            continue
        if r["комірка"] not in CELLS[r["система"]]:
            errors.append(f"{where}: клітинка «{r['комірка']}» — має бути одна з: {', '.join(CELLS[r['система']])}")
            continue
        if not r["підстава"] or not r["перевірив"]:
            errors.append(f"{where}: без підстави чи без позначки, хто перевірив")
            continue
        if r["код"] not in known[r["система"]]:
            errors.append(f"{where}: коду немає в {r['система']}")
            continue
        if r["система"] == "НК 025" and r["код"] in nonleaf:
            errors.append(f"{where}: рубрика з підрубриками — у таблицю ставлять лише кінцеві коди")
            continue
        key = (r["тема"], r["система"], r["код"])
        if key in seen:
            errors.append(f"{where}: код уже є в цій темі")
            continue
        seen.add(key)
        by_topic.setdefault(r["тема"], []).append(r)

    def grouped(rs):
        out = []
        for r in rs:
            g = next((x for x in out if x["why"] == r["підстава"]), None)
            if g:
                g["codes"].append(r["код"])
            else:
                out.append({"codes": [r["код"]], "why": r["підстава"]})
        return out

    topics = []
    for t in src["topics"]:
        tid = t["id"]
        try:
            for k in ("dx", "also", "not", "iv", "esoz", "icpc2"):
                if k in t:
                    raise Fail(f"поле {k}: коди тем пишуть лише в таблиці coding_topics_table.csv")
            out = {"id": tid, "title": t["title"], "q": []}
            for q in t["q"]:
                k = norm_q(q)
                if k in owner and owner[k] != tid:
                    raise Fail(f"запит «{q}» уже належить темі {owner[k]}")
                owner[k] = tid
                out["q"].append(q)
            rs = by_topic.get(tid, [])
            cell = lambda sysn, *cs: [r for r in rs if r["система"] == sysn and r["комірка"] in cs]
            dx = [r["код"] for r in cell("НК 025", "основний")]
            if not dx:
                raise Fail("у таблиці немає жодного основного коду НК 025")
            out["dx"] = dx
            for key, sysn, cs in (("also", "НК 025", ("поруч",)), ("not", "НК 025", ("не плутати",)),
                                  ("iv", "НК 026", ("втручання",)), ("esoz", "ЕСОЗ", ("послуга",))):
                g = grouped(cell(sysn, *cs))
                if g:
                    out[key] = g
            ic = []
            for r in cell("ICPC-2", "відповідає", "ширший"):
                e = known["ICPC-2"][r["код"]]
                via = [c for c in dx if any(c == i or c.startswith(i) or i.startswith(c + ".") for i in e.get("icd", []))]
                row = {"c": r["код"], "n": e["n"], "icd": via, "why": r["підстава"]}
                if r["комірка"] == "ширший":
                    row["wide"] = True
                ic.append(row)
            if ic:
                out["icpc2"] = ic
            out["checked"] = sorted({r["перевірив"] for r in rs})
            for s in t.get("see", []):
                if s not in ids:
                    raise Fail(f"see: теми «{s}» немає")
            if t.get("see"):
                out["see"] = t["see"]
            topics.append(out)
        except Fail as e:
            errors.append(f"тема {tid}: {e}")

    if errors:
        print("Збірку зупинено:\n  " + "\n  ".join(errors[:60]) + (f"\n  … і ще {len(errors) - 60}" if len(errors) > 60 else ""))
        sys.exit(1)

    data = {"about": "Теми кодування для Кодера: тема → коди. Джерело — data/coding_topics.json і таблиця data/coding_topics_table.csv.",
            "updated": src.get("updated", ""), "icpc2_source": load(ICPC2)["source"],
            "topics": topics}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
        OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"Тем: {len(topics)}; кодів НК 025 основних: {sum(len(t['dx']) for t in topics)}; рядків таблиці: {len(rows)}; запитів: {len(owner)} → {OUT.relative_to(WEB)}")


if __name__ == "__main__":
    main()
