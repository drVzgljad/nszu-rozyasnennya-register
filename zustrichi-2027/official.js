/* Зведені відповіді зустрічей з ЗОЗ 2027. Дані — data/official.json (збирає build_official_data.py
   з 38_Сайт_зустрічей_ЗОЗ/official.json). Посилання на питання зустрічі — index.html#zm-<зустріч>-<id>. */
(function () {
  'use strict';
  const STATUS = {
    nszu: { label: 'Відповідь НСЗУ на зустрічах', cls: '' },
    proposed: { label: 'Відповідь за текстом норми', cls: 'draft' },
    open: { label: 'Відкрите: відповідь готується', cls: 'route' },
  };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().replace(/[’ʼ`']/g, "'").replace(/ё/g, 'е');
  const fmtDate = (iso) => String(iso || '').split('-').reverse().join('.');

  let data = null;
  let all = [];
  const st = { q: '', status: '', group: '' };

  function hl(text, terms) {
    let out = esc(text);
    terms.forEach((t) => {
      if (t.length < 2) return;
      const re = new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
      out = out.replace(re, '<mark>$1</mark>');
    });
    return out;
  }

  function chips(el, list, key) {
    el.innerHTML = list.map(([v, label, n]) =>
      `<button type="button" data-v="${esc(v)}" class="${st[key] === v ? 'active' : ''}">${esc(label)}<small>${n}</small></button>`).join('');
    el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      st[key] = st[key] === b.dataset.v ? '' : b.dataset.v;
      render();
    }));
  }

  function render() {
    const terms = norm(st.q).split(/\s+/).filter(Boolean);
    const match = (i) => (!st.status || i.status === st.status) && (!st.group || i.group === st.group) &&
      terms.every((t) => norm(i.q + ' ' + i.answer + ' ' + (i.basis || '') + ' ' + i.id).includes(t));
    const shown = all.filter(match);
    chips($('zoStatus'), Object.keys(STATUS).map((s) => [s, STATUS[s].label, all.filter((i) => i.status === s).length]), 'status');
    chips($('zoGroups'), data.groups.map((g) => [g.code, g.title, g.issues.length]), 'group');
    $('zoCount').textContent = `Показано ${shown.length} з ${all.length}`;
    if (!shown.length) { $('zoList').innerHTML = '<div class="zm-empty">Нічого не знайдено</div>'; return; }
    let html = '';
    let prev = null;
    shown.forEach((i, k) => {
      if (i.group !== prev) {
        const g = data.groups.find((x) => x.code === i.group);
        html += `<h3 class="zo-group">${esc(g.title)}</h3>${!terms.length && !st.status && g.summary ? `<p class="zo-summary">${esc(g.summary)}</p>` : ''}`;
        prev = i.group;
      }
      const s = STATUS[i.status] || STATUS.nszu;
      const keys = (i.keys || []).map((key) => `<a href="index.html#zm-${esc(key)}">${esc(key)}</a>`).join(', ');
      html += `<article class="zm-item ${s.cls}" id="o-${esc(i.id)}">
        <div class="zm-meta"><span class="zm-badge ${s.cls}">${s.label}</span>
          <span>${esc(i.id)}</span>
          ${i.approved ? '<span class="zo-pub">на відкритому сайті</span>' : ''}</div>
        <p class="zm-q">${hl(i.q, terms)}</p>
        <p class="zm-a">${hl(i.answer, terms)}</p>
        ${i.basis ? `<p class="zo-basis"><b>Підстава.</b> ${hl(i.basis, terms)}</p>` : ''}
        ${keys ? `<p class="zo-keys">На зустрічах: ${keys}</p>` : ''}
        <div class="zm-actions"><button type="button" class="action" data-k="${k}">Скопіювати відповідь</button></div>
      </article>`;
    });
    $('zoList').innerHTML = html;
    $('zoList').querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(shown[+b.dataset.k].answer); b.textContent = 'Скопійовано'; } catch (e) { b.textContent = 'Не вдалося'; }
      setTimeout(() => { b.textContent = 'Скопіювати відповідь'; }, 1500);
    }));
  }

  $('zoSearch').addEventListener('input', (e) => { st.q = e.target.value; render(); });
  $('zoReset').addEventListener('click', () => { st.q = ''; st.status = ''; st.group = ''; $('zoSearch').value = ''; render(); });

  fetch('data/official.json').then((r) => r.json()).then((d) => {
    data = d;
    all = d.groups.flatMap((g) => g.issues.map((i) => Object.assign({ group: g.code }, i)));
    const pub = all.filter((i) => i.approved).length;
    $('zoStats').innerHTML = [
      ['Типових питань', all.length],
      ['Тем', d.groups.length],
      ['На відкритому сайті', pub],
      ['Відкритих', all.filter((i) => i.status === 'open').length],
    ].map(([k, v]) => `<div class="stat"><strong>${v}</strong><span>${k}</span></div>`).join('');
    $('zoLead').textContent = `Стан на ${fmtDate(d.updated)}. Одна відповідь на типове питання замість різних усних; ` +
      'у кожної - підстава й посилання на питання зустрічей, з яких її зведено.';
    render();
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView({ block: 'center' });
  }).catch(() => { $('zoList').innerHTML = '<div class="zm-empty">Не вдалося завантажити дані</div>'; });
})();
