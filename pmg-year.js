/* Рік програми медичних гарантій для сторінок (дзеркало pmg_year.py).
 *
 * Сторінка не пише в коді «packages_2026.json» чи «resolution_1808.json», а питає:
 *
 *   const url = await PMG_YEAR.url('packages');        // файл чинного року
 *   const url = await PMG_YEAR.url('packages', '2027'); // файл конкретного року
 *
 * Дані — data/pmg_years.json. Чинний рік рахується від дати перегляду, а не
 * записаний рядком. Перехід на новий рік = заповнити рядок року в pmg_years.json.
 *
 * Якщо в чинного року файла ще немає (постанову ухвалено, а специфікації ні),
 * url() повертає файл найближчого попереднього року, у якого він є, — сторінка
 * працює, а info() каже, що дані за інший рік (fallback), щоб це можна було показати.
 *
 * Підключати ЗВИЧАЙНИМ тегом script перед скриптом розділу. Без DOM, без залежностей.
 */
(function (g) {
  'use strict';

  // Корінь сайту — від власного розташування модуля (як у pmg-code-search.js).
  const ROOT = (function () {
    try {
      const src = g.document && g.document.currentScript && g.document.currentScript.src;
      return src ? src.replace(/[^/]*$/, '') : '';
    } catch (e) { return ''; }
  })();

  // Версія самого модуля (?v= у тезі script). Покажчик року модуль просить із нею ж: service worker
  // віддає дані з кешу (cache-first), і без цього змінений pmg_years.json доїжджав лише з другого
  // відкриття (урок 14.12.2026: новий ключ `approval` → кнопка «Етапи погодження» не з'являлась).
  // Змінив pmg_years.json — підніми ?v= у pmg-year.js у всіх HTML, де його підключено.
  const VERSION = (function () {
    try {
      const src = g.document && g.document.currentScript && g.document.currentScript.src;
      return src ? new URL(src).searchParams.get('v') || '' : '';
    } catch (e) { return ''; }
  })();

  const abs = (rel) => (ROOT ? new URL(rel, ROOT).href : rel);
  const iso = (d) => {
    if (!d) d = new Date();
    if (typeof d === 'string') {
      const m = d.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
      return m ? `${m[3]}-${m[2]}-${m[1]}` : d.slice(0, 10);
    }
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };

  let loading = null;
  function load() {
    if (!loading) {
      loading = fetch(abs('data/pmg_years.json') + (VERSION ? `?v=${encodeURIComponent(VERSION)}` : ''))
        .then((r) => { if (!r.ok) throw new Error('pmg_years.json: ' + r.status); return r.json(); });
    }
    return loading;
  }

  const get = (data, year) => data.years.find((y) => y.year === String(year)) || null;
  const forDate = (data, d) => {
    const day = iso(d);
    return data.years.find((y) => y.valid_from <= day && day <= y.valid_to) || null;
  };

  /** Чинний рік: override, інакше рік дати з актом, інакше найпізніший рік з актом. */
  function currentOf(data, d) {
    if (data.override) return get(data, data.override);
    const day = iso(d);
    const y = forDate(data, day);
    if (y && y.act) return y;
    return data.years.filter((x) => x.act && x.valid_from <= day)
      .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1))[0] || null;
  }

  function statusOf(y, d) {
    const day = iso(d);
    if (!y.act) return 'проєкт';
    if (day < y.valid_from) return 'набирає чинності ' + y.valid_from.split('-').reverse().join('.');
    if (day <= y.valid_to) return 'чинна';
    return `діяла у ${y.year} році`;
  }

  /** Де лежить файл `key` для року: {url, year, fallback}. */
  function resolve(data, key, year) {
    const want = year ? get(data, year) : currentOf(data);
    if (!want) throw new Error(`PMG_YEAR: року ${year} немає`);
    const older = data.years.filter((y) => y.valid_from <= want.valid_from)
      .sort((a, b) => (a.valid_from < b.valid_from ? 1 : -1));
    for (const y of older) {
      const f = y.files && y.files[key];
      if (f) return { url: abs(f), year: y.year, fallback: y.year !== want.year, want: want.year };
    }
    throw new Error(`PMG_YEAR: файла «${key}» немає в жодному році до ${want.year}`);
  }

  /** Найближчий рік ПІСЛЯ чинного, у якого вже є файл `key` (наприклад, `approval` — етапи
   *  погодження ПМГ наступного року), або null. Щойно той рік стане чинним — null. */
  function nextWithOf(data, key, d) {
    const cur = currentOf(data, d);
    const next = data.years.filter((y) => y.year > cur.year && y.files && y.files[key])
      .sort((a, b) => (a.year > b.year ? 1 : -1))[0];
    return next ? next.year : null;
  }

  g.PMG_YEAR = {
    load,
    /** Рік після чинного з файлом `key` або null (меню й Ctrl+K: «Етапи погодження ПМГ-…»). */
    nextWith: (key, d) => load().then((data) => nextWithOf(data, key, d)),
    /** Адреса файла даних року (за замовчуванням — чинного). */
    url: (key, year) => load().then((data) => resolve(data, key, year).url),
    /** Те саме з поясненням: {url, year, fallback, want}. */
    info: (key, year) => load().then((data) => resolve(data, key, year)),
    /** Рядок чинного року з pmg_years.json. */
    current: (d) => load().then((data) => currentOf(data, d)),
    /** Рік, у межах якого лежить дата (наприклад, дата виписки випадку). */
    forDate: (d) => load().then((data) => forDate(data, d)),
    /** Статус року на дату: «проєкт», «набирає чинності …», «чинна», «діяла у … році». */
    status: (year, d) => load().then((data) => statusOf(get(data, year), d)),
    // чисті функції для тестів і для сторінок, які вже мають дані
    _pure: { currentOf, forDate, statusOf, resolve, iso, nextWithOf },
  };
})(typeof window !== 'undefined' ? window : globalThis);
