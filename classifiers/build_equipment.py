# -*- coding: utf-8 -*-
"""
Білдер розділу «Обладнання» для НавігаторПМГ26.

Робить із блоку «Вимоги до переліку обладнання» специфікацій ПМГ-2026 те саме,
що build_posady.py зробив зі «Спеціалістами»: зводить розсипані по 43 пакетах
вимоги в реєстр виробів і намагається дотягнути кожен до довідників —
НК 024:2023 (GMDN), НК 031:2024 (EMDN) і табелів оснащення МОЗ.

Джерела:
  1. pakety/data/packages_2026.json, section.key == "equipment" — 1785 позицій.
  2. classifiers/data/nk024/nk024_index.json — 23 876 кодів GMDN.
  3. classifiers/data/nk031/nk031_index.json — 8 342 позиції EMDN.
  4. classifiers/data/tabel/doc_*.json — 4 060 позицій табелів оснащення.

ПАСТКИ (перевірено 04.08.2026):
  1. У пакеті 42 («Готовність до надання допомоги в умовах НС») блок обладнання
     містить ТАБЛИЦЮ «Медичний кошик» — перелік лікарських засобів. Docx-парсер
     розклав її по клітинках, тож у пунктах обладнання лежать «таб», «мг», «амп»,
     «N01AX03» і назви діючих речовин. Ріжемо все після заголовка кошика: 448
     позицій із 1785 — це ліки, а не вироби.
  2. Вимога до обладнання часто не є виробом: «приєднання внутрішніх мереж
     відділення до автономного резервного джерела електропостачання відповідно
     до нормативно-технічних документів» — це умова, а не апарат. Такі позиції
     лишаємо в реєстрі, але позначаємо kind="умова" і в довідниках не шукаємо.
  3. «Тонометр та/або тонометр педіатричний з манжетками…» — це дві вимоги в
     одному рядку, так само як було з посадами. Ділимо по «та/або».
  4. Хвіст «– щонайменше 9» несе кількість, а не назву. Зрізаємо в назву окремим
     полем, інакше той самий апарат розпадається на десяток різних «виробів».
  5. Словники не перетинаються за словником. Специфікація каже «система
     ультразвукової візуалізації, зокрема на основі ефекту Доплера», GMDN —
     «Система ультразвукова діагностична…», табель — «Апарат УЗД». Точне
     зіставлення дає 2% по НК 024 і 12% по табелях. Тому шукаємо зважено (IDF
     по словах) і віддаємо КАНДИДАТІВ із балом, а не «правильний код».
  6. Сама вага IDF ловить хибні влучання: «резервне джерело електропостачання»
     важить у бік «ДЖЕРЕЛА СВІТЛА» (спільне рідке слово «джерела»). Тому
     запобіжник: найрідкісніше слово вимоги МУСИТЬ бути в назві кандидата.
     Без нього кожен десятий «сильний» збіг — сміття.

Вихід у ./data/equipment:
  equipment_meta.json  — підсумки, пастки, покриття довідниками.
  equipment_index.json — легкий список для дерева й пошуку.
  equipment_cards.json — картки: вимоги пакетів + кандидати з довідників.
  equipment_pkg.json   — координати назв у тексті вимог (для spec-links.js).
"""
import json, re, sys, time
from collections import Counter, defaultdict
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent
DATA = BASE / "data" / "equipment"
DATA.mkdir(parents=True, exist_ok=True)
PKG_JSON = BASE.parent / "pakety" / "data" / "packages_2026.json"

MARKER = re.compile(r"^\s*(?:\d+(?:\.\d+)*\.?|[a-zа-я]\.)\s*", re.I)
QTY = re.compile(r"\s*[–—]\s*(щонайменше|не\s+менше)\b.*$", re.I)
BASKET = re.compile(r"медичн\w*\s+кошик", re.I)

# Вимога-умова, а не виріб: починається з віддієслівного іменника дії.
CONDITION = re.compile(
    r"^(приєднанн|наявн|забезпеченн|можлив|доступ|підключенн|облаштуванн|"
    r"дотриманн|відповідн|укомплектован|розміщенн|організац)", re.I)

STOP = {"та", "і", "й", "з", "із", "зі", "для", "у", "в", "на", "або", "не",
        "менше", "ніж", "зокрема", "відповідно", "до", "що", "яка", "який",
        "які", "від", "при", "про", "за", "як", "його", "цьому", "тому"}

SUFFIX = ("ування", "ичног", "ічног", "ального", "ований", "івськ", "ічної",
          "ичної", "ного", "ний", "ної", "них", "ими", "ами", "ові", "ова",
          "ове", "ий", "ій", "ої", "их", "ом", "ам", "ах", "ів", "ям",
          "и", "а", "у", "е", "о", "і", "я", "ю")


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def norm(s):
    s = s.lower().replace("’", "'").replace("ʼ", "'").replace("`", "'")
    s = re.sub(r"[^\w\s'-]", " ", s, flags=re.UNICODE)
    return re.sub(r"\s+", " ", s).strip()


def stem(t):
    for suf in SUFFIX:
        if len(t) > 5 and t.endswith(suf):
            return t[:-len(suf)]
    return t


def toks(s):
    return [stem(t) for t in norm(s).split() if t not in STOP and len(t) > 2]


def slug(s):
    return re.sub(r"[^a-zа-яїієґ0-9]", "", norm(s))[:80] or "x"


# ─────────────────────── вимоги пакетів до обладнання ────────────────────────

SPLIT = re.compile(r"\s*,?\s+(?:та\s*/\s*або|і\s*/\s*або|та\s+або)\s+", re.I)
# Закінчення, на яких в українській стоять прикметники: «змішана»,
# «централізована», «портативний». Іменник-виріб закінчується приголосним
# («відеоцистоскоп», «тонометр») або -ор/-ер.
ADJ = re.compile(r"(ий|ій|а|я|е|є|ої|ий|их|ими|ою|ому|ому)$", re.I)
ACC_ADJ = re.compile(r"\w{4,}(йну|чну|ьну|тну|ову|еву)$", re.I)


def split_names(name, devices=frozenset()):
    """«Тонометр та/або тонометр педіатричний» — це дві вимоги (пастка 3).

    Ділити можна ЛИШЕ поза дужками. Усередині «(центральний кисневий пункт
    та/або киснево-газифікаційна станція, та/або кисневий концентратор)» те
    саме «та/або» перелічує варіанти джерела в одному виробі — розріз там
    лишає уламки на кшталт «ортореабілітації)».

    Друга пастка того ж «та/або»: «централізована та/або змішана, та/або
    децентралізована система постачання кисню» — тут сполучник перелічує
    ПРИКМЕТНИКИ до спільного іменника, і розріз народжує вимогу «змішана».

    Розрізняємо так: однослівна частина ламає розріз, лише якщо вона схожа на
    прикметник (закінчення -а/-е/-ий/-ій/-ої…) І її немає в довідниках. Раніше
    вето давало будь-яке незнайоме однослівне слово — і перелік із п'яти
    ендоскопів не розрізався через один «відеоцистоскоп», якого немає в
    жодному довіднику. Іменник на приголосний — це виріб, навіть незнайомий.
    """
    cuts, depth = [], 0
    for i, ch in enumerate(name):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
    if depth:
        return [name.strip(" .;,")]      # дужка не закрита — краще не різати
    depth = 0
    pos = 0
    for m in SPLIT.finditer(name):
        depth = (name.count("(", 0, m.start()) - name.count(")", 0, m.start()))
        if depth == 0:
            cuts.append((pos, m.start()))
            pos = m.end()
    cuts.append((pos, len(name)))
    # Третя пастка (01.12.2026): «обладнання, що забезпечує дистанційну та/або
    # контактну променеву терапію (…)» — сполучник стоїть між двома
    # прикметниками в знахідному відмінку до спільного «терапію». Розріз лишав
    # уламок «обладнання, що забезпечує дистанційну», і вимога пакета 18
    # втрачала всіх кандидатів. Частину, що закінчується на -ну/-ню, зшиваємо
    # з наступною. Закінчення — прикметникові (-йну, -чну, -ову…), а не будь-яке
    # -ну/-ню: «постачання кисню та/або кисневих концентраторів» (пакет 4) — іменник.
    merged = []
    for a, b in cuts:
        if merged and ACC_ADJ.search(name[merged[-1][0]:merged[-1][1]].strip(" .;,")):
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    cuts = merged
    out = []
    for a, b in cuts:
        p = name[a:b].strip(" .;,")
        if len(p) > 3:
            out.append(p)
    if len(out) > 1:
        for p in out:
            tt = toks(p)
            if len(tt) == 1 and tt[0] not in devices and ADJ.search(p.strip()):
                return [name.strip(" .;,")]
    return out or [name.strip(" .;,")]


def parse_packages(path, devices=frozenset()):
    d = json.loads(path.read_text(encoding="utf-8"))
    rows, heads, drugs = [], [], 0
    for pkg in d.get("packages", []):
        num = str(pkg.get("number"))
        for unit in pkg.get("units", []):
            for sec in unit.get("sections", []):
                if sec.get("key") != "equipment":
                    continue
                scope, basket = "", False
                for it in sec.get("items", []):
                    txt = (it.get("text") or "").strip()
                    if not txt:
                        continue
                    body = MARKER.sub("", txt).strip()
                    if BASKET.search(body):
                        basket = True          # далі таблиця ліків (пастка 1)
                    if basket:
                        drugs += 1
                        continue
                    if body.endswith(":"):
                        scope = body.rstrip(":").strip()
                        continue
                    qty = ""
                    m = QTY.search(body)
                    if m:
                        qty = body[m.start():].strip(" –—.;")
                    zone = QTY.sub("", body).strip(" .;")
                    if len(zone) < 4:
                        continue
                    parts = split_names(zone, devices)
                    heads.append({"pkg": num, "h": zone, "p": parts})
                    for part in parts:
                        rows.append({
                            "pkg": num, "title": pkg.get("title"), "name": part,
                            "scope": scope, "qty": qty,
                            "critical": "критичн" in (scope + " " + body).lower(),
                        })
    log(f"Пакети: {len(rows)} вимог до обладнання, "
        f"{len({r['pkg'] for r in rows})} пакетів; клітинок медичного кошика "
        f"відкинуто {drugs}")
    return rows, heads


# ──────────────────────────── довідники виробів ──────────────────────────────

def load_nakaz697():
    """Перелік обладнання, що ЗОЗ вносить до Реєстру СГ в ЕСОЗ (наказ 697).

    Це єдиний НОРМАТИВНИЙ місток «назва договірною мовою ↔ код НК 031»:
    специфікації пакетів говорять тією самою мовою, що й Перелік, а НК 031 —
    своєю. Тому тут не бали й ваги, а звичайне зіставлення назв.
    """
    p = DATA / "nakaz697.json"
    if not p.exists():
        log("! nakaz697.json немає — спершу запусти build_nakaz697.py")
        return {"types": []}
    return json.loads(p.read_text(encoding="utf-8"))


# Хвостові параметри типу в дужках: «Комп'ютерний томограф (16 або більше
# зрізів, але менше, ніж 64 зрізи)». Вимога пакета таких подробиць не має —
# вона каже просто «комп'ютерний томограф», і це нормально: клас апарата ЗОЗ
# уточнює вже при реєстрації. Для зіставлення параметри зрізаємо.
PARAMS = re.compile(r"\s*[—-]?\s*\([^)]*\)\s*$|\s+[—–-]\s+[^—–-]*$")


def esoz_core(name):
    return set(toks(PARAMS.sub("", name)))


def tabel_sections():
    """(наказ, id розділу) → назва підрозділу, для якого писаний табель.

    Ідентифікатор позиції табеля («951-1154») — наскрізний номер рядка, який
    вигадав build_tabel.py: у підтаблицях наказу нумерація починається заново.
    Кодом медичного виробу він НЕ є, показувати його поруч із 46201 (НК 024)
    і Z120305 (НК 031) — вводити в оману. Корисне натомість — підрозділ:
    той самий глюкометр стоїть у шести табелях наказу 951.
    """
    out = {}
    reg = BASE / "data" / "tabel" / "registry.json"
    if not reg.exists():
        return out
    for doc in json.loads(reg.read_text(encoding="utf-8")).get("docs", []):
        for group in doc.get("tables") or []:
            for sec in group.get("sections", []):
                title = re.sub(r"^\s*[IVXLC\d]+[.)]\s*", "", sec.get("title", "")).strip()
                out[(str(doc["id"]), sec["id"])] = title
    return out


def load_refs():
    refs = []
    p = BASE / "data" / "nk024" / "nk024_index.json"
    if p.exists():
        for r in json.loads(p.read_text(encoding="utf-8")):
            refs.append(("nk024", r[0], r[1], ""))
    p = BASE / "data" / "nk031" / "nk031_index.json"
    if p.exists():
        for r in json.loads(p.read_text(encoding="utf-8")):
            refs.append(("nk031", r[0], r[1], ""))
    secs = tabel_sections()
    for f in sorted((BASE / "data" / "tabel").glob("doc_*.json")):
        order = f.stem.split("_")[1]
        for r in json.loads(f.read_text(encoding="utf-8")):
            if r[6]:                 # позицію виключено пізнішим наказом — у підказки не беремо
                continue
            refs.append(("tabel" + order, r[0], r[1], secs.get((order, r[4]), "")))
    log(f"Довідники: {len(refs)} позицій "
        f"({', '.join(f'{k}={v}' for k, v in Counter(s for s, _, _, _ in refs).most_common())}); "
        f"розділів табелів {len(secs)}")
    return refs


# Слова, що самі по собі виробу не називають: як «ширший» відповідник вони
# не годяться — «набір» є в кожному другому рядку довідників.
GENERIC = {"набір", "комплект", "систем", "апарат", "пристрій", "прилад",
           "обладнанн", "виріб", "засіб", "стіл", "шаф", "візок"}


class Matcher:
    """Зважений пошук кандидатів із запобіжником за найрідкіснішим словом."""

    def __init__(self, refs, device_words=frozenset()):
        self.devices = set(device_words) - GENERIC
        self.rows, self.inv = [], defaultdict(list)
        for i, (src, code, nm, where) in enumerate(refs):
            tt = toks(nm)
            self.rows.append((src, code, nm, set(tt), len(tt), where))
            for t in set(tt):
                self.inv[t].append(i)
        self.idf = {t: 1.0 / (1 + len(v)) ** 0.5 for t, v in self.inv.items()}

    def w(self, t):
        return self.idf.get(t, 0.5)

    def find(self, name, top=4):
        want = set(toks(name))
        if not want:
            return []
        # Пастка 6: кандидат мусить мати хоч одне з двох найрідкісніших слів
        # вимоги. Одного мало: «мішок ручної вентиляції легенів» у GMDN зветься
        # «апарат … ручний», слова «мішок» там немає взагалі, а зміст той самий.
        # ДЕТЕРМІНІЗМ (19.11.2026): множини рядків Python обходить у випадковому
        # порядку, різному для кожного запуску. Через це дві збірки з тих самих
        # даних давали різного «представника» серед однакових рядків табеля
        # (153-327 чи 153-460 — обидва «Відсмоктувач») і різне округлення балу.
        # Тому скрізь нижче порядок явний: слова за абеткою, рядки за номером.
        rare = sorted(want, key=lambda t: (-self.w(t), t))[:2]
        total = sum(self.w(t) for t in sorted(want))
        seen = set()
        for t in rare:
            seen.update(self.inv.get(t, ()))
        # Ширші відповідники шукаємо по ВСІХ словах вимоги: табельний
        # «Дефібрилятор» не має ні «портативний», ні «синхронізація», тож у
        # вибірку за рідкісними словами він не потрапляє — а це саме той
        # рядок табеля, яким ЗОЗ звітує про виконання вимоги.
        for t in want:
            seen.update(self.inv.get(t, ())[:600])
        out = []
        for i in sorted(seen):
            src, code, nm, tt, ln, where = self.rows[i]
            if not tt:
                continue
            cover = sum(self.w(t) for t in sorted(want & tt)) / total
            noise = len(tt - want) / max(ln, 1)
            score = round(cover * (1 - 0.35 * noise), 3)
            if score >= 0.45:
                out.append((score, src, code, nm, band(score), where))
            elif tt <= want and tt & self.devices:
                # Назва довідника цілком міститься у вимозі: рід замість виду.
                # Ваговий поріг тут не працює — «Дефібрилятор» важить 0,12 від
                # «портативний дефібрилятор з функцією синхронізації» саме тому,
                # що вимога навісила рідкісні уточнення. Критерій інший: слово
                # довідника має бути самостійною назвою виробу.
                out.append((round(cover, 3), src, code, nm, "ширший", where))
        # Той самий рядок табеля повторюється в кожному підрозділі, де виріб
        # потрібен: «Дефібрилятор» у наказі 153 — десять разів. Показувати
        # два випадкові з десяти гірше, ніж не показувати нічого, тож зводимо
        # в один кандидат, а підрозділи збираємо списком.
        merged = {}
        for score, src, code, nm, bd, where in out:
            k = (src, norm(nm))
            m = merged.get(k)
            if m is None:
                merged[k] = m = {"score": score, "src": src, "code": code,
                                 "name": nm, "band": bd, "where": []}
            elif score > m["score"]:
                m.update(score=score, code=code, band=bd)
            if where and where not in m["where"]:
                m["where"].append(where)

        # Спершу справжні збіги, ширші — після них, і лише як запасний варіант.
        rank = {"точний": 0, "ймовірний": 1, "ширший": 2}
        rows = sorted(merged.values(),
                      key=lambda m: (rank[m["band"]], -m["score"], m["src"], m["code"]))
        # По два найкращі кандидати з довідника: три однакові «Пульсоксиметри»
        # з різних наказів корисні, п'ять — уже шум.
        best, per = [], Counter()
        for m in rows:
            per[m["src"]] += 1
            if per[m["src"]] <= 2:
                m["where"].sort()
                best.append((m["score"], m["src"], m["code"], m["name"],
                             m["band"], m["where"]))
            if len(best) >= top:
                break
        return best


def band(score):
    return "точний" if score >= 0.85 else "ймовірний"


# ─────────────────────────── ручна прив'язка вимог ───────────────────────────
#
# Вимоги, які специфікація формулює функцією («обладнання, що забезпечує…»), а не
# назвою виробу, за словами не зійдуться ні з чим. Їх прив'язуємо руками —
# кожен код із поясненням. Ключ — початок назви вимоги (після нормалізації).
# Збірка зупиняється, якщо вимоги з таким початком у специфікаціях уже немає або
# коду немає в довіднику чи в Переліку № 697: прив'язка мусить відставати від
# джерела вголос, а не мовчки.
#   refs — кандидати НК 024 (src, код, why);
#   esoz — типи Переліку № 697, за якими заклад вносить виріб до ЕСОЗ (код, why).
MANUAL = [
    {
        "match": "обладнання, що забезпечує дистанційну та/або контактну променеву терапію",
        "why": "Пакет 18, вимога 18.75 форми контрактування 2027: кількість обладнання, джерело — ЕСОЗ. "
               "Лінійні прискорювачі, гамма-ножі й кібер-ножі — окрема вимога 18.94, тому тут їх немає; "
               "гамма-ніж у ЕСОЗ, ймовірно, стоїть як гамма-терапевтичний апарат (кобальт-60) — такі записи "
               "відносити до 18.94 (перевірити за моделлю). Рентгенотерапевтичного апарата в Переліку № 697 немає: з ЕСОЗ його не порахувати.",
        "refs": [
            ("nk024", "38297", "дистанційна гамма-терапія: кобальтовий (цезієвий) апарат — «гамма-терапевтичний апарат» специфікації"),
            ("nk024", "62931", "дистанційна гамма-терапія з КТ-візуалізацією"),
            ("nk024", "62147", "стереотаксична дистанційна гамма-терапія з МРТ-візуалізацією"),
            ("nk024", "59233", "рентгенотерапевтичний апарат (ортовольтна терапія), стаціонарний"),
            ("nk024", "59232", "рентгенотерапевтичний апарат (ортовольтна терапія), пересувний"),
            ("nk024", "38300", "контактна терапія: брахітерапія з дистанційним завантаженням джерела"),
            ("nk024", "61705", "контактна терапія: брахітерапія з ручним завантаженням джерела"),
        ],
        "esoz": [
            ("Z11010301", "контактна терапія — брахітерапевтична система"),
        ],
    },
    {
        "match": "обладнання і препарати, що забезпечують ядерну медицину",
        "why": "Пакет 18, вимога 18.75 форми контрактування 2027: «гамма-камера та/або ОФЕКТ». "
               "Радіофармпрепарати — не обладнання, у реєстрі обладнання ЕСОЗ їх немає.",
        "refs": [
            ("nk024", "40640", "гамма-камера стаціонарна"),
            ("nk024", "40641", "гамма-камера пересувна"),
            ("nk024", "40643", "ОФЕКТ"),
            ("nk024", "45016", "ОФЕКТ/КТ"),
        ],
        "esoz": [
            ("Z11020102", "ОФЕКТ, однодетекторна гамма-камера без візуалізації всього тіла"),
            ("Z11020103", "ОФЕКТ, однодетекторна гамма-камера з візуалізацією всього тіла"),
            ("Z11020104", "ОФЕКТ, двохдетекторна гамма-камера без візуалізації всього тіла"),
            ("Z11020105", "ОФЕКТ, двохдетекторна гамма-камера з візуалізацією всього тіла"),
            ("Z11020201", "ОФЕКТ/КТ (система КТ/гамма-камера)"),
            ("Z110205", "радіонуклідна діагностика: сканер — «зокрема діагностику» специфікації; рахувати окремим рядком"),
        ],
    },
    # Вимога 18.94 форми контрактування 2027 — «лінійні прискорювачі та/або
    # гамма-ножі, та/або кібер-ножі» — у специфікації пакета 18 це три окремі вимоги.
    {
        "match": "лінійний прискорювач",
        "why": "Пакет 18, вимога 18.94 форми контрактування 2027 (лінійні прискорювачі, гамма-ножі, кібер-ножі). "
               "Клас прискорювача за енергією обирає заклад при реєстрації.",
        "refs": [
            ("nk024", "35159", "лінійний прискорювач"),
            ("nk024", "18054", "лінійний прискорювач для стереотаксичної радіохірургії"),
        ],
        "esoz": [
            ("Z11010101", "лінійний прискорювач з одним джерелом енергії"),
            ("Z11010102", "середньо- та високоенергетичний лінійний прискорювач"),
            ("Z11010103", "мульти- та високоенергетичний лінійний прискорювач"),
        ],
    },
    {
        "match": "кібер-ніж",
        "why": "Пакет 18, вимога 18.94 форми контрактування 2027. У НК 031 кібер-ніж належить до виду "
               "«Системи радіохірургії» (Z11010701), але в Переліку № 697 цього виду немає. Кібер-ніж — "
               "лінійний прискорювач на роботизованому маніпуляторі, тож заклад, ймовірно, вносить його "
               "як лінійний прискорювач. Це припущення: перевірити вибіркою записів ЕСОЗ за моделлю.",
        "refs": [
            ("nk024", "18054", "лінійний прискорювач для стереотаксичної радіохірургії"),
            ("nk024", "38298", "стереотаксична радіохірургічна система"),
            ("nk031", "Z11010701", "вид НК 031 «Системи радіохірургії» — у Переліку № 697 його немає"),
        ],
        "esoz": [
            ("Z11010101", "лінійний прискорювач — клас за енергією обирає заклад"),
            ("Z11010102", "лінійний прискорювач — клас за енергією обирає заклад"),
            ("Z11010103", "лінійний прискорювач — клас за енергією обирає заклад"),
        ],
    },
    {
        "match": "гамма-ніж",
        "why": "Пакет 18, вимога 18.94 форми контрактування 2027. У НК 031 гамма-ніж належить до виду "
               "«Системи радіохірургії» (Z11010701), але в Переліку № 697 цього виду немає. Гамма-ніж — "
               "установка з джерелами кобальту-60, тож заклад, ймовірно, вносить його як гамма-терапевтичний "
               "апарат (кобальт-60). Це припущення: перевірити вибіркою записів ЕСОЗ за моделлю. Такі "
               "записи відносити до 18.94 і виключати з 18.75, інакше апарат піде двічі.",
        "refs": [
            ("nk024", "38298", "стереотаксична радіохірургічна система"),
            ("nk031", "Z11010701", "вид НК 031 «Системи радіохірургії» — у Переліку № 697 його немає"),
        ],
        "esoz": [
            ("Z11019002", "найімовірніший тип у Переліку — розпізнати гамма-ніж можна лише за моделлю в записі"),
        ],
    },
]


def apply_manual(items, refs, n697):
    names = {(s, c): n for s, c, n, _ in refs}
    types = {t["code"]: t for t in n697["types"]}
    for m in MANUAL:
        key = norm(m["match"])
        hit = [e for e in items.values() if norm(e["name"]).startswith(key)]
        if not hit:
            sys.exit(f"MANUAL: вимоги «{m['match']}» у специфікаціях немає — перевір прив'язку")
        for e in hit:
            own = []
            for src, code, why in m["refs"]:
                if (src, code) not in names:
                    sys.exit(f"MANUAL: коду {src} {code} немає в довіднику")
                own.append({"src": src, "code": code, "name": names[(src, code)],
                            "score": 1, "band": "вручну", "where": [], "why": why})
            got = {(r["src"], r["code"]) for r in own}
            e["refs"] = own + [r for r in e["refs"] if (r["src"], r["code"]) not in got]
            have = {t["code"] for t in e["esoz"]}
            for code, why in m["esoz"]:
                t = types.get(code)
                if not t:
                    sys.exit(f"MANUAL: типу {code} немає в Переліку № 697")
                if code not in have:
                    e["esoz"].append({"code": code, "name": t["name"], "nk031": t["nk031"],
                                      "why": why})
            e["manual"] = m["why"]
        log(f"Вручну: «{m['match'][:50]}…» — {len(m['refs'])} кодів НК 024, "
            f"{len(m['esoz'])} типів Переліку № 697")


# ──────────────────────────────────── збірка ─────────────────────────────────

def build():
    refs = load_refs()
    n697 = load_nakaz697()
    log(f"Наказ 697: {len(n697['types'])} типів обладнання для Реєстру СГ")
    # Однослівні назви довідників — словник «це справді виріб» для розрізання
    # вимог по «та/або» (див. split_names). Перелік наказу 697 дає сюди те,
    # чого в НК 031 немає в однослівній формі: «відеогістероскоп»,
    # «відеоцистоскоп» — без них перелік із п'яти ендоскопів не розрізався.
    device_words = {toks(nm)[0] for _, _, nm, _ in refs if len(toks(nm)) == 1}
    device_words |= {toks(t["name"])[0] for t in n697["types"]
                     if len(toks(t["name"])) == 1}
    rows, heads = parse_packages(PKG_JSON, device_words)
    matcher = Matcher(refs, device_words)

    # ── звід однакових вимог
    items = {}
    for r in rows:
        sid = slug(r["name"])
        e = items.setdefault(sid, {"id": sid, "names": Counter(), "rows": []})
        e["names"][r["name"]] += 1
        e["rows"].append(r)

    for e in items.values():
        e["name"] = e["names"].most_common(1)[0][0]
        e["kind"] = "умова" if CONDITION.match(e["name"]) else "виріб"
        e["pkgs"] = sorted({r["pkg"] for r in e["rows"]}, key=lambda n: int(re.match(r"\d+", n).group()))
        e["critical"] = any(r["critical"] for r in e["rows"])
        e["refs"] = ([] if e["kind"] == "умова" else
                     [{"src": s, "code": c, "name": n, "score": sc, "band": bd,
                       "where": wh}
                      for sc, s, c, n, bd, wh in matcher.find(e["name"])])

    # ── обов'язок реєстрації в ЕСОЗ (наказ 697)
    #
    # Тут навмисно НЕ обчислені бали: це твердження про обов'язок ЗОЗ, а не
    # підказка. Пов'язуємо лише тоді, коли всі значущі слова типу з Переліку
    # є у вимозі. Одна вимога може вести на кілька типів — «комп'ютерний
    # томограф» у Переліку розписаний на чотири класи за кількістю зрізів,
    # і який саме, вирішує ЗОЗ при реєстрації.
    types = [(t, esoz_core(t["name"])) for t in n697["types"]]
    for e in items.values():
        if e["kind"] != "виріб":
            e["esoz"] = []
            continue
        et = set(toks(e["name"]))
        e["esoz"] = [{"code": t["code"], "name": t["name"], "nk031": t["nk031"]}
                     for t, core in types if core and core <= et]

    apply_manual(items, refs, n697)

    entries = sorted(items.values(), key=lambda e: (-len(e["rows"]), e["name"]))
    devices = [e for e in entries if e["kind"] == "виріб"]
    tally = Counter(e["refs"][0]["band"] if e["refs"] else "—" for e in devices)
    exact = [e for e in devices if e["refs"] and e["refs"][0]["band"] == "точний"]
    log(f"Зведено: {len(entries)} унікальних вимог "
        f"({len(devices)} виробів, {len(entries) - len(devices)} умов); "
        + ", ".join(f"{k}: {v}" for k, v in tally.most_common()))

    # ── координати назв у тексті вимог (для spec-links.js)
    by_name = {slug(r["name"]): e["id"] for e in entries for r in e["rows"]}
    links, dropped = defaultdict(list), 0
    for h in heads:
        spans, cursor = [], 0
        for part in h["p"]:
            eid = by_name.get(slug(part))
            if not eid:
                continue
            off = h["h"].find(part, cursor)
            if off < 0:
                dropped += 1
                continue
            spans.append([off, len(part), eid])
            cursor = off + len(part)
        if spans:
            links[h["pkg"]].append({"h": h["h"], "p": spans})
    pkg_links = {}
    for pkg, rr in links.items():
        seen, uniq = set(), []
        for r in rr:
            if r["h"] in seen:
                continue
            seen.add(r["h"])
            uniq.append(r)
        pkg_links[pkg] = uniq
    log(f"Лінки в пакетах: {sum(len(v) for v in pkg_links.values())} вимог "
        f"у {len(pkg_links)} пакетах" + (f", поза текстом {dropped}" if dropped else ""))

    meta = {
        "generated": time.strftime("%Y-%m-%d"),
        "source": {
            "packages": {
                "title": "Специфікації пакетів ПМГ-2026, блок «Вимоги до переліку обладнання»",
                "order": "постанова КМУ від 31.12.2025 № 1808",
            },
            "refs": [
                {"key": "nk024", "title": "НК 024:2023 «Класифікатор медичних виробів» (GMDN)",
                 "page": "nk024.html"},
                {"key": "nk031", "title": "НК 031:2024 «Національна номенклатура медичних виробів» (EMDN)",
                 "page": "nk031.html"},
                {"key": "tabel", "title": "Табелі матеріально-технічного оснащення (накази МОЗ)",
                 "page": "tabel.html"},
            ],
        },
        "counts": {
            "mentions": len(rows),
            "entries": len(entries),
            "devices": len(devices),
            "conditions": len(entries) - len(devices),
            "packages": len({r["pkg"] for r in rows}),
            "exact": tally["точний"],
            "likely": tally["ймовірний"],
            "broader": tally["ширший"],
            "manual": tally["вручну"],
            "unmatched": tally["—"],
            "esoz_items": sum(1 for e in devices if e["esoz"]),
            "esoz_types": len({t["code"] for e in devices for t in e["esoz"]}),
            "esoz_total": len(n697["types"]),
        },
        "nakaz697": n697.get("order", {}),
        "esoz_attributes": n697.get("attributes", []),
        "notes": [
            "Блок обладнання пакета 42 містить таблицю «Медичний кошик» — перелік "
            "лікарських засобів. Її клітинки не є вимогами до обладнання і в реєстр "
            "не потрапили.",
            "Частина вимог блоку — не вироби, а умови («приєднання внутрішніх мереж "
            "до резервного джерела електропостачання»). Вони показані окремим видом "
            "і в довідниках не шукаються.",
            "Специфікації, GMDN і табелі називають одне й те саме різними словами, "
            "тож зіставлення дає КАНДИДАТІВ із балом, а не єдиний правильний код. "
            "«Точний» — бал від 0,85, «ймовірний» — від 0,45, «ширший» — коли назва "
            "довідника цілком міститься у вимозі (табельний «Дефібрилятор» проти "
            "«портативний дефібрилятор з функцією синхронізації»).",
            "Кількість («щонайменше 9») винесена з назви в окреме поле: інакше той "
            "самий апарат розпадається на десяток різних позицій.",
        ],
        "top_unmatched": [
            {"name": e["name"], "hits": len(e["rows"]), "pkgs": len(e["pkgs"])}
            for e in devices if not e["refs"]
        ][:40],
    }

    index = [{"id": e["id"], "name": e["name"], "kind": e["kind"],
              "hits": len(e["rows"]), "pkgs": e["pkgs"], "critical": e["critical"],
              "refs": len(e["refs"]), "esoz": len(e["esoz"]),
              "band": e["refs"][0]["band"] if e["refs"] else ""} for e in entries]

    cards = {e["id"]: {
        "id": e["id"], "name": e["name"], "kind": e["kind"],
        "aliases": [n for n, _ in e["names"].most_common() if n != e["name"]],
        "critical": e["critical"], "pkgs": e["pkgs"], "refs": e["refs"],
        "esoz": e["esoz"], "manual": e.get("manual", ""),
        "rows": [{"pkg": r["pkg"], "title": r["title"], "scope": r["scope"],
                  "qty": r["qty"], "critical": r["critical"], "name": r["name"]}
                 for r in e["rows"]],
    } for e in entries}

    write(DATA / "equipment_meta.json", meta)
    write(DATA / "equipment_index.json", index)
    write(DATA / "equipment_cards.json", cards)
    # Коди ЕСОЗ їдуть окремою мапою, а не в кожен зсув: та сама вимога
    # трапляється в десятках пакетів, і дублювати коди в кожному спані —
    # роздути файл утричі задарма.
    write(DATA / "equipment_pkg.json",
          {"generated": meta["generated"], "pkgs": pkg_links,
           "names": {e["id"]: e["name"] for e in entries},
           "esoz": {e["id"]: [t["code"] for t in e["esoz"]]
                    for e in entries if e["esoz"]}})
    log(f"Готово: {len(entries)} вимог, {len(exact)} точних збігів із довідниками")


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8")
    log(f"  → {path.name}  {path.stat().st_size // 1024} КБ")


if __name__ == "__main__":
    build()
