"""Рік програми медичних гарантій для збирачів (дзеркало pmg-year.js).

Збирач не пише в коді «packages_2026.json» чи «resolution_1808.json», а питає:

    sys.path.insert(0, str(WEB))          # корінь 05_Веб_реєстр
    from pmg_year import path
    PKG_JSON = path("packages")           # файл чинного року
    path("packages", "2027")              # файл конкретного року

Дані — data/pmg_years.json. Чинний рік рахується від дати, а не записаний рядком
(урок постанови № 813: рядок «набирає чинності» простояв 2,5 місяці після дати).
Якщо в чинного року файла ще немає, path() зупиняє збірку: тихо зібрати дані
2027 року з файлів 2026-го гірше, ніж упасти.

Командний рядок:
    python pmg_year.py                 — чинний рік і статус кожного року
    python pmg_year.py check           — звірка: реєстр джерел і код не називають
                                         файлів року напряму (код 1 — є що виправити)
"""
from __future__ import annotations

import datetime as _dt
import json
import re
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent
DATA = WEB / "data" / "pmg_years.json"


class YearError(SystemExit):
    pass


def load() -> dict:
    return json.loads(DATA.read_text(encoding="utf-8"))


def _date(d) -> _dt.date:
    if d is None:
        return _dt.date.today()
    if isinstance(d, _dt.datetime):
        return d.date()
    if isinstance(d, _dt.date):
        return d
    s = str(d).strip()
    m = re.fullmatch(r"(\d{2})\.(\d{2})\.(\d{4})", s)
    if m:
        return _dt.date(int(m[3]), int(m[2]), int(m[1]))
    return _dt.date.fromisoformat(s[:10])


def years(data: dict | None = None) -> list[dict]:
    return (data or load())["years"]


def get(year, data: dict | None = None) -> dict:
    for y in years(data):
        if y["year"] == str(year):
            return y
    raise YearError(f"[pmg_year] року {year} немає в data/pmg_years.json")


def for_date(d=None, data: dict | None = None) -> dict | None:
    """Рік, у межах якого лежить дата (з актом чи без)."""
    day = _date(d).isoformat()
    for y in years(data):
        if y["valid_from"] <= day <= y["valid_to"]:
            return y
    return None


def current(today=None, data: dict | None = None) -> dict:
    """Чинний рік: override, інакше рік дати, якщо для нього вже є акт,
    інакше найпізніший рік з актом, що почався не пізніше дати."""
    data = data or load()
    if data.get("override"):
        return get(data["override"], data)
    day = _date(today).isoformat()
    y = for_date(day, data)
    if y and y.get("act"):
        return y
    started = [x for x in years(data) if x.get("act") and x["valid_from"] <= day]
    if not started:
        raise YearError("[pmg_year] немає жодного року з актом")
    return max(started, key=lambda x: x["valid_from"])


def status(year, today=None, data: dict | None = None) -> str:
    """Статус як функція від дати: проєкт / набирає чинності / чинна / діяла."""
    y = get(year, data)
    day = _date(today).isoformat()
    if not y.get("act"):
        return "проєкт"
    if day < y["valid_from"]:
        return "набирає чинності " + _dt.date.fromisoformat(y["valid_from"]).strftime("%d.%m.%Y")
    if day <= y["valid_to"]:
        return "чинна"
    return f"діяла у {y['year']} році"


def rel(key: str, year=None, data: dict | None = None) -> str:
    data = data or load()
    y = get(year, data) if year else current(data=data)
    f = y.get("files", {}).get(key)
    if not f:
        raise YearError(f"[pmg_year] для {y['program']} ще немає файла «{key}» "
                        f"(data/pmg_years.json → years[{y['year']}].files)")
    return f


def path(key: str, year=None) -> Path:
    """Абсолютний шлях до файла даних року (за замовчуванням — чинного)."""
    return WEB / rel(key, year)


# ── звірка ──────────────────────────────────────────────────────────────
# Файли року, названі напряму. Дозволено лише тут, у pmg-year.js і в самому
# pmg_years.json. Ловимо адресу в лапках (перед іменем — лапка чи «/», після —
# лапка чи «?»), а не згадку в тексті повідомлення чи документації.
YEAR_FILE = re.compile(r"(packages|reimbursement|pilots)_20\d\d\.json|resolution_\d{3,4}\.json"
                       r"|comparison_20\d\d_20\d\d\.json")
YEAR_ADDR = re.compile(r"(?<=[\"'/])(?:" + YEAR_FILE.pattern + r")(?=[\"'?])")
SKIP_DIRS = {"cache", "_build", "node_modules", "docs"}
SKIP_FILES = {"pmg_year.py", "pmg-year.js", "sw.js"}


def _code_hits():
    hits = []
    for p in WEB.rglob("*"):
        if p.suffix not in (".py", ".js", ".mjs") or p.name in SKIP_FILES:
            continue
        if "Baza-NOUT" in p.name or SKIP_DIRS & set(p.relative_to(WEB).parts):
            continue
        for n, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            s = line.strip()
            if s.startswith(("#", "//", "*", "/*")):
                continue          # коментарі й документація — не адреса
            if YEAR_ADDR.search(line):
                hits.append(f"{p.relative_to(WEB).as_posix()}:{n}: {s[:120]}")
    return hits


def _registry_hits(data):
    """Реєстр джерел мусить називати файли саме чинного року."""
    reg = json.loads((WEB / "data" / "sources" / "registry.json").read_text(encoding="utf-8"))
    cur = set(current(data=data).get("files", {}).values())
    bad = []
    for ds in reg.get("datasets", []):
        for field in ("inputs", "soft_inputs", "outputs"):
            for f in ds.get(field, []):
                if YEAR_FILE.search(f) and f not in cur:
                    bad.append(f"registry.json › {ds['id']}.{field}: {f} — не файл чинного року")
    return bad


def main(argv):
    data = load()
    cur = current(data=data)
    if argv[:1] == ["check"]:
        problems = _registry_hits(data) + _code_hits()
        for p in problems:
            print("  ✗", p)
        print(f"pmg_year check: чинний рік {cur['year']}, проблем {len(problems)}")
        return 1 if problems else 0
    print(f"Чинний рік: {cur['program']} ({cur['act']['kind']} № {cur['act']['number']})")
    for y in years(data):
        files = ", ".join(sorted(y.get("files", {}))) or "файлів ще немає"
        print(f"  {y['year']}: {status(y['year'], data=data):<28} {files}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
