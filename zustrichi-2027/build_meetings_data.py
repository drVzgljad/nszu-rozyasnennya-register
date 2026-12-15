# -*- coding: utf-8 -*-
"""Цикл зустрічей НСЗУ із ЗОЗ щодо контрактування на 2027 рік -> data/meetings.json для сторінки zustrichi-2027/.

    python -I build_meetings_data.py <qa.json> [<qa.json> ...]

Джерело - робочі файли зустрічей у 15_СЛУЖБОВІ (транскрипт Teams і чат, розібрані в питання й відповіді).
Репозиторій публічний: на сайт ідуть лише назви закладів, питання, відповіді й статус. Імена представників
закладів, примітки відділу й імена працівників НСЗУ сюди не потрапляють (поле note не експортується).
Зустріч з тим самим номером n замінюється, інші лишаються. Уточнені згодом відповіді позначаються за
38_Сайт_зустрічей_ЗОЗ/superseded.json (поля upd / upd_of), сторінка показує посилання на чинну відповідь.
"""
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data", "meetings.json")
# Відповіді, які НСЗУ згодом уточнила. Перелік ведеться в одному місці - у теці відкритого сайту зустрічей
# (ключ «зустріч-id питання»); там такі відповіді не публікуються, а тут позначаються посиланням на чинну.
SUPERSEDED = os.path.join(HERE, "..", "..", "38_Сайт_зустрічей_ЗОЗ", "superseded.json")
STATUS = {"НСЗУ голосом": "voice", "НСЗУ в чаті": "chat", "проєкт": "draft", "передати": "route"}
# Ім'я людини в дужках після назви закладу - прибрати: «Заклад ПМД (Анна)», «Медичний заклад (Андрієнко О. І.)».
NAME_IN_PARENS = re.compile(r"\s*\((?:[А-ЯІЇЄҐ][а-яіїєґ’']+)(?:\s+[А-ЯІЇЄҐ]\.\s*[А-ЯІЇЄҐ]?\.?)?\)")
DASH = str.maketrans({"—": "-", "–": "-"})


# Ініціали й прізвище працівника НСЗУ в дужках - «(Є. Горох)», «Голосом (О. Ревенчук):» - на сайт не йдуть.
STAFF = re.compile(r"\s*\((?:[А-ЯІЇЄҐ]\.\s*)+[А-ЯІЇЄҐ][а-яіїєґ’']+(?:,\s*(?:[А-ЯІЇЄҐ]\.\s*)+[А-ЯІЇЄҐ][а-яіїєґ’']+)*\)")


def clean(s):
    return STAFF.sub("", (s or "").translate(DASH)).strip()


def convert(src):
    d = json.load(io.open(src, encoding="utf-8"))
    m = d["meeting"]
    items = []
    for it in sorted(d["items"], key=lambda x: (tuple(int(p) for p in x["time"].split(":")), x["id"])):
        zoz = NAME_IN_PARENS.sub("", it["zoz"]).strip()
        items.append({
            "id": it["id"], "time": it["time"], "src": it["src"], "zoz": clean(zoz), "topic": it["topic"],
            "pkg": clean(it["pkg"]), "q": clean(it["q"]),
            # проєкт відповіді відділу лежить у полі ours (з 02.12.2026), якщо НСЗУ по суті не відповіла
            "a": clean(it["a"]) or (clean(it.get("ours", "")) if it["status"] == "проєкт" else ""), "status": STATUS[it["status"]],
        })
    return {
        "n": m["n"], "date": m["date"], "title": clean(m["title"]), "format": clean(m["format"]),
        "next": clean(m["next"]), "record": clean(m["record"]), "caveat": clean(m["caveat"]),
        "key_points": [{"t": clean(k["t"]), "d": clean(k["d"])} for k in d["key_points"]],
        "items": items,
    }


def mark_superseded(data):
    """Позначає уточнені відповіді: upd - ключ чинної відповіді, upd_of - ключі тих, що вона уточнює."""
    if not os.path.exists(SUPERSEDED):
        print("увага: немає", SUPERSEDED, "- уточнені відповіді не позначено")
        return 0
    items = {"%s-%s" % (m["n"], it["id"]): it for m in data["meetings"] for it in m["items"] if "id" in it}
    for it in items.values():
        it.pop("upd", None)
        it.pop("upd_of", None)
    marked = 0
    for entry in json.load(io.open(SUPERSEDED, encoding="utf-8"))["items"]:
        current = items.get(entry["current"])
        if not current:
            raise SystemExit("СТОП: superseded.json веде на %s, а такого питання немає" % entry["current"])
        for old in entry["old"]:
            if old not in items:
                raise SystemExit("СТОП: superseded.json - питання %s немає" % old)
            items[old]["upd"] = entry["current"]
            current.setdefault("upd_of", []).append(old)
            marked += 1
    return marked


def main(paths):
    data = {"cycle": "Зустрічі НСЗУ із закладами охорони здоров’я щодо укладення договорів на 2027 рік", "meetings": []}
    if os.path.exists(OUT):
        data = json.load(io.open(OUT, encoding="utf-8"))
    for p in paths:
        new = convert(p)
        data["meetings"] = [x for x in data["meetings"] if x["n"] != new["n"]] + [new]
    data["meetings"].sort(key=lambda x: x["n"])
    marked = mark_superseded(data)
    blob = json.dumps(data, ensure_ascii=False, indent=1)
    if re.search(r"\((?:Анна|Андрієнко)", blob):
        raise SystemExit("СТОП: у даних лишилось ім'я представника закладу")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    io.open(OUT, "w", encoding="utf-8").write(blob)
    print("saved:", OUT, [(x["n"], len(x["items"])) for x in data["meetings"]], "| уточнених:", marked)


if __name__ == "__main__":
    main(sys.argv[1:])
