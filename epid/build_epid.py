# -*- coding: utf-8 -*-
"""Дані розділу «Грип і ГРВІ: епіднагляд» -> epid/data/cgz_flu.json.

Джерело — тижневі бюлетені ЦГЗ «Грип та ГРВІ в Україні», уже розібрані збирачем
D:\\pmg-data\\_вигрузки\\цгз\\cgz_flu.py (публічні дані; PDF на сайт не йдуть).
Порядок: python -I -X utf8 _вигрузки\\цгз\\cgz_flu.py  ->  python epid\\build_epid.py

Сезон — з 40-го тижня по 20-й (наказ МОЗ № 1126): тиждень >= 40 належить сезону
свого року, тиждень <= 20 — попереднього.
"""
import csv
import datetime as dt
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.environ.get("CGZ_DIR") or os.path.join(os.path.dirname(os.path.dirname(HERE)), "_вигрузки", "цгз")
OUT = os.path.join(HERE, "data", "cgz_flu.json")

# назва в бюлетені -> ключ шару panel/data/geo/oblast.json
GEO = {"м. Київ": "М.КИЇВ"}


def val(v):
    if v in ("", None):
        return None
    f = float(v)
    return int(f) if f.is_integer() and "." not in v else f


def season(y, w):
    return y if w >= 40 else y - 1


def main():
    nat = list(csv.DictReader(open(os.path.join(SRC, "cgz_national_weekly.csv"), encoding="utf-8-sig")))
    reg = list(csv.DictReader(open(os.path.join(SRC, "cgz_regions_weekly.csv"), encoding="utf-8-sig")))
    weeks = []
    for r in nat:
        y, w = int(r["year"]), int(r["week"])
        row = {"y": y, "w": w, "s": season(y, w), "dates": r["dates"], "released": r["released"]}
        for k, v in r.items():
            if k not in ("year", "week", "dates", "released"):
                row[k] = val(v)
        weeks.append(row)
    weeks.sort(key=lambda r: (r["y"], r["w"]))
    regions = {}
    for r in reg:
        if r["region"] == "Україна":
            continue
        key = f'{r["year"]}-{int(r["week"]):02d}'
        name = r["region"]
        regions.setdefault(key, []).append({
            "geo": GEO.get(name, name.upper()), "name": name,
            "ari": val(r["ari_cases_no_covid"]), "covid": val(r["covid_pos"]),
            "deaths": val(r["ari_deaths"]), "covid_deaths": val(r["covid_deaths"]),
        })
    data = {
        "source": "Центр громадського здоров'я МОЗ України, бюлетень «Грип та ГРВІ в Україні»",
        "source_url": "https://phc.org.ua/kontrol-zakhvoryuvan/inshi-infekciyni-zakhvoryuvannya/zakhvoryuvanist-na-grip-ta-grvi-v-ukraini",
        "built": dt.date.today().isoformat(),
        "notes": {
            "2026-42": "У бюлетені ЦГЗ за 42-й тиждень 2026 р. Луганській області вказано 9 190 випадків; сума областей на 4 607 більша за підсумок «Україна». Помилка джерела, національна цифра цілісна.",
        },
        "weeks": weeks,
        "regions": regions,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"тижнів {len(weeks)}, тижнів з областями {len(regions)} -> {OUT} ({os.path.getsize(OUT)} Б)")


if __name__ == "__main__":
    main()
