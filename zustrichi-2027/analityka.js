/* Аналітика питань зустрічей із ЗОЗ (контрактування 2027). Дані - data/meetings.json (той самий файл, що й
   сторінка зустрічей). Усі блоки рахуються з одного зрізу scope(): фільтри ліворуч міняють плитки, графіки,
   таблиці й підпис зрізу разом. Нова зустріч з'являється тут сама після build_meetings_data.py. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const NB = ' ';
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, NB);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const PR = new Intl.PluralRules('uk-UA');
  const plural = (n, f) => f[{ one: 0, few: 1, many: 2, other: 2 }[PR.select(n)]];

  // Назви тем у реєстрах різних днів трохи різняться - зводимо до однієї.
  const THEME = {
    'Ліцензії й підписи': 'Ліцензії, документи, підписи', 'Ліцензії': 'Ліцензії, документи, підписи',
    'Документи й реквізити': 'Ліцензії, документи, підписи', 'Кодування': 'Кодування й облік',
    'Тарифи': 'Тарифи й Порядок 2027',
  };
  const ANON = new Set(['Медичний заклад', 'Заклад ПМД', 'Кілька закладів']);
  const ST = {
    voice: 'відповідь голосом', chat: 'відповідь у чаті', draft: 'проєкт відповіді відділу', route: 'передати іншим підрозділам',
  };
  const ORDER = ['voice', 'chat', 'draft', 'route'];
  const SHORT = { voice: 'голосом', chat: 'у чаті', draft: 'проєкт відділу', route: 'передати' };
  const COLOR = { voice: 'var(--za-voice)', chat: 'var(--za-chat)', draft: 'var(--za-draft)', route: 'var(--za-route)' };
  const START = 9 * 60 + 30; // зустрічі починаються о 9:30

  let ALL = [], MEET = [];
  const F = { n: '', ch: '', st: '', th: '', pkg: '', q: '' };

  function pkgs(s) { return String(s || '').split(/[,;]\s*/).map((x) => x.trim()).filter(Boolean); }

  function prep(d) {
    MEET = d.meetings.map((m) => ({ n: m.n, date: m.date }));
    ALL = [];
    d.meetings.forEach((m) => m.items.forEach((it) => {
      const [h, mi] = it.time.split(':').map(Number);
      ALL.push({
        n: m.n, date: m.date, time: it.time, zoz: it.zoz, q: it.q, a: it.a, status: it.status,
        th: THEME[it.topic] || it.topic, pk: pkgs(it.pkg),
        ch: it.src === 'голос' ? 'voice' : 'chat',
        ok: it.status === 'voice' || it.status === 'chat',
        min: h * 60 + mi - START,
      });
    }));
  }

  function scope(skip) {
    const q = F.q.trim().toLowerCase();
    return ALL.filter((i) => (skip === 'n' || !F.n || String(i.n) === F.n)
      && (skip === 'ch' || !F.ch || i.ch === F.ch)
      && (skip === 'st' || !F.st || (F.st === 'ok' ? i.ok : i.status === F.st))
      && (skip === 'th' || !F.th || i.th === F.th)
      && (skip === 'pkg' || !F.pkg || (F.pkg === '-' ? !i.pk.length : i.pk.includes(F.pkg)))
      && (!q || (i.q + ' ' + i.zoz + ' ' + i.a).toLowerCase().includes(q)));
  }

  function count(arr, key) {
    const m = new Map();
    arr.forEach((i) => { const ks = Array.isArray(key(i)) ? key(i) : [key(i)]; ks.forEach((k) => m.set(k, (m.get(k) || 0) + 1)); });
    return m;
  }
  function byStatus(arr) { const o = { voice: 0, chat: 0, draft: 0, route: 0 }; arr.forEach((i) => { o[i.status]++; }); return o; }

  function scopeLabel(s) {
    const parts = [];
    if (F.n) { const m = MEET.find((x) => String(x.n) === F.n); parts.push('зустріч № ' + F.n + (m ? ' (' + m.date.split('-').reverse().join('.') + ')' : '')); }
    else parts.push(MEET.length + ' ' + plural(MEET.length, ['зустріч', 'зустрічі', 'зустрічей']));
    if (F.ch) parts.push(F.ch === 'voice' ? 'голосом' : 'у чаті');
    if (F.st) parts.push(F.st === 'ok' ? 'з відповіддю на зустрічі' : ST[F.st]);
    if (F.th) parts.push('тема «' + F.th + '»');
    if (F.pkg) parts.push(F.pkg === '-' ? 'без пакета' : 'пакет ' + F.pkg);
    if (F.q) parts.push('пошук «' + F.q + '»');
    return 'Зріз: <b>' + esc(parts.join(' · ')) + '</b> - ' + fmt(s.length) + ' ' + plural(s.length, ['питання', 'питання', 'питань']);
  }

  // ---------- блоки ----------
  function kpis(s) {
    const ok = s.filter((i) => i.ok).length;
    const v = s.filter((i) => i.ch === 'voice'), c = s.filter((i) => i.ch === 'chat');
    const vOk = v.filter((i) => i.ok).length, cOk = c.filter((i) => i.ok).length;
    const named = new Set(s.filter((i) => !ANON.has(i.zoz)).map((i) => i.zoz));
    const anon = s.filter((i) => ANON.has(i.zoz)).length;
    const nm = new Set(s.map((i) => i.n)).size || 1;
    const st = byStatus(s);
    return `
      <div class="za-kpi"><div class="t">Питань від закладів</div><div class="v">${fmt(s.length)}</div>
        <div class="d">у середньому ${fmt(Math.round(s.length / nm))} на зустріч · голосом ${fmt(v.length)}, у чаті ${fmt(c.length)}</div></div>
      <div class="za-kpi"><div class="t">Відповіли на зустрічі</div><div class="v">${fmt(ok)}<small>${pct(ok, s.length)}${NB}%</small></div>
        <div class="d">без відповіді ${fmt(s.length - ok)}: проєкт відділу ${fmt(st.draft)}, передати ${fmt(st.route)}</div></div>
      <div class="za-kpi"><div class="t">Голос проти чату: частка відповідей</div><div class="v">${pct(vOk, v.length)}<small>проти ${pct(cOk, c.length)}${NB}%</small></div>
        <div class="d">різниця ${pct(vOk, v.length) - pct(cOk, c.length)} в.${NB}п. · ${fmt(s.filter((i) => i.ch === 'chat' && i.status === 'voice').length)} питань із чату НСЗУ зачитала й відповіла вголос</div></div>
      <div class="za-kpi"><div class="t">Закладів, що питали</div><div class="v">${fmt(named.size)}</div>
        <div class="d">ще ${fmt(anon)} ${plural(anon, ['питання', 'питання', 'питань'])} без назви закладу · ${fmt(repeaters(s))} питали на кількох зустрічах</div></div>`;
  }
  function repeaters(s) {
    const m = new Map();
    s.forEach((i) => { if (!ANON.has(i.zoz)) { if (!m.has(i.zoz)) m.set(i.zoz, new Set()); m.get(i.zoz).add(i.n); } });
    return [...m.values()].filter((v) => v.size > 1).length;
  }

  function legend() {
    return '<div class="za-legend">' + ORDER.map((k) => `<span><i style="background:${COLOR[k]}"></i>${ST[k]}</span>`).join('') + '</div>';
  }

  function stackRow(label, arr, max, onclick) {
    const st = byStatus(arr), ok = st.voice + st.chat;
    const bar = ORDER.map((k) => st[k] ? `<span style="width:${(st[k] / max) * 100}%;background:${COLOR[k]}" title="${esc(ST[k])}: ${st[k]}"></span>` : '').join('');
    const l = onclick ? `<button type="button" data-f="${onclick[0]}" data-v="${esc(onclick[1])}" title="${esc(label)}">${esc(label)}</button>` : esc(label);
    return `<div class="l">${l}</div><div class="za-stack">${bar}</div><div class="r">${fmt(arr.length)} · ${pct(ok, arr.length)}${NB}%</div>`;
  }

  function byMeeting() {
    const s = scope('n');
    const rows = MEET.map((m) => ({ m, a: s.filter((i) => i.n === m.n) }));
    const max = Math.max(1, ...rows.map((r) => r.a.length));
    const best = rows.slice().sort((a, b) => b.a.length - a.a.length)[0];
    const head = best && best.a.length ? `Найбільше питань - на зустрічі № ${best.m.n}: ${fmt(best.a.length)}` : 'Питання по зустрічах';
    return `<h3>${head}</h3><div class="src">Число праворуч - усього питань і частка тих, на які НСЗУ відповіла на зустрічі. Фільтр «Зустріч» на цей блок не діє.</div>${legend()}
      <div class="za-hb">${rows.map((r) => stackRow('№ ' + r.m.n + ' · ' + r.m.date.split('-').reverse().slice(0, 2).join('.'), r.a, max, ['n', String(r.m.n)])).join('')}</div>`;
  }

  function byTheme(s, limit) {
    const g = new Map();
    s.forEach((i) => { if (!g.has(i.th)) g.set(i.th, []); g.get(i.th).push(i); });
    let rows = [...g.entries()].sort((a, b) => b[1].length - a[1].length);
    const total = rows.length;
    if (limit) rows = rows.slice(0, limit);
    if (!rows.length) return '<h3>Теми</h3><div class="za-empty">У зрізі немає питань.</div>';
    const max = rows[0][1].length;
    const gap = [...g.entries()].filter((e) => e[1].length >= 5).map((e) => [e[0], e[1].length - e[1].filter((i) => i.ok).length, e[1].length])
      .sort((a, b) => b[1] - a[1])[0];
    const head = `Найчастіше питали про «${rows[0][0]}» - ${fmt(rows[0][1].length)}` + (gap && gap[1] ? `; найбільше без відповіді - «${gap[0]}» (${gap[1]} з ${gap[2]})` : '');
    return `<h3>${esc(head)}</h3><div class="src">Теми зведено з реєстрів зустрічей (назви, що різнились між днями, об'єднано). Клік по темі - фільтр.${limit && total > limit ? ' Показано ' + limit + ' з ' + total + ' тем, усі - на вкладці «Теми й пакети».' : ''}</div>${legend()}
      <div class="za-hb">${rows.map((r) => stackRow(r[0], r[1], max, ['th', r[0]])).join('')}</div>`;
  }

  function byTime(s) {
    const bins = [];
    for (let b = 0; b < 70; b += 10) bins.push({ b, a: s.filter((i) => i.min >= b && i.min < b + 10) });
    const early = s.filter((i) => i.min < 0).length;
    const max = Math.max(1, ...bins.map((x) => x.a.length));
    const worst = bins.filter((x) => x.a.length >= 8).map((x) => ({ ...x, p: pct(x.a.filter((i) => i.ok).length, x.a.length) })).sort((a, b) => a.p - b.p)[0];
    const head = worst ? `Найменше відповідей - на ${worst.b}-${worst.b + 10} хвилині: ${worst.p}${NB}%` : 'Коли надходять питання';
    return `<h3>${esc(head)}</h3><div class="src">Хвилини від 9:30; стовпець - усі питання за 10 хвилин, темна частина - з відповіддю на зустрічі.${early ? ' До початку зустрічі - ' + early + '.' : ''}</div>
      <div class="za-cols">${bins.map((x) => {
        const ok = x.a.filter((i) => i.ok).length, h = (x.a.length / max) * 100;
        return `<div class="za-col" title="${x.b}-${x.b + 10} хв: ${x.a.length} питань, з відповіддю ${ok}"><div class="cap" style="bottom:calc(${h}% + 2px)">${x.a.length}</div>
          <span style="height:${((x.a.length - ok) / max) * 100}%;background:var(--za-route)"></span><span style="height:${(ok / max) * 100}%;background:var(--za-bar)"></span></div>`;
      }).join('')}</div>
      <div class="za-cols-x">${bins.map((x) => `<div>${x.b}-${x.b + 10}</div>`).join('')}</div>`;
  }

  function channelMatrix(s) {
    const rows = [['voice', 'Голосом'], ['chat', 'У чаті']].map(([k, t]) => { const a = s.filter((i) => i.ch === k); return [t, a.length, byStatus(a)]; });
    const c = rows[1];
    const head = c[1] ? `З чату без відповіді лишилось ${fmt(c[2].draft + c[2].route)} з ${fmt(c[1])} питань (${pct(c[2].draft + c[2].route, c[1])}${NB}%)` : 'Канал і результат';
    return `<h3>${esc(head)}</h3><div class="src">Як питали (рядки) і що з питанням сталось (стовпці). «Голосом» серед питань із чату - їх НСЗУ зачитала й відповіла вголос.</div>
      <table class="za-tbl"><thead><tr><th>Питали</th><th class="n za-th">усього</th>${ORDER.map((k) => `<th class="n za-th"><i style="background:${COLOR[k]}"></i>${SHORT[k]}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([t, n, st]) => `<tr><td>${t}</td><td class="n">${fmt(n)}</td>${ORDER.map((k) => `<td class="n">${fmt(st[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function heat(s) {
    const g = new Map();
    s.forEach((i) => { if (!g.has(i.th)) g.set(i.th, MEET.map(() => [])); g.get(i.th)[MEET.findIndex((m) => m.n === i.n)].push(i); });
    const rows = [...g.entries()].sort((a, b) => b[1].flat().length - a[1].flat().length);
    if (!rows.length) return '<h3>Теми по зустрічах</h3><div class="za-empty">У зрізі немає питань.</div>';
    const max = Math.max(1, ...rows.flatMap((r) => r[1].map((c) => c.length)));
    const last = MEET.length - 1;
    const rising = rows.filter((r) => last > 0 && r[1][last].length + r[1][last - 1].length > r[1][0].length + (r[1][1] ? r[1][1].length : 0) + 2).map((r) => r[0]);
    const head = rising.length ? `Наростають від зустрічі до зустрічі: ${rising.slice(0, 3).map((x) => '«' + x + '»').join(', ')}` : 'Теми по зустрічах';
    return `<h3>${esc(head)}</h3><div class="src">Кількість питань теми на кожній зустрічі; насиченість клітинки - відносно найбільшої. Останній стовпець - частка відповідей на зустрічі. «Наростають» - друга половина циклу більша за першу понад 2 питання.</div>
      <table class="za-tbl wrap"><thead><tr><th>Тема</th>${MEET.map((m) => `<th class="n za-heat">№${NB}${m.n}</th>`).join('')}<th class="n">усього</th><th class="n">з відповіддю</th></tr></thead>
      <tbody>${rows.map(([t, cells]) => {
        const all = cells.flat(), ok = all.filter((i) => i.ok).length;
        return `<tr><td><button type="button" class="za-link" data-f="th" data-v="${esc(t)}" style="all:unset;cursor:pointer">${esc(t)}</button></td>${cells.map((c) => {
          const a = c.length / max;
          return `<td class="n za-heat" style="background:color-mix(in srgb, var(--za-bar) ${Math.round(a * 85)}%, transparent);color:${a > 0.5 ? '#fff' : 'inherit'}">${c.length || ''}</td>`;
        }).join('')}<td class="n">${all.length}</td><td class="n">${pct(ok, all.length)}${NB}%</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  function byPkg(s) {
    const m = count(s, (i) => (i.pk.length ? i.pk : ['-']));
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1]);
    const noPkg = m.get('-') || 0;
    const top = rows.filter((r) => r[0] !== '-');
    if (!top.length) return '<h3>Пакети</h3><div class="za-empty">У зрізі немає питань про конкретний пакет.</div>';
    const max = top[0][1];
    const head = `Найбільше питань про пакет ${top[0][0]} - ${fmt(top[0][1])}; без пакета (загальні питання) - ${fmt(noPkg)}`;
    return `<h3>${esc(head)}</h3><div class="src">Питання про кілька пакетів враховано в кожному з них. Клік - фільтр.</div>
      <div class="za-hb">${top.map(([k, n]) => {
        const a = s.filter((i) => i.pk.includes(k)), ok = a.filter((i) => i.ok).length;
        return `<div class="l"><button type="button" data-f="pkg" data-v="${esc(k)}">${/^\d/.test(k) ? 'Пакет ' + esc(k) : esc(k)}</button></div>
          <div class="za-stack"><span style="width:${(ok / max) * 100}%;background:var(--za-bar)"></span><span style="width:${((n - ok) / max) * 100}%;background:var(--za-route)"></span></div>
          <div class="r">${n} · ${pct(ok, n)}${NB}%</div>`;
      }).join('')}</div>`;
  }

  function openList(s) {
    const a = s.filter((i) => !i.ok).sort((x, y) => x.n - y.n || x.min - y.min);
    const st = byStatus(a);
    const head = a.length ? `Без відповіді на зустрічі - ${fmt(a.length)}: проєкт відділу ${fmt(st.draft)}, передати ${fmt(st.route)}` : 'Усі питання зрізу отримали відповідь на зустрічі';
    return `<h3>${esc(head)}</h3><div class="src">Переказ питання з реєстру відділу. «Передати» - питання не нашого департаменту (контрактування, ІТ, фінанси). Проєкти відповідей відділу - на сторінці зустрічей.</div>
      ${a.length ? `<table class="za-tbl wrap"><thead><tr><th>№</th><th>Час</th><th>Заклад</th><th>Тема</th><th>Пакет</th><th>Питання</th><th>Стан</th></tr></thead><tbody>${a.map((i) => `<tr>
        <td class="n">${i.n}</td><td class="n">${esc(i.time)}</td><td>${esc(i.zoz)}</td><td>${esc(i.th)}</td><td>${esc(i.pk.join(', '))}</td><td>${esc(i.q)}</td>
        <td><span class="za-tag ${i.status}">${i.status === 'route' ? 'передати' : 'проєкт відділу'}</span></td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  // ---------- фільтри ----------
  function opts(sel, list, cur, first) {
    sel.innerHTML = `<option value="">${first}</option>` + list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
  }
  function fillFilters() {
    opts($('#zaN'), MEET.map((m) => [String(m.n), '№ ' + m.n + ' · ' + m.date.split('-').reverse().join('.')]), F.n, 'Усі');
    opts($('#zaCh'), [['voice', 'Голосом'], ['chat', 'У чаті']], F.ch, 'Усі');
    opts($('#zaSt'), [['ok', 'Відповіли на зустрічі'], ['voice', ST.voice], ['chat', ST.chat], ['draft', ST.draft], ['route', ST.route]], F.st, 'Усі');
    const th = [...count(scope('th'), (i) => i.th).entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, k + ' (' + n + ')']);
    if (F.th && !th.some((x) => x[0] === F.th)) th.unshift([F.th, F.th + ' (0)']);
    opts($('#zaTh'), th, F.th, 'Усі');
    const pk = [...count(scope('pkg'), (i) => (i.pk.length ? i.pk : ['-'])).entries()]
      .sort((a, b) => (a[0] === '-' ? 1 : b[0] === '-' ? -1 : (parseInt(a[0], 10) || 999) - (parseInt(b[0], 10) || 999)))
      .map(([k, n]) => [k, (k === '-' ? 'Без пакета' : /^\d/.test(k) ? 'Пакет ' + k : k) + ' (' + n + ')']);
    if (F.pkg && !pk.some((x) => x[0] === F.pkg)) pk.unshift([F.pkg, F.pkg + ' (0)']);
    opts($('#zaPkg'), pk, F.pkg, 'Усі');
    $('#zaQ').value = F.q;
  }

  function render() {
    const s = scope();
    fillFilters();
    document.querySelectorAll('.za-scope').forEach((e) => { e.innerHTML = scopeLabel(s); });
    $('#zaKpis').innerHTML = kpis(s);
    $('#zaMeet').innerHTML = byMeeting();
    $('#zaTheme').innerHTML = byTheme(s, 10);
    $('#zaTime').innerHTML = byTime(s);
    $('#zaChan').innerHTML = channelMatrix(s);
    $('#zaHeat').innerHTML = heat(s);
    $('#zaPkgs').innerHTML = byPkg(s);
    $('#zaThemeAll').innerHTML = byTheme(s);
    $('#zaOpen').innerHTML = openList(s);
    const last = MEET[MEET.length - 1];
    $('#zaUpd').innerHTML = `Зріз даних<b>${last ? last.date.split('-').reverse().join('.') : ''}</b>${MEET.length} ${plural(MEET.length, ['зустріч', 'зустрічі', 'зустрічей'])} · ${fmt(ALL.length)} питань`;
  }

  function setTab(id) {
    document.querySelectorAll('.za-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
    document.querySelectorAll('.za-page').forEach((p) => { p.hidden = p.id !== id; });
    history.replaceState(null, '', '#' + id);
  }

  function bind() {
    const map = { zaN: 'n', zaCh: 'ch', zaSt: 'st', zaTh: 'th', zaPkg: 'pkg' };
    Object.entries(map).forEach(([id, k]) => $('#' + id).addEventListener('change', (e) => { F[k] = e.target.value; render(); }));
    let t;
    $('#zaQ').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; render(); }, 200); });
    $('#zaClear').addEventListener('click', () => { Object.keys(F).forEach((k) => { F[k] = ''; }); render(); });
    $('.za').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (b) { F[b.dataset.f] = F[b.dataset.f] === b.dataset.v ? '' : b.dataset.v; render(); return; }
      const tb = e.target.closest('[data-tab]');
      if (tb) setTab(tb.dataset.tab);
    });
    const h = location.hash.slice(1);
    setTab(document.getElementById(h) && h.startsWith('za-p') ? h : 'za-p1');
  }

  fetch('data/meetings.json').then((r) => r.json()).then((d) => { prep(d); bind(); render(); })
    .catch(() => { $('#zaKpis').innerHTML = '<div class="za-empty">Не вдалося завантажити дані зустрічей. Перезавантажте сторінку.</div>'; });
})();
