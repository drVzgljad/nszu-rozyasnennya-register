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
      const upd = i.upd ? meetingOf(i.upd) : null;
      const note = upd
        ? `<p class="zm-upd">Цю відповідь НСЗУ згодом уточнила на зустрічі № ${upd.n} (${fmtDate(upd.date)}).
            <button type="button" class="action" data-go="${esc(i.upd)}">Чинна відповідь</button></p>`
        : (i.upd_of ? `<p class="zm-upd-of">Уточнює попередні відповіді: ${i.upd_of.map((key) => {
            const m = meetingOf(key);
            return `<button type="button" class="link" data-go="${esc(key)}">зустріч № ${m.n}, ${fmtDate(m.date).slice(0, 5)}</button>`;
          }).join(', ')}.</p>` : '');
      return `<article class="zm-item ${s.cls}${i.upd ? ' outdated' : ''}" id="zm-${cur.n}-${i.id}">
        <div class="zm-meta"><span class="zm-badge ${s.cls}">${s.label}</span>
          <span>${esc(i.time)} · ${i.src === 'чат' ? 'чат' : 'голосом'}</span>
          <span>${hl(i.zoz, terms)}</span>
          <span>${esc(i.topic)}${i.pkg ? ' · пакет ' + esc(i.pkg) : ''}</span></div>
        <p class="zm-q">${hl(i.q, terms)}</p>
        ${i.a ? `<p class="zm-a">${hl(i.a, terms)}</p>` : '<p class="zm-a empty">Відповіді немає</p>'}
        ${note}
        ${i.a ? `<div class="zm-actions"><button type="button" class="action" data-k="${k}">Скопіювати відповідь</button></div>` : ''}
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

  function goTo(key) {
    const m = meetingOf(key);
    if (!m.items) return;
    cur = m;
    st.q = ''; st.status = ''; st.topic = '';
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
  $('zmReset').addEventListener('click', () => { st.q = ''; st.status = ''; st.topic = ''; $('zmSearch').value = ''; renderList(); });

  fetch('data/meetings.json').then((r) => r.json()).then((d) => {
    data = d;
    cur = d.meetings[d.meetings.length - 1];
    renderStats();
    renderAll();
    // Перехід зі зведених відповідей: index.html#zm-<зустріч>-<id>
    if (location.hash.startsWith('#zm-')) goTo(decodeURIComponent(location.hash.slice(4)));
  }).catch(() => { $('zmList').innerHTML = '<div class="zm-empty">Не вдалося завантажити дані</div>'; });
})();
