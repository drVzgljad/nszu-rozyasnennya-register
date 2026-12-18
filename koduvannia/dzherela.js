/* Джерела довідників (код, обладнання, кадри) — сторінка порталу.
 *
 * Дані: data/sources.json          рівні, джерела, відомі розбіжності
 *       data/sources_journal.json  журнал правок (вантажиться, коли його відкрили)
 * Обидва збирає tools/sources_public.py з реєстру джерел. Сторінка нічого не рахує
 * сама: вона лише показує те, що знайшла звірка джерел під час збірки.
 */
(function () {
  'use strict';

  const DATA_V = '20261218a';           // піднімати разом із перезбіркою даних
  const KIND = {
    normative: 'нормативний акт',
    nszu: 'документ НСЗУ',
    reference: 'довідково, не підстава для оплати',
    reconstruction: 'відновлено з даних',
    own: 'ведеться відділом',
  };
  const FIX = { homoglyph: 'латинська літера в слові', 'cyr-code': 'кирилиця в коді' };
  const JOURNAL_CAP = 200;
  // назви файлів даних у переліку розбіжностей → людські назви
  const FILE_LABEL = {
    resolution_1808: 'Постанова № 1808 (2026 рік), дані розділу «Постанова»',
    resolution_1503: 'Постанова № 1503 (2025 рік)',
    comparison_2025_2026: 'Порівняння постанов 2025 ↔ 2026',
  };
  const groupLabel = (g) => {
    const key = g.replace(/\.json$/, '').replace(/^.*\//, '');
    return FILE_LABEL[key] || key;
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n) => Number(n).toLocaleString('uk-UA');
  const norm = (s) => (window.PMG_SEARCH ? window.PMG_SEARCH.text(s) : String(s).toLowerCase());

  let DB = null;
  let JOURNAL = null;
  const SRC = {};

  function sourceCard(s) {
    const rows = [];
    if (s.canon) rows.push(['Головне для', esc(s.canon)]);
    if (s.edition) rows.push(['Редакція', esc(s.edition)]);
    if (s.built) rows.push(['Дані зібрано', esc(s.built)]);
    if (s.facts && s.facts.length) {
      rows.push(['Обсяг', '<span class="dz-facts">' +
        s.facts.map(([k, v]) => `<span><b>${esc(v)}</b> ${esc(k)}</span>`).join('') + '</span>']);
    }
    if (s.fixes) {
      const kinds = Object.entries(s.fixes.kinds).map(([k, n]) => `${esc(FIX[k] || k)} — ${nf(n)}`).join('; ');
      rows.push(['Правок у журналі', `<a href="#dzJournal" data-journal="${esc(s.id)}">${nf(s.fixes.count)}</a> (${kinds})`]);
    }
    if (s.note) rows.push(['Застереження', esc(s.note)]);
    return `<span class="dz-kind dz-kind--${esc(s.kind)}">${esc(KIND[s.kind] || s.kind)}</span>
      <dl class="dz-dl">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      ${s.readable ? `<a class="dz-open" href="../${esc(s.readable)}">Відкрити джерело на порталі →</a>` : ''}`;
  }

  function levelsHtml(levels) {
    return levels.map((lv) => {
      const s = SRC[lv.source];
      const sub = [s.edition, s.built ? 'зібрано ' + s.built : ''].filter(Boolean).join(' · ');
      return `<details class="dz-level">
        <summary>
          <span class="dz-n">${lv.n}</span>
          <span class="dz-lt">${esc(lv.title)}<span class="dz-lw">${esc(lv.what)}</span></span>
          <span class="dz-ls">${esc(s.title)}<span class="dz-le">${esc(sub)}</span></span>
          <span class="dz-chev" aria-hidden="true">›</span>
        </summary>
        <div class="dz-body">${sourceCard(s)}</div>
      </details>`;
    }).join('');
  }

  // Три ланцюжки: код, обладнання, кадри. У кожного — рівні й примітки до них.
  function renderChains() {
    const chains = DB.chains || [{ key: 'code', title: 'Код', question: '', levels: DB.levels }];
    $('dzChains').innerHTML = chains.map((ch) => {
      const inChain = new Set(ch.levels.map((lv) => lv.source));
      const notes = DB.sources.filter((s) => (s.chain || 'code') === ch.key && !inChain.has(s.id));
      const path = ch.levels.map((lv) => esc(lv.title)).join(' → ');
      return `<section class="dz-chainbox" id="dz-${esc(ch.key)}" aria-labelledby="dzH-${esc(ch.key)}">
        <h2 id="dzH-${esc(ch.key)}">${esc(ch.title)}${ch.question
          ? `<span class="dz-q">${esc(ch.question)}</span>` : ''}</h2>
        <p class="dz-sub">${path}</p>
        <div class="dz-chain">${levelsHtml(ch.levels)}</div>
        ${notes.length ? `<h3 class="dz-noteh">Примітки до рівнів</h3>
        <div class="dz-notes">${notes.map((s) =>
          `<article class="dz-note"><h3>${esc(s.title)}</h3>${
            s.role ? `<p class="dz-role">${esc(s.role)}</p>` : ''}${sourceCard(s)}</article>`).join('')}</div>` : ''}
      </section>`;
    }).join('');
    $('dzToc').innerHTML = chains.map((ch) =>
      `<a href="#dz-${esc(ch.key)}">${esc(ch.title)}<span>${ch.levels.length} ${
        ch.levels.length < 5 ? 'рівні' : 'рівнів'}</span></a>`).join('');
  }

  // «Таблиця співставлення: E12.62» → група «Таблиця співставлення», код «E12.62»
  function renderChecks() {
    $('dzChecks').innerHTML = DB.checks.map((c) => {
      const n = c.items.length;
      let body = c.about ? `<p>${esc(c.about)}</p>` : '';
      if (!n) {
        body += '<p>Розбіжностей немає.</p>';
      } else if (c.id === 'names') {
        body += '<ul class="dz-rows">' + c.items.map((it) =>
          `<li>${esc(it.k)}<small>${esc(it.n)}</small></li>`).join('') + '</ul>';
      } else {
        const groups = new Map();
        const loose = [];
        for (const it of c.items) {
          const i = it.k.indexOf(': ');
          const code = i > 0 ? it.k.slice(i + 2) : '';
          if (i > 0 && /^[\wА-ЯІЇЄҐ.\-]+$/.test(code)) {
            const g = it.k.slice(0, i);
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push(it);
          } else {
            loose.push(it);
          }
        }
        for (const [g, items] of groups) {
          const why = [...new Set(items.map((it) => it.n))].join('; ');
          body += `<div class="dz-grp"><b>${esc(groupLabel(g))}</b> — ${nf(items.length)}
            <small class="dz-was">(${esc(why)})</small>
            <div class="dz-codes">${items.map((it) =>
              `<span class="dz-code" title="${esc(it.n)}">${esc(it.k.slice(it.k.indexOf(': ') + 2))}</span>`).join('')}</div></div>`;
        }
        if (loose.length) {
          body += '<ul class="dz-rows">' + loose.map((it) =>
            `<li>${esc(it.k)}${it.n ? `<small>${esc(it.n)}</small>` : ''}</li>`).join('') + '</ul>';
        }
      }
      return `<details class="dz-check">
        <summary><span class="dz-cnt${n ? '' : ' dz-cnt--zero'}">${nf(n)}</span><span>${esc(c.title)}</span></summary>
        <div class="dz-check-body">${body}</div>
      </details>`;
    }).join('');
  }

  // ── журнал ──
  function markDiff(was, now) {
    // підсвітити символи, що змінились (рядки однакової довжини — заміна літер)
    if (was.length !== now.length) return [esc(was), esc(now)];
    let a = '', b = '';
    for (let i = 0; i < was.length; i++) {
      if (was[i] === now[i]) { a += esc(was[i]); b += esc(now[i]); }
      else { a += `<mark>${esc(was[i])}</mark>`; b += `<mark>${esc(now[i])}</mark>`; }
    }
    return [a, b];
  }

  function renderJournal() {
    if (!JOURNAL) return;
    const src = $('dzJSrc').value, kind = $('dzJKind').value, q = norm($('dzJQ').value.trim());
    const rows = JOURNAL.rows.filter((r) =>
      (!src || r[0] === src) && (!kind || r[1] === kind) &&
      (!q || norm(r[2] + ' ' + r[3] + ' ' + r[4]).includes(q)));
    $('dzJCount').textContent = rows.length
      ? `Записів: ${nf(rows.length)}` + (rows.length > JOURNAL_CAP ? ` · показано перші ${JOURNAL_CAP}` : '')
      : 'Нічого не знайдено';
    $('dzJRows').innerHTML = rows.slice(0, JOURNAL_CAP).map((r) => {
      const [a, b] = markDiff(r[3], r[4]);
      const times = r[5] > 1 ? ` <span class="dz-was">× ${nf(r[5])}</span>` : '';
      return `<tr><td>${esc(shortTitle(r[0]))}</td><td>${esc(r[2])}</td>
        <td class="dz-was">${a}</td><td>${b}${times}</td></tr>`;
    }).join('');
  }

  function shortTitle(id) {
    return { nk025: 'НК 025', nk026: 'НК 026', mapping: 'Таблиця співставлення', letters: 'Листи НСЗУ' }[id] ||
      (SRC[id] ? SRC[id].title : id);
  }

  async function openJournal(preset) {
    const box = $('dzJournal');
    box.open = true;
    if (!JOURNAL) {
      $('dzJCount').textContent = 'Завантаження…';
      try {
        JOURNAL = await (await fetch(`data/sources_journal.json?v=${DATA_V}`)).json();
      } catch (e) {
        $('dzJCount').textContent = 'Не вдалося завантажити журнал. Оновіть сторінку.';
        return;
      }
      const ids = [...new Set(JOURNAL.rows.map((r) => r[0]))];
      $('dzJSrc').insertAdjacentHTML('beforeend',
        ids.map((id) => `<option value="${esc(id)}">${esc(shortTitle(id))}</option>`).join(''));
      const kinds = [...new Set(JOURNAL.rows.map((r) => r[1]))];
      $('dzJKind').insertAdjacentHTML('beforeend',
        kinds.map((k) => `<option value="${esc(k)}">${esc(FIX[k] || k)}</option>`).join(''));
    }
    if (preset !== undefined) $('dzJSrc').value = preset;
    renderJournal();
  }

  function renderStats() {
    const known = DB.checks.reduce((n, c) => n + c.items.length, 0);
    const cells = [
      [(DB.chains || [1]).length, 'ланцюжки'],
      [DB.sources.length, 'джерел'],
      [nf(DB.journalTotal), 'записів у журналі правок'],
      [nf(known), 'відомих розбіжностей'],
    ];
    $('dzStats').innerHTML = cells.map(([v, t]) =>
      `<div class="stat"><strong>${esc(v)}</strong><span>${esc(t)}</span></div>`).join('');
    $('dzJournalN').textContent = `${nf(DB.journalTotal)} записів`;
    const d = DB.generated.split('-').reverse().join('.');
    $('dzFoot').textContent = `Звірку джерел виконано ${d}. ` + (DB.newCount
      ? `Ще не розглянуто розбіжностей: ${nf(DB.newCount)} — вони в переліку вище.`
      : 'Нових розбіжностей немає.');
  }

  // ── Таблиця співставлення ↔ AR-DRG ────────────────────────────────────────
  /* Зрізи розбіжностей Таблиці з першоджерелом AR-DRG (koduvannia/data/audit.json, збирач — набір
     koduvannia у реєстрі джерел). До 18.12.2026 це була шухляда «Аудит» у «Кодуванні випадку»;
     код перенесено сюди без змін логіки, бо це звірка джерел, а не кодування випадку. */
  const codeNorm = (s) => (window.PMG_SEARCH ? window.PMG_SEARCH.code(s) : String(s).trim().toUpperCase());
  let AUD = null, slice = 'odk';
  async function needAud() {
    // мітка та сама, що була в «Кодуванні випадку» (V у koduvannia.js): файл збирає набір koduvannia
    if (!AUD) AUD = await (await fetch('data/audit.json?v=41')).json();
  }

  async function runAudit() {
    const out = $('aOut');
    out.innerHTML = '<div class="kd-card kd-card-empty">Читаю аудит…</div>';
    await needAud();
    const q = codeNorm($('aQ').value);
    const c = AUD.counts;
    let html = '', n = 0;

    if (slice === 'odk') {
      const rows = AUD.odkTable.filter((r) => !q || codeNorm(r[0]).includes(q));
      n = rows.length;
      html = `<div class="kd-scroll"><table class="kd-tbl">
        <thead><tr><th>Клас</th><th class="num">У нас кодів</th>
          <th class="num">У першоджерелі</th><th class="num">Спільних</th>
          <th class="num">Лише в нас</th><th class="num">Лише в першоджерелі</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td><b>${esc(r[0])}</b></td>
          <td class="num">${r[1]}</td><td class="num">${r[2]}</td><td class="num">${r[3]}</td>
          <td class="num">${r[4]}</td><td class="num">${r[5]}</td></tr>`).join('')}</tbody></table></div>
        <p class="kd-hint">Класи 23А і 24 — українські: у моделі AR-DRG таких немає,
          тому порівнювати їх нема з чим.</p>`;
    } else if (slice === 'groups') {
      html = `<div class="kd-card"><p><b>Групи, яких немає в першоджерелі
        (${AUD.groupsOnlyOurs.length}):</b><br>${AUD.groupsOnlyOurs.map((g) =>
          `<span class="kd-chip">${esc(g)}</span>`).join(' ')}</p>
        <p style="margin-top:14px"><b>Групи першоджерела, яких немає в постанові
        (${AUD.groupsOnlyAr.length}):</b><br>${AUD.groupsOnlyAr.map((g) =>
          `<span class="kd-chip">${esc(g)}</span>`).join(' ')}</p></div>`;
      n = AUD.groupsOnlyOurs.length + AUD.groupsOnlyAr.length;
    } else {
      const src = { dxDiff: AUD.dxDiff, ivDiff: AUD.ivDiff,
                    dxMissing: AUD.dxMissing }[slice] || [];
      const rows = src.filter((r) => !q || codeNorm(r[0]).includes(q) ||
        JSON.stringify(r).toUpperCase().includes(q));
      n = rows.length;
      const head = slice === 'dxMissing'
        ? '<tr><th>Код</th><th>Клас</th><th>Групи за першоджерелом</th></tr>'
        : '<tr><th>Код</th><th>Наші групи</th><th>За першоджерелом</th><th>Різниця</th></tr>';
      const body = rows.slice(0, 600).map((r) => {
        if (slice === 'dxMissing') {
          return `<tr><td><b>${esc(r[0])}</b></td><td>${esc(r[1])}</td>
            <td>${r[2].map((g) => `<span class="kd-chip">${esc(g)}</span>`).join(' ')}</td></tr>`;
        }
        const ours = new Set(r[1]), theirs = new Set(r[2]);
        const only1 = r[1].filter((g) => !theirs.has(g));
        const only2 = r[2].filter((g) => !ours.has(g));
        return `<tr><td><b>${esc(r[0])}</b></td>
          <td>${r[1].map((g) => `<span class="kd-chip">${esc(g)}</span>`).join(' ')}</td>
          <td>${r[2].map((g) => `<span class="kd-chip">${esc(g)}</span>`).join(' ')}</td>
          <td class="kd-src">${only1.length ? `лише в нас: ${esc(only1.join(', '))}` : ''}
            ${only2.length ? `${only1.length ? '; ' : ''}лише там: ${esc(only2.join(', '))}` : ''}</td></tr>`;
      }).join('');
      html = `<div class="kd-scroll"><table class="kd-tbl"><thead>${head}</thead>
        <tbody>${body}</tbody></table></div>
        ${rows.length > 600 ? `<p class="kd-hint">Показано перші 600 рядків із
          ${rows.length}. Повний зріз — через експорт в Excel.</p>` : ''}`;
    }

    $('aCount').textContent = `${n} рядків · усього розбіжностей: діагнози ${c.dxDiff}, ` +
      `втручання ${c.ivDiff}, немає в нас ${c.dxMissing}`;
    out.innerHTML = html;
  }

  function auditCsv() {
    if (!AUD) return;
    const rows = [];
    if (slice === 'odk') {
      rows.push(['Клас', 'У нас', 'У першоджерелі', 'Спільних', 'Лише в нас', 'Лише там']);
      for (const r of AUD.odkTable) rows.push(r);
    } else if (slice === 'groups') {
      rows.push(['Бік', 'Група']);
      for (const g of AUD.groupsOnlyOurs) rows.push(['лише в постанові', g]);
      for (const g of AUD.groupsOnlyAr) rows.push(['лише в першоджерелі', g]);
    } else if (slice === 'dxMissing') {
      rows.push(['Код', 'Клас', 'Групи за першоджерелом']);
      for (const r of AUD.dxMissing) rows.push([r[0], r[1], r[2].join(' ')]);
    } else {
      const src = slice === 'dxDiff' ? AUD.dxDiff : AUD.ivDiff;
      rows.push(['Код', 'Наші групи', 'За першоджерелом']);
      for (const r of src) rows.push([r[0], r[1].join(' '), r[2].join(' ')]);
    }
    // Спільний модуль .xlsx замість власного CSV (аудит «Довідників», В-13):
    // числа йдуть числовими клітинками, Excel не робить із них дат.
    const [head, ...body] = rows;
    window.PMG_XLSX.download({ filename: `kodyvannia_audyt_${slice}`, name: 'Зріз',
      head, rows: body, freeze: true });
  }

  function wireAudit() {
    const box = $('dzAuditBox');
    if (!box) return;
    box.addEventListener('toggle', () => { if (box.open && !AUD) runAudit().then(sumAudit); });
    box.querySelector('.kd-subtabs').addEventListener('click', (e) => {
      const b = e.target.closest('.kd-subtab');
      if (!b) return;
      slice = b.dataset.slice;
      for (const x of box.querySelectorAll('.kd-subtab')) x.classList.toggle('active', x === b);
      runAudit();
    });
    let at;
    $('aQ').addEventListener('input', () => { clearTimeout(at); at = setTimeout(runAudit, 250); });
    $('aCsv').addEventListener('click', auditCsv);
    if (location.hash === '#dzAudit') { box.open = true; }
  }
  function sumAudit() {
    if (!AUD) return;
    const c = AUD.counts;
    $('aSum').textContent = `діагнози ${nf(c.dxDiff)}, втручання ${nf(c.ivDiff)}, немає в нас ${nf(c.dxMissing)}`;
  }

  async function init() {
    try {
      DB = await (await fetch(`data/sources.json?v=${DATA_V}`)).json();
    } catch (e) {
      $('dzChains').innerHTML = '<div class="dz-err">Не вдалося завантажити дані про джерела. Оновіть сторінку.</div>';
      return;
    }
    DB.sources.forEach((s) => { SRC[s.id] = s; });
    renderStats();
    renderChains();
    renderChecks();
    wireAudit();

    $('dzJournal').addEventListener('toggle', () => { if ($('dzJournal').open) openJournal(); });
    ['dzJSrc', 'dzJKind'].forEach((id) => $(id).addEventListener('change', renderJournal));
    $('dzJQ').addEventListener('input', renderJournal);
    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-journal]');
      if (!a) return;
      e.preventDefault();
      openJournal(a.dataset.journal).then(() => $('dzJournal').scrollIntoView({ block: 'start' }));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
