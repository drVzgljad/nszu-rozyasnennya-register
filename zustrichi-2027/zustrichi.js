/* Зустрічі з ЗОЗ: контрактування 2027. Дані — data/meetings.json (збирає build_meetings_data.py). */
(function () {
  'use strict';
  const STATUS = {
    voice: { label: 'Відповідь НСЗУ на зустрічі', cls: '' },
    chat: { label: 'Відповідь НСЗУ в чаті', cls: '' },
    draft: { label: 'Проєкт відповіді відділу', cls: 'draft' },
    route: { label: 'Передати за належністю', cls: 'route' },
  };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().replace(/[’ʼ`']/g, "'").replace(/ё/g, 'е');
  const fmtDate = (iso) => iso.split('-').reverse().join('.');

  let data = null;
  let cur = null;
  const st = { q: '', status: '', topic: '' };

  function hl(text, terms) {
    let out = esc(text);
    terms.forEach((t) => {
      if (t.length < 2) return;
      const re = new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
      out = out.replace(re, '<mark>$1</mark>');
    });
    return out;
  }

  function renderStats() {
    const all = data.meetings.flatMap((m) => m.items);
    const ok = all.filter((i) => i.status === 'voice' || i.status === 'chat').length;
    $('zmStats').innerHTML = [
      ['Зустрічей', data.meetings.length],
      ['Питань', all.length],
      ['З відповіддю НСЗУ', ok],
      ['Без відповіді', all.length - ok],
    ].map(([k, v]) => `<div class="stat"><strong>${v}</strong><span>${k}</span></div>`).join('');
  }

  function renderMeetings() {
    $('zmMeetings').innerHTML = data.meetings.map((m) =>
      `<button type="button" data-n="${m.n}" class="${m === cur ? 'active' : ''}">№ ${m.n} · ${fmtDate(m.date)}</button>`).join('');
    $('zmMeetings').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      cur = data.meetings.find((m) => String(m.n) === b.dataset.n);
      st.topic = ''; st.status = '';
      renderAll();
    }));
  }

  function renderInfo() {
    const m = cur;
    $('zmInfo').innerHTML = `<h2>Зустріч № ${m.n} · ${fmtDate(m.date)}</h2>
      <div class="zm-info-grid">
        <div><b>Формат</b>${esc(m.format)}</div>
        <div><b>Далі</b>${esc(m.next)}</div>
        <div><b>Запис і презентація</b>${esc(m.record)}</div>
      </div>
      <p class="zm-caveat">${esc(m.caveat)}.</p>`;
    $('zmKey').innerHTML = m.key_points.map((k) => `<li><b>${esc(k.t)}.</b> ${esc(k.d)}</li>`).join('');
  }

  function chips(el, list, key) {
    el.innerHTML = list.map(([v, label, n]) =>
      `<button type="button" data-v="${esc(v)}" class="${st[key] === v ? 'active' : ''}">${esc(label)}<small>${n}</small></button>`).join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      st[key] = st[key] === b.dataset.v ? '' : b.dataset.v;
      renderList();
    }));
  }

  function renderList() {
    const items = cur.items;
    const terms = norm(st.q).split(/\s+/).filter(Boolean);
    const match = (i) => {
      if (st.status && !(st.status === 'ok' ? (i.status === 'voice' || i.status === 'chat') : i.status === st.status)) return false;
      if (st.topic && i.topic !== st.topic) return false;
      const hay = norm([i.q, i.a, i.zoz, i.topic, 'пакет ' + i.pkg].join(' '));
      return terms.every((t) => hay.includes(t));
    };
    const shown = items.filter(match);
    const cntBy = (f) => items.filter(f).length;
    chips($('zmStatus'), [
      ['ok', 'З відповіддю НСЗУ', cntBy((i) => i.status === 'voice' || i.status === 'chat')],
      ['draft', STATUS.draft.label, cntBy((i) => i.status === 'draft')],
      ['route', STATUS.route.label, cntBy((i) => i.status === 'route')],
    ], 'status');
    const topics = {};
    items.forEach((i) => { topics[i.topic] = (topics[i.topic] || 0) + 1; });
    chips($('zmTopics'), Object.entries(topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => [t, t, n]), 'topic');
    $('zmCount').textContent = `Показано ${shown.length} з ${items.length}`;
    if (!shown.length) { $('zmList').innerHTML = '<div class="zm-empty">Нічого не знайдено</div>'; return; }
    $('zmList').innerHTML = shown.map((i, k) => {
      const s = STATUS[i.status];
      return `<article class="zm-item ${s.cls}">
        <div class="zm-meta"><span class="zm-badge ${s.cls}">${s.label}</span>
          <span>${esc(i.time)} · ${i.src === 'чат' ? 'чат' : 'голосом'}</span>
          <span>${hl(i.zoz, terms)}</span>
          <span>${esc(i.topic)}${i.pkg ? ' · пакет ' + esc(i.pkg) : ''}</span></div>
        <p class="zm-q">${hl(i.q, terms)}</p>
        ${i.a ? `<p class="zm-a">${hl(i.a, terms)}</p>` : '<p class="zm-a empty">Відповіді немає</p>'}
        ${i.a ? `<div class="zm-actions"><button type="button" class="action" data-k="${k}">Скопіювати відповідь</button></div>` : ''}
      </article>`;
    }).join('');
    $('zmList').querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(shown[+b.dataset.k].a); b.textContent = 'Скопійовано'; } catch (e) { b.textContent = 'Не вдалося'; }
      setTimeout(() => { b.textContent = 'Скопіювати відповідь'; }, 1500);
    }));
  }

  function renderAll() { renderMeetings(); renderInfo(); renderList(); }

  // ---------- Асистент: той самий підбір, що в панелі відділу (tools/zustrich/panel.js), лише по даних сторінки ----------
  const STOP = new Set(('будь ласка скажіть підкажіть добрий доброго ранку день дякую дякуємо питання запитання який яка яке які якщо тому можна треба потрібно ' +
    'пакет пакету пакета пакетом пакети пакетів маємо наший наша наше нашого також тобто тільки можемо будемо будуть цього цьому цьогоріч зараз ' +
    'закла заклад закладу лікарня лікарні колеги шановні вітаю стосовно відповідно відповідь надайте хотів хотіла таке такий такого року році').split(/\s+/).map((w) => w.slice(0, 5)));
  const anorm = (s) => String(s || '').toLowerCase().replace(/[’'ʼ`]/g, '').replace(/ё/g, 'е');
  const NUMFIX = [[/дев.?ят(ий|ого|ому|им)\s+пакет/g, '9 пакет'], [/восьм(ий|ого|ому|им)\s+пакет/g, '8 пакет'], [/сьом(ий|ого|ому|им)\s+пакет/g, '7 пакет'],
    [/п.?ят(ий|ого|ому|им)\s+пакет/g, '5 пакет'], [/четверт(ий|ого|ому|им)\s+пакет/g, '4 пакет'], [/трет(ій|ього|ьому|ім)\s+пакет/g, '3 пакет'],
    [/сімдесят\s*(2|друг\S*)/g, '72'], [/п.?ятдесят\s*(3|трет\S*)/g, '53'], [/п.?ятдесят\s*(4|чет\S*)/g, '54'], [/сорок\s*(7|сьом\S*)/g, '47']];
  const prep = (s) => { let t = anorm(s); for (const [re, to] of NUMFIX) t = t.replace(re, to); return t; };
  const stems = (s) => { const out = new Set(); for (const w of prep(s).split(/[^a-zа-яіїєґ0-9]+/)) { if (w.length >= 4 && !/^\d+$/.test(w)) { const x = w.slice(0, 5); if (!STOP.has(x)) out.add(x); } } return out; };
  const pkgsOf = (s) => { const t = prep(s), out = new Set(); let m;
    const re = /(\d{1,2})\s*(?:-?\s?(?:й|го|му|м|ий|ому|им))?\s*пакет|пакет\S*\s*(?:№|номер)?\s*(\d{1,2})(?:\s*(?:,|і|та|й)\s*(\d{1,2}))?(?:\s*(?:,|і|та|й)\s*(\d{1,2}))?/g;
    while ((m = re.exec(t))) for (const x of m.slice(1)) if (x) out.add(String(+x));
    return out; };
  let BANK = [], IDF = new Map();
  function indexBank() {
    const df = new Map();
    BANK = data.meetings.flatMap((m) => m.items.map((i) => ({ i, m, qs: stems(i.q), ss: stems(i.a), pk: new Set(String(i.pkg || '').split(/[^0-9]+/).filter(Boolean)) })));
    for (const b of BANK) for (const s of new Set([...b.qs, ...b.ss])) df.set(s, (df.get(s) || 0) + 1);
    IDF = new Map([...df].map(([s, n]) => [s, Math.log(1 + BANK.length / n)]));
    for (const b of BANK) { let e = 0; for (const s of b.qs) e += IDF.get(s) ** 2; for (const s of b.ss) if (!b.qs.has(s)) e += 0.16 * IDF.get(s) ** 2; b.norm = Math.sqrt(e) || 1; }
  }
  function suggest(text, limit = 5) {
    const Q = stems(text), P = pkgsOf(text), res = [];
    if (!Q.size && !P.size) return [];
    let qn = 0; for (const s of Q) qn += (IDF.get(s) || 0) ** 2; qn = Math.sqrt(qn) || 1;
    for (const b of BANK) {
      let dot = 0, hit = 0;
      for (const s of Q) { const w = IDF.get(s) || 0; if (b.qs.has(s)) { dot += w * w; hit++; } else if (b.ss.has(s)) dot += 0.4 * w * w; }
      let sc = dot / (qn * b.norm) * 100, pm = 0;
      for (const p of P) if (b.pk.has(p)) pm++;
      if (pm) sc += 12 * pm; else if (P.size && b.pk.size) sc *= 0.6;
      if (!b.i.a) sc *= 0.5;                                                     // без відповіді - нижче
      sc += b.m.n;                                                               // свіжіша зустріч - трохи вище
      if (hit >= 2 || pm) res.push({ b, sc: Math.round(sc) });
    }
    res.sort((x, y) => y.sc - x.sc);
    return res.slice(0, limit).filter((r) => r.sc >= 22);
  }
  let askTimer = 0;
  function renderAsk() {
    const text = $('zmAsk').value.trim();
    if (text.length < 12) { $('zmAsOut').innerHTML = ''; return; }
    const res = suggest(text);
    if (!res.length) { $('zmAsOut').innerHTML = '<div class="zm-empty">Схожих питань на зустрічах ще не було - питання нове.</div>'; return; }
    $('zmAsOut').innerHTML = res.map(({ b, sc }, k) => {
      const s = STATUS[b.i.status];
      return `<article class="zm-item ${s.cls}">
        <div class="zm-meta"><span class="zm-badge ${s.cls}">${s.label}</span>
          <span>№ ${b.m.n} · ${fmtDate(b.m.date)} · ${esc(b.i.time)}</span>
          <span>${esc(b.i.zoz)}</span><span>${esc(b.i.topic)}${b.i.pkg ? ' · пакет ' + esc(b.i.pkg) : ''}</span>
          <span class="zm-score" title="Наскільки питання схоже на ваше">збіг ${sc}</span></div>
        <p class="zm-q">${esc(b.i.q)}</p>
        ${b.i.a ? `<p class="zm-a">${esc(b.i.a)}</p><div class="zm-actions"><button type="button" class="action" data-as="${k}">Скопіювати відповідь</button></div>` : '<p class="zm-a empty">Відповіді немає</p>'}
      </article>`;
    }).join('');
    $('zmAsOut').querySelectorAll('button[data-as]').forEach((btn) => btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(res[+btn.dataset.as].b.i.a); btn.textContent = 'Скопійовано'; } catch (e) { btn.textContent = 'Не вдалося'; }
      setTimeout(() => { btn.textContent = 'Скопіювати відповідь'; }, 1500);
    }));
  }
  $('zmAsk').addEventListener('input', () => { clearTimeout(askTimer); askTimer = setTimeout(renderAsk, 250); });

  $('zmSearch').addEventListener('input', (e) => { st.q = e.target.value; renderList(); });
  $('zmReset').addEventListener('click', () => { st.q = ''; st.status = ''; st.topic = ''; $('zmSearch').value = ''; renderList(); });

  fetch('data/meetings.json').then((r) => r.json()).then((d) => {
    data = d;
    cur = d.meetings[d.meetings.length - 1];
    renderStats();
    renderAll();
    indexBank();
    renderAsk();
  }).catch(() => { $('zmList').innerHTML = '<div class="zm-empty">Не вдалося завантажити дані</div>'; });
})();
