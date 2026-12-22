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
  // Фільтри - набори: у межах ряду «будь-яке з вибраних», між рядами - усі умови разом. Порожній - усі.
  // meet - зустрічі, з яких беруться питання (кнопка зустрічі вгорі ставить лише її, ряд «Зустрічі» додає інші).
  const st = { q: '', status: new Set(), topic: new Set(), pkg: new Set(), meet: new Set() };
  const clearFilters = () => { st.status = new Set(); st.topic = new Set(); st.pkg = new Set(); };
  const pkgsOf = (i) => String(i.pkg || '').split(/[,;]\s*/).map((x) => x.trim()).filter(Boolean);
  const cmpPkg = (a, b) => (parseInt(a, 10) || 999) - (parseInt(b, 10) || 999) || a.localeCompare(b, 'uk');
  const isOk = (i) => i.status === 'voice' || i.status === 'chat';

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
      st.meet = new Set([cur.n]);
      clearFilters();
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

  /* Ряд кнопок-фільтрів: клік додає значення до вибраних, повторний - знімає. */
  function chips(el, list, key, title) {
    el.innerHTML = `<span class="zm-chips-title">${esc(title)}</span>` + list.map(([v, label, n]) =>
      `<button type="button" data-v="${esc(v)}" aria-pressed="${st[key].has(String(v))}" class="${st[key].has(String(v)) ? 'active' : ''}">${esc(label)}<small>${n}</small></button>`).join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const v = key === 'meet' ? Number(b.dataset.v) : b.dataset.v;
      if (st[key].has(v)) st[key].delete(v); else st[key].add(v);
      if (key === 'meet') renderMeetings();
      renderList();
    }));
  }

  /* Питання вибраних зустрічей (порожній набір - усіх), кожне знає свою зустріч. */
  function pool() {
    return data.meetings.filter((m) => !st.meet.size || st.meet.has(m.n))
      .flatMap((m) => m.items.map((i) => Object.assign({ _m: m }, i)));
  }

  function renderList() {
    const items = pool();
    const terms = norm(st.q).split(/\s+/).filter(Boolean);
    const statusOf = (i) => (isOk(i) ? 'ok' : i.status);
    const match = (i) => {
      if (st.status.size && !st.status.has(statusOf(i))) return false;
      if (st.topic.size && !st.topic.has(i.topic)) return false;
      if (st.pkg.size && !pkgsOf(i).some((p) => st.pkg.has(p))) return false;
      const hay = norm([i.q, i.a, i.zoz, i.topic, 'пакет ' + i.pkg].join(' '));
      return terms.every((t) => hay.includes(t));
    };
    const shown = items.filter(match);
    reportList = shown;
    updateReport();
    const cntBy = (f) => items.filter(f).length;
    const allItems = data.meetings.flatMap((m) => m.items);
    chips($('zmMeet'), data.meetings.map((m) => [m.n, `№ ${m.n} · ${fmtDate(m.date).slice(0, 5)}`, m.items.length]), 'meet', 'Зустрічі');
    chips($('zmStatus'), [
      ['ok', 'З відповіддю НСЗУ', cntBy(isOk)],
      ['draft', STATUS.draft.label, cntBy((i) => i.status === 'draft')],
      ['route', STATUS.route.label, cntBy((i) => i.status === 'route')],
    ], 'status', 'Стан');
    const topics = {};
    items.forEach((i) => { topics[i.topic] = (topics[i.topic] || 0) + 1; });
    chips($('zmTopics'), Object.entries(topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => [t, t, n]), 'topic', 'Тема');
    const pk = {};
    items.forEach((i) => pkgsOf(i).forEach((p) => { pk[p] = (pk[p] || 0) + 1; }));
    chips($('zmPkg'), Object.keys(pk).sort(cmpPkg).map((p) => [p, /^\d/.test(p) ? 'пакет ' + p : p, pk[p]]), 'pkg', 'Пакет');
    const where = st.meet.size ? (st.meet.size === 1 ? `зустрічі № ${[...st.meet][0]}` : `${st.meet.size} ${[2, 3, 4].includes(st.meet.size % 10) && ![12, 13, 14].includes(st.meet.size % 100) ? 'зустрічі' : 'зустрічей'}`) : `усіх ${data.meetings.length} зустрічей`;
    $('zmCount').textContent = `Показано ${shown.length} з ${items.length} (${where}; усього питань ${allItems.length})`;
    if (!shown.length) { $('zmList').innerHTML = '<div class="zm-empty">Нічого не знайдено</div>'; return; }
    $('zmList').innerHTML = shown.map((i, k) => {
      const s = STATUS[i.status];
      const upd = i.upd ? meetingOf(i.upd) : null;
      const note = upd
        ? `<p class="zm-upd">Не використовуйте цей текст: НСЗУ уточнила відповідь на зустрічі № ${upd.n} (${fmtDate(upd.date)}).
            <button type="button" class="action" data-go="${esc(i.upd)}">Перейти до чинної відповіді</button></p>`
        : (i.upd_of ? `<p class="zm-upd-of">Уточнює попередні відповіді: ${i.upd_of.map((key) => {
            const m = meetingOf(key);
            return `<button type="button" class="link" data-go="${esc(key)}">зустріч № ${m.n}, ${fmtDate(m.date).slice(0, 5)}</button>`;
          }).join(', ')}.</p>` : '');
      return `<article class="zm-item ${s.cls}${i.upd ? ' outdated' : ''}" id="zm-${i._m.n}-${i.id}">
        <div class="zm-meta">${upd ? '<span class="zm-badge archive">Архівна відповідь</span>' : ''}<span class="zm-badge ${s.cls}">${s.label}</span>
          <span>${st.meet.size === 1 ? '' : `№ ${i._m.n} · ${fmtDate(i._m.date).slice(0, 5)} · `}${esc(i.time)} · ${i.src === 'чат' ? 'чат' : 'голосом'}</span>
          <span>${hl(i.zoz, terms)}</span>
          <span>${esc(i.topic)}${i.pkg ? ' · пакет ' + esc(i.pkg) : ''}</span></div>
        <p class="zm-q">${hl(i.q, terms)}</p>
        ${i.a ? `<p class="zm-a">${hl(i.a, terms)}</p>` : '<p class="zm-a empty">Відповіді немає</p>'}
        ${note}
        ${i.a && !upd ? `<div class="zm-actions"><button type="button" class="action" data-k="${k}">Скопіювати відповідь</button></div>` : ''}
      </article>`;
    }).join('');
    $('zmList').querySelectorAll('button[data-go]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.go)));
    $('zmList').querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(shown[+b.dataset.k].a); b.textContent = 'Скопійовано'; } catch (e) { b.textContent = 'Не вдалося'; }
      setTimeout(() => { b.textContent = 'Скопіювати відповідь'; }, 1500);
    }));
  }

  // Ключ «зустріч-id питання» (той самий, що в superseded.json і на відкритому сайті зустрічей)
  function meetingOf(key) {
    return data.meetings.find((m) => String(m.n) === key.split('-')[0]) || { n: key.split('-')[0], date: '' };
  }

  function itemOf(key) {
    return (meetingOf(key).items || []).find((i) => String(i.id) === key.slice(key.indexOf('-') + 1));
  }

  function goTo(key) {
    const m = meetingOf(key);
    if (!m.items) return;
    cur = m;
    st.q = ''; clearFilters(); st.meet = new Set([m.n]);
    $('zmSearch').value = '';
    renderAll();
    const el = document.getElementById('zm-' + key);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 2000);
  }

  function renderAll() { renderMeetings(); renderInfo(); renderList(); }

  $('zmSearch').addEventListener('input', (e) => { st.q = e.target.value; renderList(); });
  $('zmReset').addEventListener('click', () => { st.q = ''; clearFilters(); st.meet = new Set([cur.n]); $('zmSearch').value = ''; renderAll(); });

  /* ---------- Звіт .docx за відібраним (../pmg-docx.js) ---------- */
  let reportList = [];
  const plural = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'питання' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'питання' : 'питань');

  function updateReport() {
    const n = reportList.length;
    $('zmReportGo').disabled = !n;
    $('zmReportGo').textContent = `⬇ Звіт .docx: ${n} ${plural(n)}`;
  }

  function filterSummary() {
    const parts = [];
    const meets = st.meet.size ? [...st.meet].sort((a, b) => a - b) : data.meetings.map((m) => m.n);
    parts.push('зустрічі: ' + (st.meet.size ? meets.map((n) => `№ ${n} (${fmtDate(meetingOf(n + '-0').date)})`).join(', ') : 'усі'));
    if (st.status.size) parts.push('стан: ' + [...st.status].map((v) => (v === 'ok' ? 'з відповіддю НСЗУ' : STATUS[v].label.toLowerCase())).join(', '));
    if (st.topic.size) parts.push('теми: ' + [...st.topic].join('; '));
    if (st.pkg.size) parts.push('пакети: ' + [...st.pkg].sort(cmpPkg).join(', '));
    if (st.q.trim()) parts.push(`пошук: «${st.q.trim()}»`);
    return `Відібрано - ${parts.join('; ')}.`;
  }

  function reportBlocks(list) {
    const byTopic = $('zmRepTopics').checked, withZoz = $('zmRepZoz').checked;
    const sorted = [...list].sort((a, b) => a._m.n - b._m.n || String(a.time).localeCompare(String(b.time)));
    const blocks = [
      { style: 'title', text: 'Питання закладів охорони здоров\'я на зустрічах щодо контрактування 2027' },
      { style: 'note', text: `${filterSummary()} Питань: ${list.length}. Сформовано ${fmtDate(new Date().toISOString().slice(0, 10))}. `
        + 'Відповіді зняті з автоматичного транскрипту й чату зустрічей; «Проєкт відповіді» - напрацювання відділу, а не позиція НСЗУ.'
        + (list.some((i) => i.upd) ? ` Згодом уточнено відповідей: ${list.filter((i) => i.upd).length}; у них спершу подано чинну відповідь, попередню позначено «Архівна відповідь».` : '') },
    ];
    const item = (i, num) => {
      const meta = [`Зустріч № ${i._m.n}, ${fmtDate(i._m.date)}${i.time ? `, ${i.time}` : ''}`, i.src === 'чат' ? 'чат' : 'голосом', STATUS[i.status].label];
      if (withZoz && i.zoz) meta.push(i.zoz);
      if (i.pkg) meta.push('пакет ' + i.pkg);
      blocks.push({ style: 'h2', text: `${num}. ${i.q}` });
      blocks.push({ style: 'note', text: meta.join(' · ') });
      if (!i.upd) {
        blocks.push({ style: 'p', indent: true, text: i.a || 'Відповіді немає.' });
        return;
      }
      // Уточнена відповідь: спершу чинна, стара - нижче з позначкою (історію не прибираємо)
      const m = meetingOf(i.upd), now = itemOf(i.upd);
      blocks.push({ style: 'p', indent: true, runs: [
        { text: `Чинна відповідь (зустріч № ${m.n}, ${fmtDate(m.date)}). `, bold: true },
        { text: now && now.a ? now.a : 'Дивіться реєстр цієї зустрічі.' }] });
      if (now) blocks.push({ style: 'note', text: `Відповідь дано на питання: «${now.q}»` });
      blocks.push({ style: 'note', runs: [
        { text: `Архівна відповідь (зустріч № ${i._m.n}, ${fmtDate(i._m.date)}), не використовувати. `, bold: true },
        { text: i.a || 'Відповіді немає.' }] });
    };
    const topics = [...new Set(sorted.map((i) => i.topic))];
    if (byTopic && topics.length > 1) {
      topics.sort((a, b) => a.localeCompare(b, 'uk')).forEach((t, ti) => {
        const inT = sorted.filter((i) => i.topic === t);
        blocks.push({ style: 'h1', text: `${ti + 1}. ${t} (${inT.length})` });
        inT.forEach((i, k) => item(i, `${ti + 1}.${k + 1}`));
      });
    } else sorted.forEach((i, k) => item(i, k + 1));
    return blocks;
  }

  $('zmReportGo').addEventListener('click', () => {
    if (!reportList.length || !window.PMG_DOCX) return;
    const tag = [...st.pkg].sort(cmpPkg).map((p) => 'p' + p).concat([...st.meet].sort((a, b) => a - b).map((n) => 'z' + n))
      .join('-').replace(/[^0-9A-Za-zА-Яа-яІіЇїЄєҐґ-]+/g, '');
    const name = window.PMG_DOCX.download({ filename: 'zustrichi_ZOZ_2027' + (tag ? '_' + tag.slice(0, 60) : ''), blocks: reportBlocks(reportList) });
    $('zmReportGo').textContent = `Збережено: ${name}`;
    setTimeout(updateReport, 3000);
  });

  fetch('data/meetings.json').then((r) => r.json()).then((d) => {
    data = d;
    cur = d.meetings[d.meetings.length - 1];
    st.meet = new Set([cur.n]);
    renderStats();
    renderAll();
    // Перехід зі зведених відповідей: index.html#zm-<зустріч>-<id>
    if (location.hash.startsWith('#zm-')) goTo(decodeURIComponent(location.hash.slice(4)));
  }).catch(() => { $('zmList').innerHTML = '<div class="zm-empty">Не вдалося завантажити дані</div>'; });
})();
