// Грип і ГРВІ: епіднагляд. Дані — epid/data/cgz_flu.json (збирає epid/build_epid.py
// з бюлетенів ЦГЗ), межі областей — panel/data/geo/oblast.json. Нічого не рахує поза
// тим, що є в бюлетенях: зміни й частки — арифметика над їхніми числами.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const NB = ' ';
  const nf = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
  const fmt = v => v == null ? '—' : nf.format(v).replace(/\s/g, NB);
  const pct = (a, b) => (a == null || b == null || !b) ? null : (a - b) / b * 100;
  const sign = v => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '±') + fmt(Math.abs(Math.round(v * 10) / 10));
  const cls = v => v == null || Math.abs(v) < 0.05 ? '' : v > 0 ? 'ep-up' : 'ep-down';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const seasonName = s => `${s}/${String(s + 1).slice(2)}`;
  // слоти сезону: 40…53, 1…20
  const SLOTS = [...Array(14).keys()].map(i => 40 + i).concat([...Array(20).keys()].map(i => i + 1));
  const slot = w => SLOTS.indexOf(w);
  const tip = $('epTip');
  function showTip(html, ev) {
    tip.innerHTML = html; tip.hidden = false;
    const x = Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8);
    const y = Math.min(ev.clientY + 14, innerHeight - tip.offsetHeight - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };

  let D, GEO, W, byKey;
  const key = r => `${r.y}-${String(r.w).padStart(2, '0')}`;

  // одна повторна спроба: обірване з'єднання інакше лишає сторінку порожньою
  const getJSON = u => fetch(u).then(r => r.json()).catch(() => fetch(u, { cache: 'reload' }).then(r => r.json()));
  Promise.all([
    getJSON('data/cgz_flu.json'),
    getJSON('../panel/data/geo/oblast.json')
  ]).then(([d, g]) => {
    D = d; GEO = g.units; W = d.weeks;
    W.forEach(r => { r.pos_share = r.lab_routine_tests ? r.lab_routine_pos / r.lab_routine_tests * 100 : null; });
    byKey = Object.fromEntries(W.map(r => [key(r), r]));
    head(); tiles(); chart('ari_rate'); weekSelect(); map();
  }).catch(e => { $('epLead').textContent = 'Не вдалося завантажити дані: ' + e; });

  const prevOf = r => W[W.indexOf(r) - 1] && (W[W.indexOf(r) - 1].s === r.s) ? W[W.indexOf(r) - 1] : null;
  const lastYear = r => W.find(x => x.s === r.s - 1 && x.w === r.w) || null;

  function head() {
    const r = W[W.length - 1], p = prevOf(r), l = lastYear(r);
    const dw = pct(r.ari_rate, p && p.ari_rate), dl = pct(r.ari_rate, l && l.ari_rate);
    $('epLead').innerHTML = `${r.w}-й тиждень (${esc(r.dates)}): ${fmt(r.ari_cases)} випадків ГРВІ, ${fmt(r.ari_rate)} на 100${NB}тис. — `
      + `<span class="${cls(dw)}">${sign(dw)}${NB}%</span> до попереднього тижня`
      + (l ? `, <span class="${cls(dl)}">${sign(dl)}${NB}%</span> до ${r.w}-го тижня сезону ${seasonName(l.s)}` : '') + '.';
    const [dd, mm, yy] = (r.released || '').split('.').map(Number);
    const age = dd ? (Date.now() - new Date(yy, mm - 1, dd)) / 864e5 : 999;
    const lamp = age <= 31 ? '#3a8462' : age <= 92 ? '#d9a400' : '#c0563f';
    $('epSrc').innerHTML = `<span class="ep-lamp" style="background:${lamp}" title="Свіжість: до 1 міс. — зелена, до 3 міс. — жовта"></span>`
      + `Джерело: <a href="${esc(D.source_url)}" target="_blank" rel="noopener">ЦГЗ, бюлетень «Грип та ГРВІ в Україні»</a> за ${r.w}-й тиждень ${r.y} р., дата випуску ${esc(r.released)}. `
      + `Ряд з ${W[0].w}-го тижня ${W[0].y} р. «ГРВІ» в бюлетені включає грип і COVID-19.`;
  }

  function tiles() {
    const r = W[W.length - 1], p = prevOf(r), l = lastYear(r);
    const share = (a, b) => (a == null || !b) ? null : a / b * 100;
    const T = [
      ['Випадків ГРВІ за тиждень', r.ari_cases, p && p.ari_cases, l && l.ari_cases, `${fmt(r.ari_rate)} на 100${NB}тис.`],
      ['Діти до 17 років, частка', share(r.ari_child, r.ari_cases), p && share(p.ari_child, p.ari_cases), l && share(l.ari_child, l.ari_cases), `${fmt(r.ari_child)} випадків`, 'pp'],
      ['Госпіталізовано з ГРВІ', r.ari_hosp, p && p.ari_hosp, l && l.ari_hosp, `з них дітей ${fmt(r.ari_hosp_child)}`],
      ['COVID-19, лабораторно підтверджено', r.covid_cases, p && p.covid_cases, l && l.covid_cases, `госпіталізовано ${fmt(r.covid_hosp)}`],
      ['Позитивні тести (рутинний нагляд)', r.pos_share, p && p.pos_share, l && l.pos_share, `${fmt(r.lab_routine_pos)} з ${fmt(r.lab_routine_tests)} досліджень`, 'pp'],
      ['Щеплено проти грипу за тиждень', r.vacc, p && p.vacc, l && l.vacc, `з груп ризику ${fmt(r.vacc_risk)}`, 'neutral']
    ];
    $('epTiles').innerHTML = T.map(([t, v, pv, lv, sub, mode]) => {
      const pp = mode === 'pp', c = mode === 'neutral' ? () => '' : cls;
      const d1 = pp ? (v != null && pv != null ? v - pv : null) : pct(v, pv);
      const d2 = pp ? (v != null && lv != null ? v - lv : null) : pct(v, lv);
      const unit = pp ? `${NB}в.${NB}п.` : `${NB}%`;
      const val = pp ? (v == null ? '—' : fmt(Math.round(v * 10) / 10) + `<small>${NB}%</small>`) : fmt(v);
      return `<div class="ep-tile"><div class="t">${t}</div><div class="v">${val}</div>`
        + `<div class="d">${esc(sub)}</div>`
        + `<div class="d">до попер. тижня <span class="${c(d1)}">${sign(d1)}${unit}</span></div>`
        + `<div class="d">до торішнього <span class="${c(d2)}">${lv == null ? '—' : sign(d2) + unit}</span></div></div>`;
    }).join('');
  }

  const LABEL = { ari_rate: 'на 100 тис.', ari_hosp: 'госпіталізовано', covid_cases: 'COVID-19', pos_share: 'позитивні тести, %' };
  function chart(m) {
    document.querySelectorAll('.ep-switch button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    const seasons = [...new Set(W.map(r => r.s))].sort();
    const cur = seasons[seasons.length - 1];
    const w = 1000, h = 300, L = 54, R = 14, T = 12, B = 30;
    const vals = W.map(r => r[m]).filter(v => v != null);
    const max = Math.max(...vals) || 1;
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    const top = Math.ceil(max / step * 1.05) * step;
    const X = i => L + i * (w - L - R) / (SLOTS.length - 1);
    const Y = v => T + (h - T - B) * (1 - v / top);
    let g = '';
    for (let i = 0; i <= 4; i++) {
      const v = top * i / 4;
      g += `<line class="grid" x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    }
    SLOTS.forEach((s, i) => { if (i % 2 === 0) g += `<text x="${X(i)}" y="${h - 10}" text-anchor="middle">${s}</text>`; });
    const colors = {}; seasons.forEach(s => colors[s] = s === cur ? 'var(--ep-cur)' : 'var(--ep-prev)');
    seasons.forEach(s => {
      const pts = W.filter(r => r.s === s && r[m] != null).sort((a, b) => slot(a.w) - slot(b.w));
      if (!pts.length) return;
      const d = pts.map((r, i) => (i ? 'L' : 'M') + X(slot(r.w)).toFixed(1) + ' ' + Y(r[m]).toFixed(1)).join('');
      g += `<path d="${d}" fill="none" stroke="${colors[s]}" stroke-width="${s === cur ? 3 : 2}" ${s === cur ? '' : 'stroke-dasharray="5 4"'}/>`;
      const last = pts[pts.length - 1];
      if (s === cur) g += `<circle cx="${X(slot(last.w))}" cy="${Y(last[m])}" r="4.5" fill="${colors[s]}"/>`;
    });
    g += `<line id="epHair" x1="0" x2="0" y1="${T}" y2="${h - B}" stroke="var(--ep-muted)" stroke-width="1" opacity="0"/>`;
    g += `<rect id="epHit" x="${L}" y="${T}" width="${w - L - R}" height="${h - T - B}" fill="transparent"/>`;
    $('epChart').innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Графік ${LABEL[m]} по тижнях сезону">${g}</svg>`;
    $('epLegend').innerHTML = seasons.map(s => `<span><i style="background:${colors[s]}"></i>сезон ${seasonName(s)}</span>`).join('');
    const svg = $('epChart').querySelector('svg'), hit = $('epHit'), hair = $('epHair');
    const move = ev => {
      const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const i = Math.max(0, Math.min(SLOTS.length - 1, Math.round((p.x - L) / ((w - L - R) / (SLOTS.length - 1)))));
      hair.setAttribute('x1', X(i)); hair.setAttribute('x2', X(i)); hair.setAttribute('opacity', 0.5);
      const rows = seasons.map(s => { const r = W.find(x => x.s === s && x.w === SLOTS[i]); return r && r[m] != null ? `<div>${seasonName(s)}: ${fmt(Math.round(r[m] * 10) / 10)}</div>` : ''; }).join('');
      rows ? showTip(`<b>${SLOTS[i]}-й тиждень · ${LABEL[m]}</b>${rows}`, ev) : hideTip();
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', () => { hideTip(); hair.setAttribute('opacity', 0); });
  }
  document.querySelectorAll('.ep-switch button').forEach(b => b.addEventListener('click', () => chart(b.dataset.m)));

  // ---- області ----
  let regKeys;
  function weekSelect() {
    regKeys = Object.keys(D.regions).sort();
    const sel = $('epWeek');
    sel.innerHTML = regKeys.slice().reverse().map(k => {
      const r = byKey[k]; return `<option value="${k}">${r ? `${r.w}-й, ${esc(r.dates)}` : k}</option>`;
    }).join('');
    sel.addEventListener('change', map);
  }
  function prevRegions(k) {
    const r = byKey[k], i = regKeys.indexOf(k), pk = regKeys[i - 1], p = pk && byKey[pk];
    return (r && p && p.s === r.s && W.indexOf(r) - W.indexOf(p) === 1) ? D.regions[pk] : null;
  }
  const BINS = [[-Infinity, -10, 'var(--ep-down)', 85, 'зниження понад 10 %'], [-10, -3, 'var(--ep-down)', 45, 'зниження 3–10 %'],
    [-3, 3, 'var(--ep-muted)', 34, 'майже без змін (±3 %)'], [3, 10, 'var(--ep-up)', 35, 'зростання 3–10 %'],
    [10, 20, 'var(--ep-up)', 60, 'зростання 10–20 %'], [20, Infinity, 'var(--ep-up)', 90, 'зростання понад 20 %']];
  const fill = d => { if (d == null) return 'var(--ep-zero)'; const b = BINS.find(b => d >= b[0] && d < b[1]); return `color-mix(in srgb, ${b[2]} ${b[3]}%, var(--ep-bg))`; };
  let sortCol = 'd', sortDir = -1;
  function map() {
    const k = $('epWeek').value, r = byKey[k], rows = D.regions[k] || [], prev = prevRegions(k);
    const pm = prev ? Object.fromEntries(prev.map(x => [x.geo, x])) : {};
    const data = rows.map(x => ({ ...x, prev: pm[x.geo] ? pm[x.geo].ari : null, d: pm[x.geo] ? pct(x.ari, pm[x.geo].ari) : null }));
    const dm = Object.fromEntries(data.map(x => [x.geo, x]));
    const known = data.filter(x => x.d != null);
    const up = known.filter(x => x.d >= 3).sort((a, b) => b.d - a.d);
    $('epMapTitle').textContent = prev
      ? `Області, ${r.w}-й тиждень: зростання в ${up.length} з ${known.length}` + (up[0] ? `, найбільше — ${up[0].name} (${sign(up[0].d)}${NB}%)` : '')
      : `Області, ${r ? r.w + '-й тиждень' : k}`;
    $('epMapMeta').innerHTML = (prev ? 'Колір — зміна кількості випадків ГРВІ (без COVID-19) до попереднього тижня. ' : 'Попереднього тижня в ряді немає — зміну не пораховано. ')
      + 'Бюлетень подає області абсолютними числами, показника на 100 тис. по областях у ньому немає. Сірим — немає даних.'
      + (D.notes[k] || D.notes[regKeys[regKeys.indexOf(k) - 1]] ? `<div class="ep-warn" style="margin-top:8px">⚠ ${esc(D.notes[k] || D.notes[regKeys[regKeys.indexOf(k) - 1]])}</div>` : '');
    let svg = '';
    for (const [gk, u] of Object.entries(GEO)) svg += `<path d="${u.d}" data-g="${esc(gk)}" style="fill:${fill(dm[gk] ? dm[gk].d : null)}"/>`;
    for (const [gk, u] of Object.entries(GEO)) {
      const x = dm[gk]; if (!x || x.d == null || u.bw < 60) continue;
      svg += `<text x="${u.cx}" y="${u.cy + 4}" text-anchor="middle">${sign(x.d)}%</text>`;
    }
    $('epMap').innerHTML = `<svg viewBox="0 -33 1000 750" role="img" aria-label="Карта зміни захворюваності по областях">${svg}</svg>`;
    $('epMap').querySelectorAll('path').forEach(p => {
      const h = ev => {
        const u = GEO[p.dataset.g], x = dm[p.dataset.g];
        showTip(`<b>${esc(u.label)}</b>` + (x ? `<div>ГРВІ: ${fmt(x.ari)}${x.prev != null ? ` (попер. ${fmt(x.prev)})` : ''}</div>`
          + (x.d != null ? `<div>зміна: ${sign(x.d)}${NB}%</div>` : '') + `<div>COVID-19: ${fmt(x.covid)}</div>` : '<div>немає даних</div>'), ev);
      };
      p.addEventListener('pointermove', h); p.addEventListener('pointerdown', h); p.addEventListener('pointerleave', hideTip);
    });
    $('epScale').innerHTML = BINS.slice().reverse().map(b => `<div class="row"><span class="sw" style="background:color-mix(in srgb, ${b[2]} ${b[3]}%, var(--ep-bg))"></span>${b[4]}</div>`).join('')
      + `<div class="row"><span class="sw" style="background:var(--ep-zero)"></span>немає даних</div>`;
    table(data);
  }
  function table(data) {
    const cols = [['name', 'Область'], ['ari', 'ГРВІ (без COVID-19)'], ['prev', 'попер. тиждень'], ['d', 'зміна, %'], ['covid', 'COVID-19'], ['deaths', 'померли (ГРВІ)']];
    const rows = data.slice().sort((a, b) => {
      const x = a[sortCol], y = b[sortCol];
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y, 'uk') : x - y) * sortDir;
    });
    const sum = k => data.reduce((s, x) => s + (x[k] || 0), 0);
    $('epTable').innerHTML = `<thead><tr>${cols.map(([c, t]) => `<th data-c="${c}">${t}${c === sortCol ? (sortDir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead><tbody>`
      + rows.map(x => `<tr><td>${esc(x.name)}</td><td>${fmt(x.ari)}</td><td>${fmt(x.prev)}</td><td class="${cls(x.d)}">${x.d == null ? '—' : sign(x.d)}</td><td>${fmt(x.covid)}</td><td>${fmt(x.deaths)}</td></tr>`).join('')
      + `</tbody><tfoot><tr><td>Усього за областями</td><td>${fmt(sum('ari'))}</td><td>${fmt(sum('prev'))}</td><td></td><td>${fmt(sum('covid'))}</td><td>${fmt(sum('deaths'))}</td></tr></tfoot>`;
    $('epTable').querySelectorAll('th').forEach(th => th.addEventListener('click', () => {
      const c = th.dataset.c; sortDir = c === sortCol ? -sortDir : (c === 'name' ? 1 : -1); sortCol = c; table(data);
    }));
  }
})();
