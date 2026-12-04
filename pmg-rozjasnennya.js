/* Роз'яснення НСЗУ до пакета — одне правило для всіх розділів (PMG_CLAR).
 *
 * З 04.12.2026: навігатор пакетів і паспорт пакета показували різні роз'яснення
 * (у навігаторі лист 22282/8-15-25 до пакета 70 був, у паспорті — ні), бо кожен
 * брав їх зі свого джерела. Тепер обидва питають тут.
 *
 * Правило — об'єднання двох джерел без повторів (за номером листа):
 *   1. Нова підсистема роз'яснень (rozjasnennya/data/index.json): документ належить
 *      пакету, якщо пакет є в його полі packages (ставить пайплайн роз'яснень за текстом).
 *   2. Старий архів (data/documents_index.json): related_document_ids пакета і група
 *      архіву НСЗУ (GROUPS) — лише ті листи, яких немає серед нових.
 * Жодне джерело не відкидається: так ні навігатор, ні паспорт не губить листа.
 * Нове правило відбору — правка цього файла, а не розділу.
 *
 * Підключати звичайним <script> до скрипта розділу. Працює без залежностей.
 */
(function () {
  "use strict";

  // Стара група архіву НСЗУ → пакет (до підсистеми роз'яснень; лише запасний шлях)
  const GROUPS = {
  "01": ["ПМД"],
  "03": ["Хірургія-стаціонар"],
  "04": ["Стаціонарна-допомога-без-операцій"],
  "05": ["Інсульт"],
  "06": ["Інфаркт"],
  "07": ["Допомога-при-пологах"],
  "08": ["Допомога-новонародженим"],
  "09": ["Амбулаторна-допомога"],
  "16": ["Гемодіаліз"],
  "18": ["Радіологічне-лікування"],
  "19": ["Психіатрична-допомога"],
  "20": ["Туберкульоз-ПМД"],
  "23": ["Паліативна-допомога"],
  "24": ["Паліативна-допомога"],
  "34": ["Стоматологічна-допомога"],
  "37": ["Перитонеальний-діаліз"],
  "53": ["Реабілітація", "Пакети-53-54"],
  "54": ["Реабілітація", "Пакети-53-54"],
  "60": ["Медогляд-ТЦК"],
  "63": ["Лікування-безпліддя-ДРТ"],
  "64": ["Трансплантація"],
  "86": ["Медична-допомога-дітям"]
  };

  let loading = null;

  // base — шлях до кореня порталу від сторінки ("../" для розділів)
  function load(base) {
    if (!loading) {
      loading = fetch((base || "../") + "rozjasnennya/data/index.json")
        .then((r) => (r.ok ? r.json() : { documents: [] }))
        .then((d) => d.documents || [])
        .catch(() => []);
    }
    return loading;
  }

  function byDateDesc(a, b) {
    return String(b.date || "").localeCompare(String(a.date || ""));
  }

  const normNo = (x) => { const v = String(x || "").toLowerCase().replace(/\s+/g, "").replace(/[–—]/g, "-");
    return v.includes("/") ? "no:" + v : ""; };
  const fileKey = (u) => { const m = String(u || "").match(/([A-Za-z0-9]{16,})(?:\.\w+)?$/); return m ? "f:" + m[1] : ""; };
  const normTitle = (t) => { const v = String(t || "").toLowerCase().replace(/[’ʼ'`"«»]/g, "").replace(/\s+/g, " ").trim();
    return v.length > 30 ? "t:" + v : ""; };

  /* pkg — запис пакета (number, related_document_ids); docs — документи нової підсистеми;
   * legacy — документи старого архіву (може бути порожнім).
   * Повертає { fresh: [...], legacy: [...] } — legacy лише без тих, що вже є серед fresh. */
  function forPackage(pkg, docs, legacy) {
    const n = String(pkg.number);
    const fresh = (docs || []).filter((d) => (d.packages || []).map(String).includes(n)).sort(byDateDesc);
    // той самий лист у двох джерелах: файл на сайті НСЗУ, номер або назва в архіві
    const have = new Set();
    fresh.forEach((d) => [fileKey(d.url), normNo(d.number), normTitle(d.archive_title), normTitle(d.title)]
      .forEach((k) => k && have.add(k)));
    const ids = pkg.related_document_ids || [];
    const groups = GROUPS[n.padStart(2, "0")] || [];
    const old = (legacy || []).filter((doc) => (ids.includes(doc.id) || groups.includes(doc.package))
      && ![fileKey(doc.source_url), normNo(doc.document_number), normTitle(doc.archive_title), normTitle(doc.title)]
        .some((k) => k && have.has(k)));
    return { fresh, legacy: old };
  }

  function count(pkg, docs, legacy) {
    const r = forPackage(pkg, docs, legacy);
    return r.fresh.length + r.legacy.length;
  }

  // Реквізити листа: «роз'яснення № 22282/8-15-25 від 27.05.2025»
  function requisites(d) {
    const ua = (iso) => (iso || "").slice(0, 10).split("-").reverse().join(".");
    return [d.kind, d.number ? "№ " + d.number : "", d.date ? "від " + ua(d.date) : ""].filter(Boolean).join(" ");
  }

  function url(d, base) {
    return (base || "../") + "rozjasnennya/index.html?doc=" + encodeURIComponent(d.id);
  }

  window.PMG_CLAR = { load, forPackage, count, requisites, url, GROUPS };
})();
