# -*- coding: utf-8 -*-
"""Зведені відповіді на типові питання зустрічей -> data/official.json для сторінки zustrichi-2027/official.html.

    python -I build_official_data.py

Джерело одне - 38_Сайт_зустрічей_ЗОЗ/official.json (його ж публікує відкритий сайт зустрічей).
Портал показує всі питання, зокрема ще не погоджені й відкриті, з позначкою стану. Репозиторій порталу
публічний, тому сюди йдуть лише публічні поля (id, q, answer, basis, status, keys) - ті самі, що й на
відкритий сайт; внутрішні (хто відповідав, суперечності, адресат, ризики, джерела) лишаються в джерелі.
Збірка зупиняється, якщо в даних лишилось прізвище працівника або назва департаменту.
"""
import importlib.util
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SITE_DIR = os.path.join(HERE, "..", "..", "38_Сайт_зустрічей_ЗОЗ")
OUT = os.path.join(HERE, "data", "official.json")


def load_publish():
    spec = importlib.util.spec_from_file_location("zustrichi_publish", os.path.join(SITE_DIR, "publish.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    pub = load_publish()
    source = pub.read_json(os.path.join(SITE_DIR, "official.json"))
    groups = []
    counts = {}
    for group in source["groups"]:
        issues = []
        for issue in group["issues"]:
            public = {field: issue[field] for field in pub.OFFICIAL_PUBLIC if field in issue}
            public["approved"] = bool(issue.get("approved"))
            counts[issue["status"]] = counts.get(issue["status"], 0) + 1
            issues.append(public)
        groups.append({"code": group["code"], "title": group["title"], "summary": group.get("summary", ""), "issues": issues})
    data = {"updated": source["updated"], "groups": groups}
    blob = json.dumps(data, ensure_ascii=False)
    for pattern in (pub.STAFF_NAME, pub.DEPARTMENT):
        found = re.search(pattern, blob)
        if found:
            sys.exit("СТОП: у зведених відповідях лишилось: " + found.group(0))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with io.open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print("data/official.json: груп", len(groups), "| питань", sum(counts.values()), "|", counts)


if __name__ == "__main__":
    main()
