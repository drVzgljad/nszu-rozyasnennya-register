/* Нарада з ЗОЗ наживо: картки панелі асистента з Teams (tools/zustrich/panel.js -> relay.html -> Supabase zustrich_live).
   Рядок card_no = 0 - стан: поточна картка (src) і сигнал «питання до нас» (alert). ?date=YYYY-MM-DD - інший день. */
const sb = window.__pmgSb;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const d0 = new Date();
const DATE = new URLSearchParams(location.search).get('date')
  || `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
const rows = new Map();
let lastAt = null, open = null;

function card(r, big) {
  const top = r.say ? `<p class="zm-live-say ${r.mine ? 'mine' : ''}">${esc(r.say)}</p>
      <div class="zm-meta"><span class="zm-badge">${esc(r.src || 'база відділу')}</span></div>
      ${r.more ? `<p class="zm-live-more">${esc(r.more)}</p>` : ''}`
    : '<p class="zm-a empty">У базі відділу відповіді немає.</p>';
  return `<div class="zm-meta"><b class="zm-live-zoz">${esc(r.zoz || 'учасник')}</b><span>${esc(r.t)}</span>${r.alert ? '<span class="zm-badge route">до нас</span>' : ''}</div>
    <p class="zm-q">${esc(big ? r.q : r.q.slice(-400))}</p>
    ${top}
    ${r.nszu ? `<p class="zm-live-nszu"><b>НСЗУ:</b> ${esc(r.nszu)}</p>` : ''}`;
}

function render() {
  const st = rows.get(0);
  const list = [...rows.values()].filter((r) => r.card_no > 0).sort((a, b) => b.card_no - a.card_no);
  const curNo = st && +st.src ? +st.src : (list[0] && list[0].card_no);
  const cur = rows.get(curNo);
  const fresh = lastAt && Date.now() - lastAt < 5 * 60 * 1000;
  $('zlBar').innerHTML = list.length
    ? `${fresh ? '<span class="zm-live-dot"></span> наживо' : 'трансляція не оновлювалась понад 5 хв'} · ${DATE.split('-').reverse().join('.')} · питань: ${list.length}` +
      (lastAt ? ` · оновлено ${new Date(lastAt).toTimeString().slice(0, 8)}` : '')
    : `Трансляції за ${DATE.split('-').reverse().join('.')} ще немає. Вона з’явиться, коли на панелі асистента в Teams натиснуть 📡.`;
  $('zlAlert').hidden = !(st && st.alert);
  $('zlCur').innerHTML = cur ? `<h2>Зараз питає</h2>${card(cur, true)}` : '';
  $('zlHist').innerHTML = list.filter((r) => r !== cur).map((r) =>
    `<article class="zm-item zm-live-h ${open === r.card_no ? 'open' : ''}" data-no="${r.card_no}">${open === r.card_no ? card(r, true)
      : `<div class="zm-meta"><b>${esc(r.zoz)}</b><span>${esc(r.t)}</span>${r.alert ? '<span class="zm-badge route">до нас</span>' : ''}</div><p class="zm-q">${esc(r.q.slice(0, 220))}</p>`}</article>`).join('')
    || '<div class="zm-empty">Поки немає</div>';
  $('zlHist').querySelectorAll('[data-no]').forEach((a) => a.addEventListener('click', () => { const n = +a.dataset.no; open = open === n ? null : n; render(); }));
}

function put(r) { rows.set(r.card_no, r); const t = Date.parse(r.updated_at); if (!lastAt || t > lastAt) lastAt = t; }

async function load() {
  const { data, error } = await sb.from('zustrich_live').select('*').eq('meet_date', DATE);
  if (error) { $('zlBar').textContent = 'Не вдалося прочитати трансляцію: ' + error.message; return false; }
  rows.clear(); data.forEach(put); render(); return true;
}

async function start() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { $('zlBar').textContent = 'Увійдіть на портал, щоб бачити трансляцію.'; sb.auth.onAuthStateChange((e, s) => { if (s) location.reload(); }); return; }
  if (!(await load())) return;
  sb.channel('zustrich-live-' + DATE)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'zustrich_live', filter: `meet_date=eq.${DATE}` }, (p) => { if (p.new && p.new.card_no != null) { put(p.new); render(); } })
    .subscribe();
  setInterval(load, 30000);   // запас, якщо Realtime обірветься
  setInterval(render, 15000); // «наживо» гасне, якщо оновлень немає
}

start();
