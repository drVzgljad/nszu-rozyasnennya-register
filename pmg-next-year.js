/* Вимоги наступного року до пакета — один рядок для будь-якого розділу порталу (з 09.12.2026).
 *
 * НСЗУ оприлюднює вимоги до надавачів на наступний рік раніше, ніж ухвалено Порядок. Навігатор
 * пакетів показує їх окремою вкладкою з перемикачем змін (pakety/index.html?year=…), а решта
 * порталу — Кодер, Кадри, Обладнання, паспорт пакета, Ctrl+K — каже одним рядком: «у вимогах на
 * 2027 рік у цьому розділі змінено стільки-то пунктів» і веде туди. Правило одне, тому й модуль
 * один: новий розділ не рахує зміни сам і не пише свого тексту.
 *
 *   <script src="../pmg-next-year.js?v=…" defer></script>   // перед скриптом розділу
 *   const next = await PMG_NEXT.load();                       // null, якщо набору немає
 *   box.innerHTML = PMG_NEXT.line(next, '7', 'specialists');  // '' — нема чого казати
 *
 * Дані — pakety/data/next_year.json (малий зведений набір, його пише
 * pakety/build_packages_changes.py разом із повним порівнянням). Якщо оприлюднений рік уже став
 * чинним (data/pmg_years.json), модуль мовчить: порівнювати чинне з чинним нема чого.
 */
(function (g) {
  'use strict';

  const ROOT = (function () {
    try {
      const src = g.document && g.document.currentScript && g.document.currentScript.src;
      if (src) return new URL('.', src).href;
    } catch (e) { /* нижче запасний шлях */ }
    return '';
  })();
  const abs = (path) => (ROOT ? new URL(path, ROOT).href : path);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const SECTION = {
    specification: 'Що входить у пакет', conditions: 'Умови надання', grounds: 'Підстави надання',
    organization: 'Організаційні вимоги', specialists: 'Спеціалісти', equipment: 'Обладнання',
    other: 'Інші вимоги', annex: 'Додатки',
  };

  let loading = null;
  function load() {
    if (!loading) {
      loading = g.fetch(abs('pakety/data/next_year.json'))
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) return null;
          // оприлюднений рік уже чинний — рядок більше не потрібен
          const current = g.PMG_YEAR ? g.PMG_YEAR.current().then((y) => y && y.year).catch(() => null) : Promise.resolve(null);
          return current.then((year) => (year && year >= data.to ? null : data));
        })
        .catch(() => null);
    }
    return loading;
  }

  /** Слова про лічильники: «змінено 6, нове 1, вилучено 3». Порожньо — змін тексту немає. */
  function words(c) {
    if (!c) return '';
    return [c.changed ? `змінено ${c.changed}` : '', c.added ? `нове ${c.added}` : '',
      c.removed ? `вилучено ${c.removed}` : '', c.moved ? `перенесено ${c.moved}` : ''].filter(Boolean).join(', ');
  }

  /** Що відомо про пакет у вимогах наступного року: {state: 'present' | 'absent' | 'none', …}. */
  function pkg(data, number, section) {
    const n = String(number == null ? '' : number).replace(/^0+(?=\d)/, '');
    if (!data || !n) return { state: 'none' };
    const base = abs('pakety/index.html') + `?year=${encodeURIComponent(data.to)}&package=`;
    const gone = (data.absent || []).find((a) => a.number === n);
    if (gone) {
      return { state: 'absent', number: n, into: gone.into, note: gone.note, left_out: gone.left_out || 0,
        href: gone.into ? base + encodeURIComponent(gone.into) + (gone.left_out ? '&section=_left' : '')
          : base + 'absent-' + encodeURIComponent(n) };
    }
    const p = data.packages[n];
    if (!p) return { state: 'none' };
    const counts = section ? p.sections[section] || null : p.counts;
    return { state: 'present', number: n, counts, text: words(counts), level: counts ? counts.level || 0 : 0,
      absorbs: p.absorbs || [], href: base + encodeURIComponent(n) + (section ? '&section=' + encodeURIComponent(section) : '') };
  }

  /** Готовий рядок HTML (або ''), section — ключ розділу специфікації, якщо йдеться лише про нього. */
  function line(data, number, section) {
    const p = pkg(data, number, section);
    if (p.state === 'none') return '';
    const style = 'margin:10px 0;padding:8px 12px;border-left:3px solid var(--accent,#2f6b9e);border-radius:0 8px 8px 0;'
      + 'background:var(--accent-soft,#eaf4fc);color:var(--ink,#1f2d3d);font-size:13px;line-height:1.5';
    const head = `Вимоги на ${esc(data.to)} рік (оприлюднено НСЗУ, Порядок ще не ухвалено)`;
    let body;
    if (p.state === 'absent') {
      body = `пакета ${esc(p.number)} серед них немає` + (p.into ? `, вимоги увійшли до пакета ${esc(p.into)}`
        + (p.left_out ? `; пунктів, яких у його тексті немає: ${p.left_out}` : '') : '');
    } else {
      const where = section ? `у розділі «${SECTION[section] || section}» ` : '';
      body = p.text ? `${where}${p.text}` : `${where}текст без змін`;
      if (p.level) body += `; позначок рівня вимоги змінено: ${p.level}`;
      if (!section && p.absorbs.length) body += `; увібрав пакети ${p.absorbs.join(', ')}`;
    }
    return `<div class="pmg-next" style="${style}">${head}: ${body}. <a href="${esc(p.href)}">Показати зміни проти ${esc(data.from)} →</a></div>`;
  }

  g.PMG_NEXT = { load, pkg, line, words, _pure: { pkg, line, words } };
})(typeof window !== 'undefined' ? window : globalThis);
