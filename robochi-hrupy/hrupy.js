/* Робочі групи — особистий розділ власника порталу (з 02.12.2026).
   Дані: Supabase wg_groups / wg_items / wg_meetings під RLS на власника, файли — сховище wg-files
   (migration_2026-12-02_robochi_hrupy.sql). У репозиторії вмісту груп немає й бути не повинно.
   ?demo=1 — вигадані дані в пам'яті сторінки, щоб перевіряти верстку без бази. */
import { demoDb } from './demo.js?v=20261202a';

const sb = window.__pmgSb;
const DEMO = new URLSearchParams(location.search).has('demo');
const BUCKET = 'wg-files';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/[’ʼ`']/g, "'");
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');

const FAC_STATUS = {
  review: 'На розгляді', voting: 'Голосування', approved: 'Затверджено', rejected: 'Відхилено', paused: 'Відкладено',
};
const DIR_STATE = { '+': ['ok', 'підтримано'], '?': ['dispute', 'спірно'], '-': ['out', 'виключити'], '': ['plain', 'заявлено'] };
const TABS = [
  ['overview', 'Огляд'], ['meetings', 'Зустрічі'], ['facilities', 'Заклади'],
  ['docs', 'Документи'], ['feed', 'Хроніка'], ['questions', 'Питання і строки'],
];

const st = { uid: null, groups: [], gid: null, items: [], meetings: [], tab: 'overview', q: '', facility: null };

/* ── Дані ── */
const realDb = {
  async groups() {
    const { data, error } = await sb.from('wg_groups').select('*').order('sort').order('created_at');
    if (error) throw error;
    return data;
  },
  async load(gid) {
    const [a, b] = await Promise.all([
      sb.from('wg_items').select('*').eq('group_id', gid),
      sb.from('wg_meetings').select('*').eq('group_id', gid).order('starts_at'),
    ]);
    if (a.error) throw a.error;
    if (b.error) throw b.error;
    return { items: a.data, meetings: b.data };
  },
  async save(table, row) {
    const q = row.id ? sb.from(table).update(row).eq('id', row.id) : sb.from(table).insert(row);
    const { data, error } = await q.select().single();
    if (error) throw error;
    return data;
  },
  async remove(table, id) {
    const { error } = await sb.from(table).delete().eq('id', id);
    if (error) throw error;
  },
  async upload(gid, file) {
    const ext = (file.name.match(/\.([A-Za-z0-9]{1,8})$/) || [, 'bin'])[1].toLowerCase();
    const path = `${st.uid}/${gid}/${crypto.randomUUID()}.${ext}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
    if (error) throw error;
    return path;
  },
  async download(path) {
    const { data, error } = await sb.storage.from(BUCKET).download(path);
    if (error) throw error;
    return data;
  },
  async unlink(path) { await sb.storage.from(BUCKET).remove([path]); },
};
const db = DEMO ? demoDb() : realDb;

/* ── Дати ── */
const pad = (n) => String(n).padStart(2, '0');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('.') : '');
const dayDiff = (iso) => Math.round((new Date(String(iso).slice(0, 10) + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 864e5);
function relDay(iso) {
  const d = dayDiff(iso);
  if (d === 0) return 'сьогодні';
  if (d === 1) return 'завтра';
  if (d === -1) return 'вчора';
  return d > 0 ? `через ${d} дн.` : `${-d} дн. тому`;
}
const fmtDT = (ts) => new Date(ts).toLocaleString('uk-UA', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
function localInput(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const meetingDay = (m) => { const d = new Date(m.starts_at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/* ── Вибірки ── */
const kind = (k) => st.items.filter((i) => i.kind === k);
const facName = (id) => (st.items.find((i) => i.id === id) || {}).title || '';
const byDateDesc = (a, b) => String(b.item_date || '').localeCompare(String(a.item_date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
const upcoming = () => st.meetings.filter((m) => new Date(m.starts_at).getTime() + (m.duration_min || 60) * 6e4 >= Date.now());
const past = () => st.meetings.filter((m) => !upcoming().includes(m)).reverse();
const openQuestions = () => kind('question').filter((q) => q.status !== 'done')
  .sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
function matches(row) {
  if (!st.q) return true;
  const hay = norm([row.title, row.body, row.author, row.place, row.agenda, row.summary, facName(row.facility_id),
    JSON.stringify(row.meta || '')].join(' '));
  return norm(st.q).split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
}
function directions(f) {
  return String((f.meta || {}).directions || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const sign = '+?-'.includes(l[0]) && l[1] === ' ' ? l[0] : '';
    const [name, ...note] = (sign ? l.slice(2) : l).split('|');
    return { name: name.trim(), note: note.join('|').trim(), cls: DIR_STATE[sign][0], label: DIR_STATE[sign][1] };
  });
}

/* ── Малювання ── */
function setState(text) { $('wgState').textContent = text || ''; $('wgState').hidden = !text; }
const curGroup = () => st.groups.find((g) => g.id === st.gid);

function renderGroups() {
  $('wgGroups').innerHTML = st.groups.map((g) =>
    `<button type="button" class="wg-chip${g.id === st.gid ? ' on' : ''}" data-group="${esc(g.id)}">${esc(g.short || g.title)}</button>`).join('');
  $('wgEditGroup').hidden = !curGroup();
}

function tile(label, value, sub, cls, act) {
  return `<button type="button" class="wg-tile ${cls || ''}" data-act="${act}"><span class="wg-tile-l">${esc(label)}</span>`
    + `<strong>${esc(value)}</strong><span class="wg-tile-s">${esc(sub || '')}</span></button>`;
}
function renderGlance() {
  const g = curGroup();
  const next = upcoming()[0];
  const oq = openQuestions();
  const due = oq.find((q) => q.due_date);
  const facs = kind('facility');
  const live = facs.filter((f) => f.status === 'review' || f.status === 'voting').length;
  const last = kind('note').sort(byDateDesc)[0];
  const dueCls = due ? (dayDiff(due.due_date) < 0 ? 'bad' : dayDiff(due.due_date) <= 2 ? 'warn' : '') : '';
  $('wgGlance').innerHTML = [
    next ? tile('Найближча зустріч', `${fmtDate(meetingDay(next))} о ${fmtTime(next.starts_at)}`, `${relDay(meetingDay(next))} · ${next.title}`, dayDiff(meetingDay(next)) <= 1 ? 'warn' : '', 'tab:meetings')
      : tile('Найближча зустріч', 'не заплановано', 'додати зустріч', 'muted', 'new:meeting'),
    due ? tile('Найближчий строк', fmtDate(due.due_date), `${relDay(due.due_date)} · ${due.title}`, dueCls, 'tab:questions')
      : tile('Найближчий строк', 'немає', 'строків із датою немає', 'muted', 'tab:questions'),
    tile('Відкриті питання', String(oq.length), oq.length ? oq[0].title : 'усе закрито', '', 'tab:questions'),
    tile('Заклади на розгляді', `${live} із ${facs.length}`, 'статус і позиції групи', '', 'tab:facilities'),
    tile('Хроніка', last ? fmtDate(last.item_date) : 'порожньо',
      g && g.last_sync_at ? `чат переглянуто ${fmtDate(g.last_sync_at)}` : (last ? last.title : 'записів ще немає'), '', 'tab:feed'),
  ].join('');
}

function renderTabs() {
  const n = { meetings: upcoming().length, facilities: kind('facility').length, docs: kind('doc').length,
    feed: kind('note').length, questions: openQuestions().length };
  $('wgTabs').innerHTML = TABS.map(([id, label]) =>
    `<button type="button" role="tab" aria-selected="${st.tab === id}" class="wg-tab${st.tab === id ? ' on' : ''}" data-tab="${id}">${label}`
    + (id in n ? ` <span class="wg-n">${n[id]}</span>` : '') + '</button>').join('');
}

const facChip = (id) => (id && facName(id) ? `<button type="button" class="wg-fac-chip" data-fac="${esc(id)}">${esc(facName(id))}</button>` : '');
const empty = (text, kindNew, btn) => `<div class="wg-empty"><p>${esc(text)}</p>${kindNew ? `<button type="button" class="wg-btn primary" data-new="${kindNew}">${esc(btn)}</button>` : ''}</div>`;
const head = (title, kindNew, btn) => `<div class="wg-head"><h2>${esc(title)}</h2>${kindNew ? `<button type="button" class="wg-btn primary" data-new="${kindNew}">${esc(btn)}</button>` : ''}</div>`;

function meetingCard(m, isPast) {
  const day = meetingDay(m);
  const link = safeUrl(m.link);
  return `<article class="wg-card wg-meeting${isPast ? ' past' : ''}">
    <div class="wg-when"><strong>${fmtDate(day)}</strong><span>${fmtTime(m.starts_at)}</span><em>${esc(relDay(day))}</em></div>
    <div class="wg-card-b">
      <h3>${esc(m.title)}</h3>
      <p class="wg-meta">${[m.place, `${m.duration_min || 60} хв`, isPast ? '' : (m.remind_min ? `нагадати за ${remindLabel(m.remind_min)}` : 'без нагадування')].filter(Boolean).map(esc).join(' · ')}</p>
      ${m.agenda ? `<div class="wg-text"><b>Порядок денний.</b> ${esc(m.agenda)}</div>` : ''}
      ${m.summary ? `<div class="wg-text wg-summary"><b>Підсумок.</b> ${esc(m.summary)}</div>` : (isPast ? '<p class="wg-meta">Підсумку ще немає.</p>' : '')}
      <div class="wg-actions">
        ${link ? `<a class="wg-btn primary" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Приєднатися</a>` : ''}
        ${isPast ? '' : `<button type="button" class="wg-btn ghost" data-ics="${esc(m.id)}">У календар (.ics)</button>`}
        <button type="button" class="wg-btn ghost" data-edit="meeting:${esc(m.id)}">${isPast && !m.summary ? 'Записати підсумок' : 'Змінити'}</button>
      </div>
    </div>
  </article>`;
}
const remindLabel = (min) => (min >= 1440 ? `${min / 1440} доб.` : min >= 60 ? `${min / 60} год` : `${min} хв`);

function questionRow(q) {
  const d = q.due_date ? dayDiff(q.due_date) : null;
  const cls = q.status === 'done' ? 'done' : d === null ? '' : d < 0 ? 'bad' : d <= 2 ? 'warn' : '';
  return `<article class="wg-row wg-q ${cls}">
    <button type="button" class="wg-check" data-toggle="${esc(q.id)}" aria-label="${q.status === 'done' ? 'Повернути в роботу' : 'Позначити виконаним'}" aria-pressed="${q.status === 'done'}"></button>
    <div class="wg-row-b">
      <h3>${esc(q.title)}</h3>
      ${q.body ? `<div class="wg-text">${esc(q.body)}</div>` : ''}
      <p class="wg-meta">${q.due_date ? `<span class="wg-due">строк ${fmtDate(q.due_date)} · ${esc(relDay(q.due_date))}</span>` : 'без строку'} ${facChip(q.facility_id)}</p>
    </div>
    <button type="button" class="wg-btn ghost sm" data-edit="question:${esc(q.id)}">Змінити</button>
  </article>`;
}

function docRow(d) {
  const link = safeUrl(d.url);
  return `<article class="wg-row wg-doc">
    <div class="wg-doc-ic" aria-hidden="true">${esc(((d.title.match(/\.([A-Za-zА-Яа-я0-9]{2,5})$/) || [, 'док'])[1]).toUpperCase())}</div>
    <div class="wg-row-b">
      <h3>${esc(d.title)}</h3>
      ${d.body ? `<div class="wg-text">${esc(d.body)}</div>` : ''}
      <p class="wg-meta">${[fmtDate(d.item_date), d.author].filter(Boolean).map(esc).join(' · ')} ${facChip(d.facility_id)}</p>
    </div>
    <div class="wg-row-act">
      ${d.file_path ? `<button type="button" class="wg-btn primary sm" data-file="${esc(d.id)}">Завантажити</button>` : ''}
      ${link ? `<a class="wg-btn ghost sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Відкрити</a>` : ''}
      ${!d.file_path && !link ? '<span class="wg-meta">файл не додано</span>' : ''}
      <button type="button" class="wg-btn ghost sm" data-edit="doc:${esc(d.id)}">Змінити</button>
    </div>
  </article>`;
}

function feedList(notes) {
  let day = null;
  return notes.map((n) => {
    const sep = n.item_date !== day ? `<div class="wg-day">${fmtDate(n.item_date) || 'без дати'}</div>` : '';
    day = n.item_date;
    return `${sep}<article class="wg-row wg-note">
      <div class="wg-row-b">
        <h3>${n.author ? `<span class="wg-author">${esc(String(n.author).replace(/\.+$/, ''))}.</span> ` : ''}${esc(n.title)}</h3>
        ${n.body ? `<div class="wg-text">${esc(n.body)}</div>` : ''}
        ${n.facility_id ? `<p class="wg-meta">${facChip(n.facility_id)}</p>` : ''}
      </div>
      <button type="button" class="wg-btn ghost sm" data-edit="note:${esc(n.id)}">Змінити</button>
    </article>`;
  }).join('');
}

function facilityCard(f, full) {
  const dirs = directions(f);
  const m = f.meta || {};
  const rel = (k) => st.items.filter((i) => i.kind === k && i.facility_id === f.id);
  const q = encodeURIComponent(m.search || f.title);
  return `<article class="wg-card wg-fac${full ? ' full' : ''}">
    <div class="wg-card-b">
      <div class="wg-fac-top">
        <h3>${full ? esc(f.title) : `<button type="button" class="wg-link" data-fac="${esc(f.id)}">${esc(f.title)}</button>`}</h3>
        <span class="wg-status s-${esc(f.status || 'review')}">${esc(FAC_STATUS[f.status] || FAC_STATUS.review)}</span>
      </div>
      <p class="wg-meta">${[m.city, m.age, m.edrpou ? `ЄДРПОУ ${m.edrpou}` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      ${dirs.length ? `<ul class="wg-dirs">${dirs.map((d) => `<li class="d-${d.cls}"><span class="wg-dir-s">${d.label}</span><span class="wg-dir-n">${esc(d.name)}</span>${d.note ? `<span class="wg-dir-c">${esc(d.note)}</span>` : ''}</li>`).join('')}</ul>` : ''}
      ${f.body ? `<div class="wg-text${full ? '' : ' clamp'}">${esc(f.body)}</div>` : ''}
      <div class="wg-actions">
        ${full ? '' : `<button type="button" class="wg-btn primary sm" data-fac="${esc(f.id)}">Усе по закладу · ${rel('doc').length} док., ${rel('note').length} зап.</button>`}
        <a class="wg-btn ghost sm" href="../zoz-dogovr/index.html?q=${q}">Договори ПМГ</a>
        <a class="wg-btn ghost sm" href="../zoz-poshuk/index.html?q=${q}">Хто це лікує</a>
        <button type="button" class="wg-btn ghost sm" data-edit="facility:${esc(f.id)}">Змінити</button>
      </div>
    </div>
  </article>`;
}

function panelFacilityDetail(f) {
  const rel = (k) => st.items.filter((i) => i.kind === k && i.facility_id === f.id && matches(i));
  const qs = rel('question').sort((a, b) => (a.status === 'done') - (b.status === 'done'));
  const docs = rel('doc').sort(byDateDesc);
  const notes = rel('note').sort(byDateDesc);
  return `<button type="button" class="wg-btn ghost sm" data-back="1">← Усі заклади</button>
    ${facilityCard(f, true)}
    ${head('Питання і строки', 'question', '+ Питання')}${qs.length ? qs.map(questionRow).join('') : '<p class="wg-meta">Питань по закладу немає.</p>'}
    ${head('Документи', 'doc', '+ Документ')}${docs.length ? docs.map(docRow).join('') : '<p class="wg-meta">Документів по закладу немає.</p>'}
    ${head('Хроніка', 'note', '+ Запис')}${notes.length ? feedList(notes) : '<p class="wg-meta">Записів по закладу немає.</p>'}`;
}

function panel() {
  const f = st.facility && st.items.find((i) => i.id === st.facility);
  if (st.tab === 'facilities' && f) return panelFacilityDetail(f);
  if (st.tab === 'meetings') {
    const up = upcoming().filter(matches), ps = past().filter(matches);
    return head('Графік зустрічей', 'meeting', '+ Зустріч')
      + '<p class="wg-note-line">Нагадування з\'являється на будь-якій сторінці порталу в день зустрічі й за обраний час до початку. '
      + 'Щоб нагадав і телефон, додайте зустріч у календар кнопкою «У календар».</p>'
      + (up.length ? up.map((m) => meetingCard(m, false)).join('') : empty('Найближчих зустрічей немає.', 'meeting', '+ Запланувати зустріч'))
      + (ps.length ? '<h2 class="wg-sub">Минулі зустрічі</h2>' + ps.map((m) => meetingCard(m, true)).join('') : '');
  }
  if (st.tab === 'facilities') {
    const list = kind('facility').filter(matches).sort((a, b) => a.title.localeCompare(b.title, 'uk'));
    return head('Заклади на розгляді групи', 'facility', '+ Заклад')
      + (list.length ? `<div class="wg-grid">${list.map((x) => facilityCard(x, false)).join('')}</div>` : empty('Закладів ще немає.', 'facility', '+ Додати заклад'));
  }
  if (st.tab === 'docs') {
    const list = kind('doc').filter(matches).sort(byDateDesc);
    return head('Документи', 'doc', '+ Документ') + (list.length ? list.map(docRow).join('') : empty('Документів ще немає.', 'doc', '+ Додати документ'));
  }
  if (st.tab === 'feed') {
    const list = kind('note').filter(matches).sort(byDateDesc);
    return head('Хроніка обговорення', 'note', '+ Запис') + (list.length ? feedList(list) : empty('Записів ще немає.', 'note', '+ Додати запис'));
  }
  if (st.tab === 'questions') {
    const all = kind('question').filter(matches);
    const open = all.filter((q) => q.status !== 'done').sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
    const done = all.filter((q) => q.status === 'done').sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    return head('Питання і строки', 'question', '+ Питання')
      + (open.length ? open.map(questionRow).join('') : empty('Відкритих питань немає.', 'question', '+ Додати питання'))
      + (done.length ? `<details class="wg-done"><summary>Закриті (${done.length})</summary>${done.map(questionRow).join('')}</details>` : '');
  }
  // Огляд
  const up = upcoming().slice(0, 2);
  const oq = openQuestions().slice(0, 6);
  const facs = kind('facility').sort((a, b) => a.title.localeCompare(b.title, 'uk'));
  const notes = kind('note').sort(byDateDesc).slice(0, 6);
  const g = curGroup();
  return `${g.description ? `<p class="wg-lead">${esc(g.description)}</p>` : ''}
    <div class="wg-cols">
      <div>
        ${head('Найближчі зустрічі', 'meeting', '+ Зустріч')}
        ${up.length ? up.map((m) => meetingCard(m, false)).join('') : '<p class="wg-meta">Зустрічей не заплановано.</p>'}
        ${head('Що відкрито', 'question', '+ Питання')}
        ${oq.length ? oq.map(questionRow).join('') : '<p class="wg-meta">Відкритих питань немає.</p>'}
      </div>
      <div>
        ${head('Заклади', 'facility', '+ Заклад')}
        ${facs.length ? `<ul class="wg-fac-list">${facs.map((x) => `<li><button type="button" class="wg-link" data-fac="${esc(x.id)}">${esc(x.title)}</button><span class="wg-status s-${esc(x.status || 'review')}">${esc(FAC_STATUS[x.status] || FAC_STATUS.review)}</span></li>`).join('')}</ul>` : '<p class="wg-meta">Закладів ще немає.</p>'}
        ${head('Останнє в хроніці', 'note', '+ Запис')}
        ${notes.length ? feedList(notes) : '<p class="wg-meta">Записів ще немає.</p>'}
      </div>
    </div>`;
}

function render() {
  renderGroups();
  const g = curGroup();
  $('wgBody').hidden = !g;
  if (!g) return;
  renderGlance();
  renderTabs();
  $('wgPanel').innerHTML = panel();
}

/* ── Форми ── */
const facOptions = () => [['', '— не прив\'язано —'], ...kind('facility').sort((a, b) => a.title.localeCompare(b.title, 'uk')).map((f) => [f.id, f.title])];
const FORMS = {
  group: { table: 'wg_groups', title: ['Нова робоча група', 'Робоча група'], fields: () => [
    ['title', 'Назва групи', 'text', { required: true }],
    ['short', 'Коротка назва для вкладки', 'text', { hint: 'Наприклад: «Орфанні»' }],
    ['description', 'Про що група', 'textarea'],
    ['chat_name', 'Назва чату групи', 'text', { hint: 'Звідки ведеться хроніка' }],
  ] },
  meeting: { table: 'wg_meetings', title: ['Нова зустріч', 'Зустріч'], fields: () => [
    ['title', 'Тема зустрічі', 'text', { required: true }],
    ['starts_at', 'Дата й час початку', 'datetime-local', { required: true }],
    ['duration_min', 'Тривалість, хв', 'number', { def: 60 }],
    ['remind_min', 'Нагадати', 'select', { def: 30, options: [[0, 'не нагадувати'], [10, 'за 10 хв'], [30, 'за 30 хв'], [60, 'за годину'], [120, 'за 2 години'], [1440, 'за добу']] }],
    ['place', 'Де', 'text', { hint: 'Teams, Zoom, МОЗ, кімната…' }],
    ['link', 'Посилання на зустріч', 'url'],
    ['agenda', 'Порядок денний', 'textarea'],
    ['summary', 'Підсумок (після зустрічі)', 'textarea'],
  ] },
  facility: { table: 'wg_items', title: ['Новий заклад', 'Заклад'], fields: () => [
    ['title', 'Назва закладу', 'text', { required: true }],
    ['status', 'Стан розгляду', 'select', { def: 'review', options: Object.entries(FAC_STATUS) }],
    ['meta.city', 'Місто / область', 'text'],
    ['meta.age', 'Кого приймає', 'select', { def: '', options: [['', '—'], ['дорослі', 'дорослі'], ['діти', 'діти'], ['дорослі й діти', 'дорослі й діти']] }],
    ['meta.edrpou', 'ЄДРПОУ', 'text'],
    ['meta.search', 'Як шукати заклад у договорах ПМГ', 'text', { hint: 'Слова для пошуку в «Укладених договорах»; порожньо — назва' }],
    ['meta.directions', 'Напрями, по одному в рядку', 'textarea', { hint: 'Перед напрямом: «+ » підтримано, «? » спірно, «- » виключити. Після «|» — примітка.' }],
    ['body', 'Позиції учасників і примітки', 'textarea'],
  ] },
  doc: { table: 'wg_items', title: ['Новий документ', 'Документ'], fields: () => [
    ['title', 'Назва документа', 'text', { required: true }],
    ['item_date', 'Дата', 'date', { def: todayIso() }],
    ['facility_id', 'Заклад', 'select', { def: st.facility || '', options: facOptions() }],
    ['author', 'Хто надіслав', 'text'],
    ['file', 'Файл', 'file', { hint: 'До 50 МБ. Зберігається в закритому сховищі порталу.' }],
    ['url', 'Або посилання', 'url'],
    ['body', 'Про що документ', 'textarea'],
  ] },
  note: { table: 'wg_items', title: ['Новий запис хроніки', 'Запис хроніки'], fields: () => [
    ['item_date', 'Дата', 'date', { def: todayIso(), required: true }],
    ['author', 'Хто', 'text'],
    ['title', 'Суть одним реченням', 'text', { required: true }],
    ['body', 'Докладніше', 'textarea'],
    ['facility_id', 'Заклад', 'select', { def: st.facility || '', options: facOptions() }],
  ] },
  question: { table: 'wg_items', title: ['Нове питання', 'Питання'], fields: () => [
    ['title', 'Що треба зробити або з\'ясувати', 'text', { required: true }],
    ['due_date', 'Строк', 'date'],
    ['status', 'Стан', 'select', { def: 'open', options: [['open', 'відкрите'], ['done', 'закрите']] }],
    ['facility_id', 'Заклад', 'select', { def: st.facility || '', options: facOptions() }],
    ['body', 'Подробиці', 'textarea'],
  ] },
};
let form = null; // { kind, row }

function fieldValue(row, name, opt, type) {
  if (!row) return opt.def ?? '';
  const v = name.startsWith('meta.') ? (row.meta || {})[name.slice(5)] : row[name];
  if (type === 'datetime-local' && v) return localInput(v);
  return v ?? '';
}
function openForm(k, row) {
  const spec = FORMS[k];
  form = { kind: k, row: row || null };
  $('wgFormTitle').textContent = spec.title[row ? 1 : 0];
  $('wgFields').innerHTML = spec.fields().map(([name, label, type, opt = {}]) => {
    const id = 'wgF_' + name.replace('.', '_');
    const val = fieldValue(row, name, opt, type);
    const req = opt.required ? ' required' : '';
    let ctl;
    if (type === 'textarea') ctl = `<textarea id="${id}" name="${name}" rows="${name === 'body' || name === 'summary' ? 5 : 4}"${req}>${esc(val)}</textarea>`;
    else if (type === 'select') ctl = `<select id="${id}" name="${name}">${opt.options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    else if (type === 'file') ctl = `<input id="${id}" name="${name}" type="file">${row && row.file_path ? '<span class="wg-hint">Файл уже додано; новий його замінить.</span>' : ''}`;
    else ctl = `<input id="${id}" name="${name}" type="${type}" value="${esc(val)}"${req}${type === 'number' ? ' min="5" step="5"' : ''} autocomplete="off">`;
    return `<label class="wg-field${type === 'textarea' ? ' wide' : ''}" for="${id}"><span>${esc(label)}${opt.required ? ' *' : ''}</span>${ctl}${opt.hint ? `<span class="wg-hint">${esc(opt.hint)}</span>` : ''}</label>`;
  }).join('');
  $('wgFormErr').hidden = true;
  const del = $('wgFormDelete');
  del.hidden = !row;
  del.textContent = 'Видалити';
  del.dataset.armed = '';
  $('wgFormSave').disabled = false;
  $('wgDialog').showModal();
}

function formError(text) { $('wgFormErr').textContent = text; $('wgFormErr').hidden = false; }
function explain(e) {
  const msg = String((e && (e.message || e.error_description)) || e);
  if (/wg_|schema cache|does not exist|PGRST205|42P01/i.test(msg) && /wg_/.test(msg)) return 'Базу розділу ще не підключено: потрібно застосувати міграцію migration_2026-12-02_robochi_hrupy.sql.';
  if (/row-level security|violates|42501/i.test(msg)) return 'Розділ особистий: записувати сюди може лише власник порталу.';
  if (/Bucket not found/i.test(msg)) return 'Сховище файлів ще не створено (міграція не застосована). Додайте документ посиланням.';
  return 'Не вдалося зберегти: ' + msg;
}

async function submitForm(ev) {
  ev.preventDefault();
  const spec = FORMS[form.kind];
  const fd = new FormData($('wgForm'));
  const row = form.row ? { id: form.row.id } : {};
  const meta = { ...((form.row && form.row.meta) || {}) };
  let file = null, hasMeta = false;
  for (const [name, label, type, opt = {}] of spec.fields()) {
    let v = fd.get(name);
    if (type === 'file') { if (v && v.size) file = v; continue; }
    v = typeof v === 'string' ? v.trim() : v;
    if (opt.required && !v) return formError(`Заповніть поле «${label}».`);
    if (type === 'url' && v && !safeUrl(v)) return formError('Посилання має починатися з https://');
    if (type === 'datetime-local') v = v ? new Date(v).toISOString() : null;
    else if (type === 'number' || name === 'remind_min') v = Number(v) || 0;
    else if (type === 'date' || name === 'facility_id') v = v || null;
    if (name.startsWith('meta.')) { meta[name.slice(5)] = v; hasMeta = true; } else row[name] = v;
  }
  if (hasMeta) row.meta = meta;
  if (form.kind !== 'group') {
    row.group_id = st.gid;
    if (spec.table === 'wg_items') row.kind = form.kind;
  }
  if (form.kind === 'meeting' && row.duration_min < 5) row.duration_min = 60;
  $('wgFormSave').disabled = true;
  try {
    if (file) {
      const old = form.row && form.row.file_path;
      row.file_path = await db.upload(st.gid, file);
      if (old) db.unlink(old).catch(() => {});
    }
    const saved = await db.save(spec.table, row);
    if (form.kind === 'group') {
      const i = st.groups.findIndex((g) => g.id === saved.id);
      if (i >= 0) st.groups[i] = saved; else { st.groups.push(saved); await selectGroup(saved.id); }
    } else {
      const list = spec.table === 'wg_meetings' ? st.meetings : st.items;
      const i = list.findIndex((x) => x.id === saved.id);
      if (i >= 0) list[i] = saved; else list.push(saved);
      if (spec.table === 'wg_meetings') st.meetings.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    }
    $('wgDialog').close();
    render();
  } catch (e) {
    formError(explain(e));
    $('wgFormSave').disabled = false;
  }
}

async function deleteFromForm() {
  const del = $('wgFormDelete');
  if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Точно видалити?'; return; }
  const spec = FORMS[form.kind];
  try {
    await db.remove(spec.table, form.row.id);
    if (form.row.file_path) db.unlink(form.row.file_path).catch(() => {});
    if (form.kind === 'group') {
      st.groups = st.groups.filter((g) => g.id !== form.row.id);
      $('wgDialog').close();
      await selectGroup(st.groups[0] ? st.groups[0].id : null);
      return;
    }
    st.items = st.items.filter((x) => x.id !== form.row.id);
    st.meetings = st.meetings.filter((x) => x.id !== form.row.id);
    if (st.facility === form.row.id) st.facility = null;
    $('wgDialog').close();
    render();
  } catch (e) { formError(explain(e)); }
}

/* ── Дії ── */
function ics(m) {
  const z = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const t = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const start = new Date(m.starts_at);
  const end = new Date(start.getTime() + (m.duration_min || 60) * 6e4);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//rpe-pmg//robochi-hrupy//UK', 'BEGIN:VEVENT',
    `UID:${m.id}@rpe-pmg.org.ua`, `DTSTAMP:${z(new Date())}`, `DTSTART:${z(start)}`, `DTEND:${z(end)}`,
    `SUMMARY:${t(m.title)}`, `LOCATION:${t(m.place)}`, `DESCRIPTION:${t([m.agenda, safeUrl(m.link)].filter(Boolean).join('\n'))}`];
  if (m.remind_min) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${t(m.title)}`, `TRIGGER:-PT${m.remind_min}M`, 'END:VALARM');
  lines.push('END:VEVENT', 'END:VCALENDAR');
  saveBlob(new Blob([lines.join('\r\n')], { type: 'text/calendar' }), 'zustrich_' + meetingDay(m) + '.ics');
}
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function selectGroup(gid) {
  st.gid = gid;
  st.facility = null;
  st.items = [];
  st.meetings = [];
  if (gid) {
    try { localStorage.setItem('wg-group', gid); } catch (_) { /* приватний режим */ }
    setState('Завантаження…');
    try {
      const data = await db.load(gid);
      st.items = data.items;
      st.meetings = data.meetings;
      setState('');
    } catch (e) { setState(explain(e)); }
  } else setState('Груп ще немає. Створіть першу кнопкою «+ Нова група».');
  render();
}

document.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-group],[data-tab],[data-act],[data-new],[data-edit],[data-fac],[data-back],[data-toggle],[data-ics],[data-file]');
  if (!el) return;
  const d = el.dataset;
  if (d.group) return selectGroup(d.group);
  if (d.tab) { st.tab = d.tab; st.facility = null; return render(); }
  if (d.act) {
    const [what, arg] = d.act.split(':');
    if (what === 'new') return openForm(arg);
    st.tab = arg; st.facility = null; return render();
  }
  if (d.new) return openForm(d.new);
  if (d.edit) {
    const [k, id] = d.edit.split(':');
    const row = (k === 'meeting' ? st.meetings : st.items).find((x) => x.id === id);
    return row && openForm(k, row);
  }
  if (d.fac) { st.tab = 'facilities'; st.facility = d.fac; render(); return window.scrollTo({ top: $('wgTabs').getBoundingClientRect().top + window.scrollY - 12 }); }
  if (d.back) { st.facility = null; return render(); }
  if (d.ics) { const m = st.meetings.find((x) => x.id === d.ics); return m && ics(m); }
  if (d.toggle) {
    const q = st.items.find((x) => x.id === d.toggle);
    if (!q) return;
    try {
      const saved = await db.save('wg_items', { id: q.id, status: q.status === 'done' ? 'open' : 'done' });
      Object.assign(q, saved);
      render();
    } catch (e) { setState(explain(e)); }
    return;
  }
  if (d.file) {
    const doc = st.items.find((x) => x.id === d.file);
    if (!doc) return;
    el.disabled = true;
    try {
      const blob = await db.download(doc.file_path);
      const ext = (doc.file_path.match(/\.[A-Za-z0-9]+$/) || [''])[0];
      saveBlob(blob, /\.[A-Za-zА-Яа-я0-9]{2,5}$/.test(doc.title) ? doc.title : doc.title + ext);
    } catch (e) { setState('Не вдалося завантажити файл: ' + (e.message || e)); }
    el.disabled = false;
  }
});
$('wgSearch').addEventListener('input', (e) => { st.q = e.target.value.trim(); $('wgPanel').innerHTML = panel(); });
$('wgNewGroup').addEventListener('click', () => openForm('group'));
$('wgEditGroup').addEventListener('click', () => curGroup() && openForm('group', curGroup()));
$('wgForm').addEventListener('submit', submitForm);
$('wgFormCancel').addEventListener('click', () => $('wgDialog').close());
$('wgFormDelete').addEventListener('click', deleteFromForm);

async function init() {
  try {
    if (!DEMO) {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return setState('Увійдіть на портал, щоб відкрити розділ.');
      st.uid = session.user.id;
    }
    st.groups = await db.groups();
    let gid = null;
    try { gid = localStorage.getItem('wg-group'); } catch (_) { /* приватний режим */ }
    const want = new URLSearchParams(location.search).get('tab');
    if (want && TABS.some(([id]) => id === want)) st.tab = want;
    await selectGroup((st.groups.find((g) => g.id === gid) || st.groups[0] || {}).id || null);
  } catch (e) {
    setState(explain(e));
  }
}
init();
