/* Пакет 9: сервіси, класи, спеціалісти, обладнання наступного року зі змінами проти чинного.
   Сторінка нічого не тлумачить: показує набір pakety/data/paket9_<рік>.json (збирач build_paket9.py). */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LBL = { new: 'нове у 2027', changed: 'змінено', same: 'без змін', gone: 'було у 2026' };
  let D = null;
  const DATA_V = '20261217g';   // піднімати разом із перезбіркою даних: дані йдуть через service worker
  const klasy = n => (n % 10 === 1 && n % 100 !== 11) ? 'клас' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'класи' : 'класів';

  const badge = st => `<span class="p9-badge ${st}">${LBL[st] || st}</span>`;
  const LVL_DG = { 'критичні': '33-1.1', 'базові': '33-1.2', 'допоміжні': '33-1.3' };
  const LVL_NM = { 'критичні': ['c', 'критична'], 'базові': ['b', 'базова'], 'допоміжні': ['d', 'допоміжна'] };
  const lvl = (l, from) => l ? `<a class="p9-lvl ${LVL_NM[l][0]}${from ? ' inh' : ''}" href="#dg-${LVL_DG[l]}" title="${from ? 'Рівень пункту, до якого належить ця умова. ' : ''}Наслідок невідповідності за договором: ${D.contract.points[LVL_DG[l]] ? esc(D.contract.points[LVL_DG[l]].label) : ''}">${LVL_NM[l][1]}${from ? ' (пункт)' : ''}</a>` : '';
  const dgRefs = i => {
    const ids = (i.dg || []).filter(x => !Object.values(LVL_DG).includes(x) && !x.startsWith('59-1.'));
    return ids.length ? `<div class="p9-dg">Договір: ${ids.map(x => `<a href="#dg-${x}" title="${esc((D.contract.points[x] || {}).text || '').slice(0, 300)}">${esc((D.contract.points[x] || {}).label || x)}</a>`).join(', ')}</div>` : '';
  };
  const strip = t => t.replace(/\s*\((критичні|базові)\*\)/g, '');

  function li(i) {
    const st = i.st && i.st !== 'same' ? i.st : '';
    return `<li class="${st}" data-st="${i.st || 'same'}">${esc(strip(i.t))}${lvl(i.lvl || i.lvl_from, !i.lvl && !!i.lvl_from)}${st ? ' ' + badge(st) : ''}${dgRefs(i)}` +
      (i.add && i.add.length ? `<div class="p9-old"><b>Додано у ${D.year}:</b> ${i.add.map(esc).join('; ')}</div>` : '') +
      (i.del && i.del.length ? `<div class="p9-old"><b>Було у ${D.base}, тепер немає:</b> ${i.del.map(esc).join('; ')}</div>` : '') +
      (i.old ? `<div class="p9-old"><b>Було у ${D.base}:</b> ${esc(i.old)}</div>` : '') + '</li>';
  }
  function refs(kind, list) {
    if (!list || !list.length) return '';
    return list.map(([gi, idx]) => {
      const g = D.sections[kind][gi];
      return `<div class="p9-grp">${esc(g.head || 'Загальні вимоги')}</div><ul class="p9-list">${idx.map(ii => li(g.items[ii])).join('')}</ul>`;
    }).join('');
  }
  function named(c) {
    if (!c.named || !c.named.length) return '';
    return `<div class="wide"><h3>В організаційних вимогах клас названо прямо</h3><ul class="p9-list">${c.named.map(([gi, ii]) => li(D.sections.organization[gi].items[ii])).join('')}</ul></div>`;
  }
  function rules(c) {
    const r = c.rules;
    const amb = `../algorithms/ambulatory.html?q=${encodeURIComponent(c.name)}`;
    const kod = `../koduvannia/koder.html?q=${encodeURIComponent('клас ' + c.name)}`;
    if (!r) return `<div class="wide p9-rules">Правила обліку ${D.base} року: у чинному листі НСЗУ такого класу немає. Правила на ${D.year} рік НСЗУ ще не оприлюднила.</div>`;
    const coef = r.coef && r.coef.length ? `коефіцієнт класу <b>${r.coef.map(x => String(x).replace('.', ',')).join(' / ')}</b> · ` : '';
    const pos = c.sv !== '1' && r.pos && r.pos.length ? `<div>Посади, записи яких зараховуються до класу: ${r.pos.map(esc).join(', ')}.</div>` : '';
    return `<div class="wide p9-rules"><div><b>Облік у ${D.base} році</b> (до листа на ${D.year} рік): ${coef}кодів послуг у класі - <b>${r.codes}</b>. <a href="${amb}">Коди й умови</a> · <a href="${kod}">картка класу в Кодері</a></div>${pos}` +
      `<div class="src">Джерело: лист НСЗУ ${esc(ruleSrc())}. Це правила обліку, а не вимога умов закупівлі ${D.year} року.</div></div>`;
  }
  const IN = { a: 'так', b: 'вимога b', c: 'вимога c' };
  function docs(c) {
    if (c.sv !== '1') return '';
    const named = c.docs_named ? `<div class="p9-docnamed">Вимога ${D.year} року називає цей клас прямо: ${esc(strip(c.docs_named))}</div>` : '';
    if (!c.docs || !c.docs.length) return `<div class="wide p9-docs"><h3>Лікарі класу</h3>${named}<div class="p9-empty">У правилах обліку ${D.base} року консультацій цього класу немає, тож і посад, записи яких до нього зараховуються. Перелік вимог ${D.year} року лікарів за класами не розподіляє.</div></div>`;
    const n = c.docs.filter(x => x.in !== 'a').length;
    return `<div class="wide p9-docs"><h3>Лікарі класу <small>${c.docs.length} посад${n ? ` · не в основному переліку вимог ${D.year}: ${n}` : ''}</small></h3>${named}` +
      `<table class="p9-dt"><thead><tr><th>Посада (ЕСОЗ)</th><th>Консультація, що зараховується до класу</th><th>У переліку вимог ${D.year}</th></tr></thead><tbody>` +
      c.docs.map(x => `<tr class="${x.in === 'a' ? '' : 'out'}"><td>${esc(x.pos)}</td><td>${x.codes.map(([k, v]) => `<code>${esc(k)}</code> ${esc(v)}`).join('<br>')}</td><td>${x.in ? IN[x.in] || x.in : '<b>немає</b>'}${x.note ? `<div class="p9-dn">${esc(x.note)}</div>` : ''}</td></tr>`).join('') +
      `</tbody></table><div class="src">Хто до якого класу: правила обліку - лист НСЗУ ${esc(ruleSrc())} (Додаток 1), за посадою працівника, що вніс запис. Вимоги ${D.year} року дають загальний перелік лікарів сервісу («щонайменше 5 осіб … відповідно до класу/ів»), без розподілу за класами.</div></div>`;
  }
  function docsSummary(s) {
    if (s.no !== '1' || !D.consult_docs) return '';
    const rows = s.classes.map(c => `<tr><td>${c.no}</td><td><a href="#c-${c.no.replace('.', '-')}">${esc(c.name)}</a></td><td>${(c.docs || []).length ? c.docs.map(x => `<span class="p9-chip${x.in === 'a' ? '' : ' out'}" title="${x.in === 'a' ? 'є в переліку вимог ' + D.year : esc(x.note || 'немає в основному переліку вимог ' + D.year)}">${esc(x.pos.replace(/^Лікар-|^Лікар /, ''))}</span>`).join(' ') : '<span class="p9-empty">правил обліку немає</span>'}</td></tr>`).join('');
    const nc = D.consult_docs.no_class;
    return `<details class="p9-cls p9-docsum" data-chg="1"><summary><span class="p9-name">Лікарі за класами - зведена таблиця</span><span class="p9-sum">${s.classes.length} ${klasy(s.classes.length)} · сіре - посади, яких немає в основному переліку вимог ${D.year}</span></summary><div class="p9-body"><div class="wide">` +
      `<table class="p9-dt"><thead><tr><th>№</th><th>Клас</th><th>Посади, консультації яких зараховуються до класу (облік ${D.base})</th></tr></thead><tbody>${rows}</tbody></table>` +
      (nc.length ? `<p class="p9-note"><b>У переліку вимог ${D.year}, але жодної консультації за цією назвою посади в правилах обліку немає:</b> ${nc.map(esc).join(', ')}.</p>` : '') +
      `<div class="src">Джерело розподілу - лист НСЗУ ${esc(ruleSrc())} (Додаток 1). Правила обліку на ${D.year} рік НСЗУ ще не оприлюднила.</div></div></div></details>`;
  }
  function ruleSrc() {
    const b = D.rules_source && D.rules_source.basis && D.rules_source.basis.letter;
    return b ? `від ${b.date.split('-').reverse().join('.')} № ${b.number}` : '';
  }
  function cls(c) {
    const n = k => (c[k] || []).reduce((a, [, idx]) => a + idx.length, 0);
    const sum = [c.origin || '', `спеціалісти: ${n('sp')} п.`, n('eq') ? `обладнання: ${n('eq')} п.` : 'окремого блоку обладнання немає'].filter(Boolean).join(' · ');
    const chg = c.st !== 'same' || ['sp', 'eq', 'org'].some(k => (c[k] || []).some(([gi, idx]) => idx.some(ii => { const s = D.sections[k === 'sp' ? 'specialists' : k === 'eq' ? 'equipment' : 'organization'][gi].items[ii].st; return s && s !== 'same'; })));
    return `<details class="p9-cls" data-chg="${chg ? 1 : 0}" id="c-${c.no.replace('.', '-')}"><summary><span class="p9-no">${c.no}</span><span class="p9-name">${esc(c.name)}</span>${badge(c.st)}<span class="p9-sum">${esc(sum)}</span></summary>` +
      `<div class="p9-body"><div class="wide"><div class="p9-txt">${esc(c.text) || '<span class="p9-empty">Специфікація опису класу не містить.</span>'}</div>` +
      (c.old_name ? `<div class="p9-old"><b>Назва у ${D.base}:</b> ${esc(c.old_name)}</div>` : '') +
      (c.old ? `<div class="p9-old"><b>Було у ${D.base}:</b> ${esc(c.old)}</div>` : '') +
      (c.origin ? `<div class="p9-old"><b>Звідки клас:</b> ${esc(c.origin)}</div>` : '') + '</div>' +
      `<div><h3>Спеціалісти</h3>${refs('specialists', c.sp) || '<div class="p9-empty">Окремого блоку вимог до спеціалістів для цього класу чи сервісу немає.</div>'}</div>` +
      `<div><h3>Обладнання</h3>${refs('equipment', c.eq) || '<div class="p9-empty">Серед блоків вимог до обладнання немає блоку з цим класом чи його сервісом.</div>'}${refs('organization', c.org) ? '<h3>Організація надання за класом</h3>' + refs('organization', c.org) : ''}</div>` +
      named(c) + docs(c) + rules(c) + '</div></details>';
  }
  function block(kind, title, pick) {
    const gs = D.sections[kind].filter(pick).filter(g => g.items.length || g.title);
    if (!gs.length) return '';
    return (title ? `<h3>${esc(title)}</h3>` : '') + gs.map(g => (g.head ? `<div class="p9-grp">${esc(g.head)}</div>` : '') + (g.items.length ? `<ul class="p9-list">${g.items.map(li).join('')}</ul>` : '')).join('');
  }

  function render() {
    const all = D.services.flatMap(s => s.classes), cnt = st => all.filter(c => c.st === st).length;
    $('p9stats').innerHTML = [[D.services.length, 'сервіси'], [all.length, 'класів'], [cnt('new'), 'нових класів'], [cnt('changed'), 'зі зміненим описом'], [D.removed_classes.length, 'прибрано']]
      .map(([n, t]) => `<div class="p9-stat"><b>${n}</b>${t}</div>`).join('');
    $('p9note').innerHTML = `Вимоги ${D.year} року НСЗУ оприлюднила до ухвалення Порядку реалізації програми: <a href="${esc(D.source_href || '#')}" target="_blank" rel="noopener">документ на сайті НСЗУ</a>. ` +
      `Клас показує ті блоки вимог, у заголовку яких названо його сервіс або сам клас. Переліку посад окремо для кожного класу умови закупівлі не містять - він є лише в правилах обліку ${D.base} року (нижче в кожному класі). Зібрано ${D.generated.split('-').reverse().join('.')}.`;
    const org = D.sections.organization, main = org.find(g => !g.extra && g.items.length);
    $('p9entry').innerHTML = `<h2>Як зайти в пакет і загальні умови</h2><details class="p9-cls" open data-chg="1"><summary><span class="p9-name">Вимоги до організації надання послуги</span><span class="p9-sum">варіанти договору, підряд, запис, мала операційна</span></summary><div class="p9-body"><div class="wide"><ul class="p9-list">${main ? main.items.map(li).join('') : ''}</ul></div></div></details>` +
      `<details class="p9-cls" data-chg="1"><summary><span class="p9-name">Підстави надання послуги</span></summary><div class="p9-body"><div class="wide">${block('grounds', '', () => true)}</div></div></details>` +
      (D.other && D.other.length ? `<details class="p9-cls" data-chg="1"><summary><span class="p9-name">Інші вимоги</span><span class="p9-sum">ліцензія</span></summary><div class="p9-body"><div class="wide"><ul class="p9-list">${D.other.map(li).join('')}</ul></div></div></details>` : '');
    $('p9services').innerHTML = D.services.map(s => { const ch = s.classes.filter(c => c.st !== 'same').length;
      return `<details class="p9-svc"><summary><h2>${s.no}. Сервіс «${esc(s.name)}»<small>${s.classes.length} ${klasy(s.classes.length)}${ch ? ` · змінено або нових: ${ch}` : ''}</small></h2></summary>${docsSummary(s)}${s.classes.map(cls).join('')}</details>`; }).join('');
    const ex = block('organization', '', g => g.extra && !g.cls.length) , exs = block('specialists', '', g => g.extra), exe = block('equipment', '', g => g.extra);
    $('p9extra').innerHTML = `<h2>Додаткові вимоги</h2><details class="p9-cls" data-chg="1"><summary><span class="p9-name">Організація, спеціалісти, обладнання</span><span class="p9-sum">для закладів, які відповідають додатковим вимогам</span></summary><div class="p9-body"><div class="wide">${ex}</div><div>${exs}</div><div>${exe}</div></div></details>`;
    const C = D.contract, P = C.points; if (!Object.keys(P).length) { $('p9org').innerHTML = ''; } else { const order = Object.keys(P).sort((a, b) => {
      const n = x => x.startsWith('d2-') ? 1000 : x.startsWith('d3-') ? 2000 : x.startsWith('def') ? -1 : parseFloat(x.replace('-', '.'));
      return n(a) - n(b) || a.localeCompare(b); });
    const dgItem = id => `<li id="dg-${id}"><b>${esc(P[id].label)}</b> ${esc(P[id].text).replace(/\n/g, '<br>')}</li>`;
    const LEAD = ['33-1.1', '33-1.2', '33-1.3', '59-1.1', '59-1.2', '59-1.3', '43.1.a1', '43.1.a2', '43.1.a3', '43.1.a4'];
    $('p9org').innerHTML = `<h2>Договір: що означають ці вимоги</h2>` +
      `<p class="p9-note">${esc(C.title)}, ${esc(C.edition)}. <a href="${esc(C.href)}" target="_blank" rel="noopener">Текст на zakon.rada</a>. ` +
      `Біля вимог - пункти договору, текст яких прямо стосується такого виду вимоги або визначає наслідок для її рівня (позначка «критична» / «базова» / «допоміжна» веде на п. 33¹). Це не висновок про порушення і не визначення санкції: заходи застосовуються лише за результатами моніторингу в порядку Додатка 4 до договору. П. 43 має власні умови (зокрема 25 % і 30 календарних днів для персоналу); як співвідносяться п. 33¹ і п. 43, договір прямо не встановлює. Рівні вимог - з умов закупівлі на ${D.year} рік станом на дату знімка; Порядок на ${D.year} рік не ухвалено. Текст Додатка 3 - з редакції постанови від 10.11.2026 (у редакції з 01.01.2027 його не змінено окремим файлом).</p>` +
      `<details class="p9-cls" open data-chg="1"><summary><span class="p9-name">Наслідки невідповідності вимогам</span><span class="p9-sum">рівні вимог, відмова від пакета, перерахунок</span></summary><div class="p9-body"><div class="wide"><ul class="p9-list p9-dglist">${LEAD.filter(x => P[x]).map(dgItem).join('')}</ul></div></div></details>` +
      `<details class="p9-cls" data-chg="1"><summary><span class="p9-name">Усі пункти договору, на які посилається сторінка</span><span class="p9-sum">${order.length} пунктів і підпунктів</span></summary><div class="p9-body"><div class="wide"><ul class="p9-list p9-dglist">${order.filter(x => !LEAD.includes(x)).map(dgItem).join('')}</ul></div></div></details>`;
    }
    document.querySelectorAll('a[href^="#dg-"]').forEach(a => a.addEventListener('click', () => { const t = document.getElementById(a.getAttribute('href').slice(1)); const d = t && t.closest('details'); if (d) d.open = true; }));
    const gone = Object.entries(D.gone).filter(([, v]) => v.length), NM = { organization: 'Організація', specialists: 'Спеціалісти', equipment: 'Обладнання', grounds: 'Підстави' };
    $('p9gone').innerHTML = (gone.length || D.removed_classes.length) ? `<h2>Було у ${D.base} році, у ${D.year} немає</h2>` +
      (D.removed_classes.length ? `<h3>Класи</h3><ul class="p9-list">${D.removed_classes.map(c => `<li class="gone">${c.no} ${esc(c.name)}</li>`).join('')}</ul>` : '') +
      gone.map(([k, v]) => `<h3>${NM[k] || k}</h3><ul class="p9-list">${v.map(i => `<li class="gone">${i.head ? '<span class="p9-grp">' + esc(i.head) + '</span><br>' : ''}${esc(i.t)}</li>`).join('')}</ul>`).join('') : '';
    const h = location.hash && document.getElementById(location.hash.slice(1)); if (h && h.tagName === 'DETAILS') { h.open = true; const sv = h.closest('.p9-svc'); if (sv) sv.open = true; h.scrollIntoView(); }
  }

  function filter() {
    const q = $('p9q').value.trim().toLowerCase().replace(/[’'ʼ`]/g, ''), only = $('p9changes').checked;
    const words = q.split(/\s+/).filter(Boolean);
    document.querySelectorAll('.p9-cls').forEach(d => {
      const t = d.textContent.toLowerCase().replace(/[’'ʼ`]/g, '');
      const ok = words.every(w => t.includes(w)) && (!only || d.dataset.chg === '1');
      d.classList.toggle('hide', !ok);
      if ((q || only) && ok && d.closest('.p9-svc')) d.closest('.p9-svc').open = true;
    });
    document.querySelectorAll('.p9-svc').forEach(s => s.classList.toggle('hide', !s.querySelector('.p9-cls:not(.hide)')));
    document.querySelectorAll('.p9-list li').forEach(l => l.classList.toggle('hide', only && l.dataset.st === 'same' && !!l.closest('.p9-svc')));
  }

  function dgOf(c) {
    const ids = new Set();
    for (const [k, list] of [['specialists', c.sp], ['equipment', c.eq], ['organization', c.org]]) for (const [gi, idx] of (list || [])) for (const ii of idx) (D.sections[k][gi].items[ii].dg || []).forEach(x => ids.add(x));
    return [...ids].map(x => (D.contract.points[x] || {}).label || x).join('; ');
  }
  function xlsx() {
    if (!window.PMG_XLSX) return;
    const txt = (kind, list) => (list || []).map(([gi, idx]) => { const g = D.sections[kind][gi]; return (g.head ? g.head + '\n' : '') + idx.map(ii => '- ' + g.items[ii].t + (g.items[ii].st && g.items[ii].st !== 'same' ? ' [' + LBL[g.items[ii].st] + ']' : '')).join('\n'); }).join('\n');
    const head = ['Сервіс', '№', 'Клас', `Зміна проти ${D.base}`, 'Зміст класу', `Було у ${D.base}`, 'Спеціалісти', 'Обладнання', `Коефіцієнт класу (облік ${D.base})`, `Посади (облік ${D.base})`, 'Пункти договору (спеціалісти, обладнання)'], rows = [];
    for (const s of D.services) for (const c of s.classes) rows.push([s.name, c.no, c.name, LBL[c.st] + (c.origin ? '; ' + c.origin : ''), c.text, c.old || '', txt('specialists', c.sp), txt('equipment', c.eq),
      c.rules && c.rules.coef ? c.rules.coef.map(x => String(x).replace('.', ',')).join(' / ') : '', c.rules ? c.rules.pos.join(', ') : '', dgOf(c)]);
    const dr = [];
    for (const c of (D.services[0] || { classes: [] }).classes) for (const x of (c.docs || [{ pos: '', codes: [], in: '', note: 'правил обліку немає' }])) dr.push([c.no, c.name, x.pos, x.codes.map(([k, v]) => k + ' ' + v).join('\n'), x.in ? (IN[x.in] || x.in) : (x.pos ? 'немає' : ''), x.note || '']);
    window.PMG_XLSX.download({ filename: `paket9_${D.year}_klasy`, sheets: [
      { name: `Пакет 9 ${D.year}`, head, rows, widths: [22, 6, 34, 22, 60, 60, 70, 70, 14, 50, 50], freeze: true },
      { name: 'Лікарі за класами', head: ['№', 'Клас', 'Посада (ЕСОЗ)', `Консультації (облік ${D.base})`, `У переліку вимог ${D.year}`, 'Примітка'], rows: dr, widths: [6, 40, 40, 50, 16, 50], freeze: true }] });
  }

  fetch('data/paket9_2027.json?v=' + DATA_V, { cache: 'no-cache' }).then(r => r.json()).then(d => {
    D = d; D.contract = D.contract || { points: {}, general: [] }; render();
    $('p9q').addEventListener('input', filter); $('p9changes').addEventListener('change', filter);
    $('p9open').addEventListener('click', e => { const open = e.target.dataset.o !== '1'; document.querySelectorAll('.p9-svc').forEach(x => { x.open = open; }); if (!open) document.querySelectorAll('.p9-svc .p9-cls').forEach(x => { x.open = false; }); e.target.dataset.o = open ? '1' : '0'; e.target.textContent = open ? 'Згорнути все' : 'Розгорнути все'; });
    $('p9xlsx').addEventListener('click', xlsx);
    const q = new URLSearchParams(location.search).get('q'); if (q) { $('p9q').value = q; filter(); }
  }).catch(e => { $('p9note').textContent = 'Не вдалося завантажити дані сторінки: ' + e; });
})();
