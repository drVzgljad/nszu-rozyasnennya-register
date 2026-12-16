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
  // open - розгорнуті теми змісту; folded - згорнуті картки (видно лише питання); foldedGroups - згорнуті теми списку
  const st = { q: '', status: '', open: new Set(), folded: new Set(), foldedGroups: new Set() };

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

  function shortTitle(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= 100) return clean;
    const cut = clean.slice(0, 100);
    return cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : 100).replace(/[,;:(\s]+$/, '') + '…';
  }

  /* Зміст: теми (згортаються) і короткі назви питань; лише те, що лишилось після фільтрів. */
  function renderToc(shown, terms) {
    const filtered = terms.length > 0 || !!st.status;
    const items = data.groups.map((g) => {
      const issues = shown.filter((i) => i.group === g.code);
      if (!issues.length) return '';
      const code = esc(g.code);
      const isOpen = filtered || st.open.has(g.code);
      return `<li class="zo-toc-group${isOpen ? ' is-open' : ''}" data-toc-group="${code}">
        <div class="zo-toc-head">
          <button type="button" class="zo-toc-toggle" data-toggle="${code}" aria-expanded="${isOpen}" aria-label="Згорнути або розгорнути тему"></button>
          <a href="#og-${code}" class="zo-toc-title" data-jump-group="${code}">${esc(g.title)}</a>
          <span class="zo-toc-count">${issues.length}</span>
        </div>
        <ol class="zo-toc-issues"${isOpen ? '' : ' hidden'}>${issues.map((i) =>
          `<li><a href="#o-${esc(i.id)}" data-jump="${esc(i.id)}" class="zo-st-${esc(i.status)}">${esc(shortTitle(i.q))}</a></li>`).join('')}</ol>
      </li>`;
    }).join('');
    $('zoToc').innerHTML = `
      <button type="button" class="zo-toc-mobile" data-toc-mobile aria-expanded="false">Зміст: ${shown.length} з ${all.length} питань за темами</button>
      <div class="zo-toc-body">
        <div class="zo-toc-tools">
          <button type="button" class="link" data-toc-all="open">Розгорнути все</button>
          <button type="button" class="link" data-toc-all="close">Згорнути все</button>
        </div>
        <ol class="zo-toc-groups">${items || '<li class="zm-empty">Нічого не знайдено</li>'}</ol>
      </div>`;
  }

  function render() {
    const terms = norm(st.q).split(/\s+/).filter(Boolean);
    const match = (i) => (!st.status || i.status === st.status) &&
      terms.every((t) => norm(i.q + ' ' + i.answer + ' ' + (i.basis || '') + ' ' + i.id).includes(t));
    const shown = all.filter(match);
    chips($('zoStatus'), Object.keys(STATUS).map((s) => [s, STATUS[s].label, all.filter((i) => i.status === s).length]), 'status');
    $('zoCount').textContent = `Показано ${shown.length} з ${all.length}`;
    renderToc(shown, terms);
    if (!shown.length) { $('zoList').innerHTML = '<div class="zm-empty">Нічого не знайдено</div>'; return; }
    $('zoList').innerHTML = data.groups.map((g) => {
      const issues = shown.filter((i) => i.group === g.code);
      if (!issues.length) return '';
      const gFolded = st.foldedGroups.has(g.code);
      return `<section class="zo-section" id="og-${esc(g.code)}" data-group-section="${esc(g.code)}">
        <h3 class="zo-group"><button type="button" class="zo-group-fold" data-fold-group="${esc(g.code)}"
              aria-expanded="${!gFolded}">${esc(g.title)}</button> <small>${issues.length}</small>
          <button type="button" class="link zo-dl" data-dl-group="${esc(g.code)}" title="Завантажити цю тему документом Word">⬇ .docx</button>
          <button type="button" class="link zo-to-toc" data-to-toc>↑ Зміст</button></h3>
        <div class="zo-group-body"${gFolded ? ' hidden' : ''}>
        ${!terms.length && !st.status && g.summary ? `<p class="zo-summary">${esc(g.summary)}</p>` : ''}
        ${issues.map((i) => {
          const s = STATUS[i.status] || STATUS.nszu;
          const keys = (i.keys || []).map((key) => `<a href="index.html#zm-${esc(key)}">${esc(key)}</a>`).join(', ');
          const folded = st.folded.has(i.id);
          return `<article class="zm-item ${s.cls}${folded ? ' is-folded' : ''}" id="o-${esc(i.id)}" data-official="${esc(i.id)}">
            <div class="zm-meta"><span class="zm-badge ${s.cls}">${s.label}</span>
              <span>${esc(i.id)}</span>
              ${i.approved ? '<span class="zo-pub">на відкритому сайті</span>' : ''}</div>
            <button type="button" class="zm-q zo-fold" data-fold="${esc(i.id)}" aria-expanded="${!folded}"
                    title="Згорнути або розгорнути відповідь">${hl(i.q, terms)}</button>
            <div class="zo-body"${folded ? ' hidden' : ''}>
            <p class="zm-a">${hl(i.answer, terms)}</p>
            ${i.basis ? `<p class="zo-basis"><b>Підстава.</b> ${hl(i.basis, terms)}</p>` : ''}
            ${keys ? `<p class="zo-keys">На зустрічах: ${keys}</p>` : ''}
            <div class="zm-actions"><button type="button" class="action" data-copy="${esc(i.id)}">Скопіювати відповідь</button></div>
            </div>
          </article>`;
        }).join('')}
        </div>
      </section>`;
    }).join('');
    observeCurrent();
  }

  /* ---------- Навігація: перехід, поточне місце, мобільний зміст ---------- */
  let observer = null;

  function markCurrent(id) {
    const toc = $('zoToc');
    toc.querySelectorAll('.is-current').forEach((n) => n.classList.remove('is-current'));
    const card = document.getElementById('o-' + id);
    if (!card) return;
    const group = toc.querySelector(`[data-toc-group="${CSS.escape(card.closest('[data-group-section]').dataset.groupSection)}"]`);
    if (group) group.classList.add('is-current');
    const link = toc.querySelector(`[data-jump="${CSS.escape(id)}"]`);
    if (link && !link.closest('[hidden]')) {
      link.classList.add('is-current');
      const body = toc.querySelector('.zo-toc-body');
      const top = link.offsetTop - body.offsetTop;
      if (top < body.scrollTop || top > body.scrollTop + body.clientHeight - 40) body.scrollTop = top - body.clientHeight / 3;
    }
  }

  function observeCurrent() {
    if (observer) observer.disconnect();
    if (!('IntersectionObserver' in window)) return;
    const visible = new Map();
    observer = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) visible.set(e.target.dataset.official, e.boundingClientRect.top); else visible.delete(e.target.dataset.official); });
      const first = [...visible.entries()].sort((a, b) => a[1] - b[1])[0];
      if (first) markCurrent(first[0]);
    }, { rootMargin: '-20% 0px -60% 0px' });
    $('zoList').querySelectorAll('[data-official]').forEach((c) => observer.observe(c));
  }

  function setMobileToc(open) {
    $('zoToc').classList.toggle('is-mobile-open', open);
    const t = $('zoToc').querySelector('[data-toc-mobile]');
    if (t) t.setAttribute('aria-expanded', String(open));
  }

  function setTocGroup(group, open) {
    const code = group.dataset.tocGroup;
    if (open) st.open.add(code); else st.open.delete(code);
    group.classList.toggle('is-open', open);
    group.querySelector('.zo-toc-issues').hidden = !open;
    group.querySelector('[data-toggle]').setAttribute('aria-expanded', String(open));
  }

  function jumpTo(target, flash) {
    if (!target) return;
    setMobileToc(false);
    target.scrollIntoView({ block: 'start' });   // без анімації: стрибок через десятки тисяч пікселів
    if (flash) { target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 2000); }
  }

  /* ---------- Згортання: картка, тема, усе ---------- */
  function setCardFolded(id, folded) {
    if (folded) st.folded.add(id); else st.folded.delete(id);
    const card = document.getElementById('o-' + id);
    if (!card) return;
    card.classList.toggle('is-folded', folded);
    card.querySelector('.zo-body').hidden = folded;
    card.querySelector('[data-fold]').setAttribute('aria-expanded', String(!folded));
  }

  function setGroupFolded(code, folded) {
    if (folded) st.foldedGroups.add(code); else st.foldedGroups.delete(code);
    const section = document.getElementById('og-' + code);
    if (!section) return;
    section.querySelector('.zo-group-body').hidden = folded;
    section.querySelector('[data-fold-group]').setAttribute('aria-expanded', String(!folded));
  }

  /* mode: answers - усе розгорнуто; questions - лише питання; all - лише назви тем (і зміст згорнуто). */
  function foldAll(mode) {
    st.folded = new Set(mode === 'answers' ? [] : all.map((i) => i.id));
    st.foldedGroups = new Set(mode === 'all' ? data.groups.map((g) => g.code) : []);
    if (mode === 'all') st.open = new Set();
    $('zoFoldAll').querySelectorAll('[data-fold-all]').forEach((b) =>
      b.setAttribute('aria-pressed', String(b.dataset.foldAll === mode)));
    render();
    if (mode === 'all') $('zoTitle').scrollIntoView({ block: 'start' });
  }

  /* Перед переходом зі змісту: тема й картка мають бути розгорнуті. */
  function unfoldFor(id) {
    const card = document.getElementById('o-' + id);
    if (!card) return;
    setGroupFolded(card.closest('[data-group-section]').dataset.groupSection, false);
    setCardFolded(id, false);
  }

  $('zoFoldAll').addEventListener('click', (e) => {
    const b = e.target.closest('[data-fold-all]');
    if (b) foldAll(b.dataset.foldAll);
  });

  $('zoToc').addEventListener('click', (e) => {
    const t = (sel) => e.target.closest(sel);
    if (t('[data-toc-mobile]')) setMobileToc(!$('zoToc').classList.contains('is-mobile-open'));
    else if (t('[data-toggle]')) { const g = t('[data-toc-group]'); setTocGroup(g, !g.classList.contains('is-open')); }
    else if (t('[data-toc-all]')) $('zoToc').querySelectorAll('[data-toc-group]').forEach((g) => setTocGroup(g, t('[data-toc-all]').dataset.tocAll === 'open'));
    else if (t('[data-jump]')) {
      e.preventDefault();
      const id = t('[data-jump]').dataset.jump;
      history.replaceState(null, '', '#o-' + id);
      unfoldFor(id);
      jumpTo(document.getElementById('o-' + id), true);
    } else if (t('[data-jump-group]')) {
      e.preventDefault();
      setTocGroup(t('[data-toc-group]'), true);
      setGroupFolded(t('[data-jump-group]').dataset.jumpGroup, false);
      jumpTo(document.getElementById('og-' + t('[data-jump-group]').dataset.jumpGroup), false);
    }
  });

  $('zoList').addEventListener('click', async (e) => {
    const fold = e.target.closest('[data-fold]');
    if (fold) setCardFolded(fold.dataset.fold, !st.folded.has(fold.dataset.fold));
    const foldGroup = e.target.closest('[data-fold-group]');
    if (foldGroup) {
      setGroupFolded(foldGroup.dataset.foldGroup, !st.foldedGroups.has(foldGroup.dataset.foldGroup));
      $('zoFoldAll').querySelector('[data-fold-all="all"]').setAttribute('aria-pressed', 'false');
    }
    const copy = e.target.closest('[data-copy]');
    if (copy) {
      const issue = all.find((i) => i.id === copy.dataset.copy);
      try { await navigator.clipboard.writeText(issue.answer); copy.textContent = 'Скопійовано'; } catch (err) { copy.textContent = 'Не вдалося'; }
      setTimeout(() => { copy.textContent = 'Скопіювати відповідь'; }, 1500);
    }
    if (e.target.closest('[data-to-toc]')) { setMobileToc(true); $('zoToc').scrollIntoView({ block: 'start' }); }
  });

  /* ---------- Документ за вибраними напрямами (.docx через pmg-docx.js) ---------- */
  const exp = { groups: new Set() };
  const terms = () => norm(st.q).split(/\s+/).filter(Boolean);
  const matchNow = (i, t) => (!st.status || i.status === st.status) &&
    t.every((w) => norm(i.q + ' ' + i.answer + ' ' + (i.basis || '') + ' ' + i.id).includes(w));

  function exportIssues() {
    const t = terms();
    const onlyPub = $('zoExpPub').checked, onlyNow = $('zoExpFilter').checked;
    return all.filter((i) => exp.groups.has(i.group) && (!onlyPub || i.approved) && (!onlyNow || matchNow(i, t)));
  }

  function renderExport() {
    $('zoExportGroups').innerHTML = data.groups.map((g) =>
      `<label><input type="checkbox" data-exp-group="${esc(g.code)}"${exp.groups.has(g.code) ? ' checked' : ''}>
        <span>${esc(g.title)}<small>${g.issues.length}</small></span></label>`).join('');
    updateExportInfo();
  }

  function updateExportInfo() {
    const n = exportIssues().length;
    $('zoExpInfo').textContent = exp.groups.size
      ? `Напрямів: ${exp.groups.size}, питань у документі: ${n}`
      : 'Позначте хоча б один напрям';
    $('zoExpGo').disabled = !n;
    $('zoExpBasis').disabled = !$('zoExpAnswers').checked;
  }

  function buildBlocks(list) {
    const withA = $('zoExpAnswers').checked, withB = withA && $('zoExpBasis').checked, withK = $('zoExpKeys').checked;
    const groups = data.groups.filter((g) => list.some((i) => i.group === g.code));
    const blocks = [
      { style: 'title', text: withA ? 'Зведені відповіді на питання закладів охорони здоров\'я' : 'Питання закладів охорони здоров\'я' },
      { style: 'note', text: `Зустрічі з закладами щодо контрактування на 2027 рік. Стан на ${fmtDate(data.updated)}. ` +
        `Напрямів: ${groups.length}, питань: ${list.length}.` },
    ];
    if (groups.length > 1) {
      blocks.push({ style: 'h2', text: 'Напрями' });
      groups.forEach((g, gi) => blocks.push({ style: 'p', text: `${gi + 1}. ${g.title} - ${list.filter((i) => i.group === g.code).length}` }));
    }
    groups.forEach((g, gi) => {
      blocks.push({ style: 'h1', text: `${gi + 1}. ${g.title}` });
      list.filter((i) => i.group === g.code).forEach((i, qi) => {
        const s = STATUS[i.status] || STATUS.nszu;
        blocks.push({ style: 'h2', text: `${gi + 1}.${qi + 1}. ${i.q}` });
        if (withA) {
          blocks.push({ style: 'p', indent: true, text: i.answer });
          if (withB && i.basis) blocks.push({ style: 'p', indent: true, runs: [{ text: 'Підстава. ', bold: true }, { text: i.basis }] });
        }
        const meta = [`${i.id}`, s.label, i.approved ? 'на відкритому сайті' : ''].concat(withK && (i.keys || []).length ? ['на зустрічах: ' + i.keys.join(', ')] : []);
        blocks.push({ style: 'note', text: meta.filter(Boolean).join(' · ') });
      });
    });
    return blocks;
  }

  $('zoExport').addEventListener('change', (e) => {
    const box = e.target.closest('[data-exp-group]');
    if (box) { if (box.checked) exp.groups.add(box.dataset.expGroup); else exp.groups.delete(box.dataset.expGroup); }
    updateExportInfo();
  });
  $('zoExport').addEventListener('click', (e) => {
    const b = e.target.closest('[data-exp-all]');
    if (!b) return;
    exp.groups = new Set(b.dataset.expAll === '1' ? data.groups.map((g) => g.code) : []);
    renderExport();
  });
  function downloadDocx(list, codes) {
    if (!list.length || !window.PMG_DOCX) return '';
    return window.PMG_DOCX.download({
      filename: 'zvedeni_vidpovidi_ZOZ_2027_' + (codes.length === data.groups.length ? 'usi' : codes.join('-')),
      blocks: buildBlocks(list),
    });
  }
  $('zoExpGo').addEventListener('click', () => {
    const codes = data.groups.filter((g) => exp.groups.has(g.code)).map((g) => g.code);
    const name = downloadDocx(exportIssues(), codes);
    if (!name) return;
    $('zoExpInfo').textContent = `Збережено: ${name}`;
    setTimeout(updateExportInfo, 4000);
  });
  /* Кнопка «⬇ .docx» у темі: одна тема, параметри панелі (відповіді, підстави…) */
  $('zoList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dl-group]');
    if (!b) return;
    const keep = exp.groups;
    exp.groups = new Set([b.dataset.dlGroup]);
    const name = downloadDocx(exportIssues(), [b.dataset.dlGroup]);
    exp.groups = keep;
    if (name) { b.textContent = '✓ Збережено'; setTimeout(() => { b.textContent = '⬇ .docx'; }, 2500); }
  });

  $('zoSearch').addEventListener('input', (e) => { st.q = e.target.value; render(); updateExportInfo(); });
  $('zoReset').addEventListener('click', () => { st.q = ''; st.status = ''; $('zoSearch').value = ''; render(); updateExportInfo(); });
  $('zoStatus').addEventListener('click', () => setTimeout(updateExportInfo));

  fetch('data/official.json').then((r) => r.json()).then((d) => {
    data = d;
    all = d.groups.flatMap((g) => g.issues.map((i) => Object.assign({ group: g.code }, i)));
    st.folded = new Set(all.map((i) => i.id));   // за замовчуванням видно лише питання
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
    renderExport();
    // Посилання …/official.html#o-P9-3: розгорнути тему в змісті й перейти до питання
    const id = location.hash.startsWith('#o-') ? decodeURIComponent(location.hash.slice(3)) : '';
    const issue = id && all.find((i) => i.id === id);
    if (issue) { st.open.add(issue.group); render(); unfoldFor(id); jumpTo(document.getElementById('o-' + id), true); }
  }).catch(() => { $('zoList').innerHTML = '<div class="zm-empty">Не вдалося завантажити дані</div>'; });
})();
