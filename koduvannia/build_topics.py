"""Бібліотека тем кодування → koduvannia/data/topics.json (читає Кодер).

Джерело — data/coding_topics.json, ведеться руками: тема («грип») і всі коди, що до неї належать.
Збирач нічого не додумує: розгортає діапазони й рубрики в коди класифікатора і зупиняється,
якщо код не існує (НК 025, НК 026, послуги ЕСОЗ), якщо запис нічого не охопив, якщо
одна назва запиту належить двом темам або тема посилається на неіснуючу сусідку.

Коди ICPC-2 для первинної ланки збирач не бере з джерела тем, а виводить з Таблиці співставлення
кодів ICPC-2-E та МКХ-10 (наказ МОЗ № 13): код ICPC-2 належить темі, якщо хоч один його код МКХ-10
є серед кодів теми. Код, ширший за тему, позначено (`wide`).

Оплату, пакети й групи ДСГ збирач не пише: Кодер рахує їх із Таблиці співставлення
й постанови, як і для одного коду.

    python koduvannia/build_topics.py
"""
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


def main():
    src = load(SRC)
    icpc = load(ICPC2)["codes"]
    n25 = [e["c"] for e in load(NK025)]
    s25 = set(n25)
    s26 = {e["c"] for e in load(NK026)}
    sez = {e["c"] for e in load(ESOZ)}
    ids = [t["id"] for t in src["topics"]]
    errors, owner, topics = [], {}, []
    if len(ids) != len(set(ids)):
        errors.append("повторюється id теми")

    for t in src["topics"]:
        tid = t["id"]
        try:
            out = {"id": tid, "title": t["title"], "q": []}
            for q in t["q"]:
                k = norm_q(q)
                if k in owner and owner[k] != tid:
                    raise Fail(f"запит «{q}» уже належить темі {owner[k]}")
                owner[k] = tid
                out["q"].append(q)
            dx = []
            for item in t["dx"]:
                dx += [c for c in expand_icd(item, n25) if c not in dx]
            out["dx"] = dx
            for key in ("also", "not"):
                rows = []
                for r in t.get(key, []):
                    if not r.get("why"):
                        raise Fail(f"{key}: запис {r['codes']} без why")
                    got = []
                    for item in r["codes"]:
                        got += [c for c in expand_icd(item, n25) if c not in got]
                    rows.append({"codes": got, "why": r["why"]})
                if rows:
                    out[key] = rows
            for key, known, label in (("iv", s26, "НК 026"), ("esoz", sez, "послуг ЕСОЗ")):
                rows = []
                for r in t.get(key, []):
                    miss = [c for c in r["codes"] if c not in known]
                    if miss:
                        raise Fail(f"{key}: {', '.join(miss)} немає в {label}")
                    rows.append({"codes": r["codes"], "why": r.get("why", "")})
                if rows:
                    out[key] = rows
            for s in t.get("see", []):
                if s not in ids:
                    raise Fail(f"see: теми «{s}» немає")
            if t.get("see"):
                out["see"] = t["see"]
            if "icpc2" in t:
                raise Fail("icpc2 руками не пишуть: коди виводяться з таблиці наказу МОЗ № 13")
            ic = icpc_for(dx, icpc)
            if ic:
                out["icpc2"] = ic
            topics.append(out)
        except Fail as e:
            errors.append(f"тема {tid}: {e}")

    if errors:
        print("Збірку зупинено:\n  " + "\n  ".join(errors))
        sys.exit(1)

    data = {"about": "Теми кодування для Кодера: тема → коди. Джерело — data/coding_topics.json.",
            "updated": src.get("updated", ""), "icpc2_source": load(ICPC2)["source"],
            "topics": topics}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
        OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"Тем: {len(topics)}; кодів НК 025: {sum(len(t['dx']) for t in topics)}; запитів: {len(owner)} → {OUT.relative_to(WEB)}")


if __name__ == "__main__":
    main()
