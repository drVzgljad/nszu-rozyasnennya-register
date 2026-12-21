/**
 * Наради відділу в «Справах» (21.12.2026, «зроби список нарад у Справах»): згорнутий блок під чатом
 * відділу — наради із записом «🔴 Нарада» (таблиця dept_meetings, migration_2026-11-03i_meetings.sql).
 *
 * На кожну нараду: дата й час, тема, хто записував, учасники, стан ланцюжка
 * (запис → розшифровка → протокол) і те, що вже є:
 *   - протокол (поле protocol — пише Claude після протоколу .docx; markdown);
 *   - доручення (case_ids) — кнопки, що відкривають картки справ;
 *   - транскрипт (поле transcript — пише tools\narady_sync.py, migration_2026-12-21_meetings_transcript.sql;
 *     без міграції розділу немає, решта працює);
 *   - субтитри (елемент tracks { kind: 'captions' } — пише zviazok/meeting.js).
 * Розшифровку робить завдання Windows PMG_Narady_Sync (будні, кожні 30 хв), тож «чекає розшифровки» — недовго.
 * Доступ — RLS рядка: відділ ініціатора й сам ініціатор.
 * «🗑 Видалити» (21.12.2026): спершу звукові доріжки з кошика meetings, потім рядок
 * (migration_2026-12-21b_meetings_delete.sql; без неї база нічого не видаляє — сторінка так і скаже).
 * Файли, що вже лежать у вхідних (OneDrive), не чіпаємо.
 */

const LIMIT = 30;
const STATUS = {
  recording: ['🔴', 'йде запис'],
  uploaded: ['⏳', 'чекає розшифровки'],
  fetched: ['⏳', 'розшифровується'],
  transcribed: ['📝', 'розшифровано, протокол готується'],
  protocol: ['✅', 'протокол готовий'],
  failed: ['⚠', 'запис не збережено']
};
const COLS = 'id,title,room_label,started_by_name,started_at,ended_at,participants,tracks,status,protocol,case_ids,note';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = (t) => new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
const ddmm = (t) => new Date(t).toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric' });
const hms = (ms) => { const s = Math.floor((ms || 0) / 1000); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':'); };

const st = {
  root: null, open: false, sb: null, dept: () => '', openCase: () => {}, caseTitle: () => '', toast: () => {},
  rows: [], hasTranscript: true, loaded: false, busy: false, demo: false, error: ''
};

/** Простий markdown протоколу й транскрипту: заголовки, жирний, курсив, списки, розділювачі. Спершу екрануємо. */
function md(text) {
  const inline = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])_(.+?)_(?=[\s.,;:)!?]|$)/g, '$1<i>$2</i>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { close(); out.push(`<h${Math.min(6, m[1].length + 3)}>${inline(m[2])}</h${Math.min(6, m[1].length + 3)}>`); continue; }
    if (/^-{3,}$/.test(line)) { close(); out.push('<hr>'); continue; }
    if ((m = line.match(/^\s*[-*]\s+(.*)$/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
    close();
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  close();
  return out.join('');
}

function captions(r) {
  const c = (r.tracks || []).find((t) => t && t.kind === 'captions');
  return c?.lines || [];
}
const audioCount = (r) => (r.tracks || []).filter((t) => t && t.path).length;

function itemHTML(r) {
  const [ico, label] = STATUS[r.status] || ['', r.status || ''];
  const caps = captions(r);
  const people = (r.participants || []).map((p) => p.name).filter(Boolean);
  const cases = r.case_ids || [];
  const when = `${ddmm(r.started_at)}, ${hhmm(r.started_at)}${r.ended_at ? '–' + hhmm(r.ended_at) : ''}`;
  const parts = [];
  if (r.protocol) parts.push(`<details class="spm-part" open><summary>📄 Протокол</summary><div class="spm-md">${md(r.protocol)}</div></details>`);
  if (cases.length) {
    parts.push(`<div class="spm-cases"><b>Доручення:</b> ${cases.map((id) => {
      const t = st.caseTitle(id);
      return `<button type="button" class="spm-case" data-case="${esc(id)}" title="${t ? 'Відкрити картку' : 'Картки немає серед справ цього відділу (інший відділ чи закрита)'}">${esc(t || 'картка ' + id.slice(0, 8))}</button>`;
    }).join(' ')}</div>`);
  }
  if (r.transcript) parts.push(`<details class="spm-part"><summary>🗒 Транскрипт (розшифровка запису)</summary><div class="spm-md">${md(r.transcript)}</div></details>`);
  if (caps.length) {
    parts.push(`<details class="spm-part"><summary>💬 Субтитри · ${caps.length}</summary><div class="spm-md">${
      caps.slice().sort((a, b) => (a.offset_ms || 0) - (b.offset_ms || 0))
        .map((c) => `<p><b>[${hms(c.offset_ms)}] ${esc(c.name || 'Учасник')}:</b> ${esc(c.text)}</p>`).join('')}</div></details>`);
  }
  if (!parts.length) {
    parts.push(`<p class="spm-wait">${r.status === 'failed' ? esc(r.note || 'Запис не збережено.')
      : r.status === 'recording' ? 'Нарада ще триває.'
        : 'Транскрипт і протокол з\'являться тут, щойно запис розшифрують (щопівгодини в робочі дні).'}</p>`);
  } else if (r.status !== 'protocol' && r.status !== 'failed') {
    parts.push('<p class="spm-wait">Протокол з\'явиться тут, щойно його підготують.</p>');
  }
  return `<li class="spm-item">
    <details>
      <summary>
        <span class="spm-when">${esc(when)}</span>
        <span class="spm-title">${esc(r.title || r.room_label || 'Нарада')}</span>
        <span class="spm-status is-${esc(r.status)}" title="${esc(label)}">${ico} ${esc(label)}</span>
      </summary>
      <p class="spm-meta">Записував(-ла): ${esc(r.started_by_name || '—')}${people.length ? ` · учасники: ${esc(people.join(', '))}` : ''}${
        audioCount(r) ? ` · доріжок: ${audioCount(r)}` : ''}${r.room_label && r.title ? ` · ${esc(r.room_label)}` : ''}
        <button type="button" class="spm-del" data-del="${esc(r.id)}" title="Видалити нараду: запис, транскрипт, протокол і субтитри на порталі. Картки доручень лишаються">🗑 Видалити</button></p>
      ${parts.join('')}
    </details>
  </li>`;
}

function render() {
  if (!st.root) return;
  const open = st.open;   // зі стану, а не з DOM: новий <details open> сам шле toggle (див. initMeetings)
  const keep = new Set([...st.root.querySelectorAll('.spm-item > details[open]')].map((d) => d.dataset.id));
  const fresh = st.rows.filter((r) => r.status === 'protocol' && Date.now() - new Date(r.ended_at || r.started_at) < 7 * 864e5).length;
  const body = st.error ? `<p class="spm-wait">${esc(st.error)}</p>`
    : !st.loaded ? '<p class="spm-wait">Завантаження…</p>'
      : !st.rows.length ? '<p class="spm-wait">Нарад із записом ще не було. Почати — кнопкою «🔴 Нарада» в голосовій кімнаті.</p>'
        : `<ul class="spm-list">${st.rows.map(itemHTML).join('')}</ul>`;
  st.root.innerHTML = `<details${open ? ' open' : ''}>
    <summary class="spm-head"><span class="spm-h">🗒 Наради із записом</span>${st.loaded && st.rows.length ? `<span class="spm-n">${st.rows.length}</span>` : ''}${
      fresh ? `<span class="spm-new" title="Протоколи за останній тиждень">✅ ${fresh}</span>` : ''}<span class="spm-hint">протоколи, доручення, транскрипти</span></summary>
    <div class="spm-body">${body}</div>
  </details>`;
  st.root.querySelectorAll('.spm-item > details').forEach((d, i) => {
    d.dataset.id = st.rows[i]?.id || '';
    if (keep.has(d.dataset.id)) d.open = true;
  });
  st.root.hidden = false;
}

async function load() {
  if (st.demo || st.busy || !st.sb) return;
  const dept = st.dept();
  if (!dept) { st.root.hidden = true; return; }
  st.busy = true;
  try {
    const q = (cols) => st.sb.from('dept_meetings').select(cols).eq('department', dept).order('started_at', { ascending: false }).limit(LIMIT);
    let res = await q(st.hasTranscript ? COLS + ',transcript' : COLS);
    if (res.error && st.hasTranscript && /transcript/i.test(res.error.message || '')) {
      st.hasTranscript = false;                 // міграцію 21.12 ще не застосовано — без транскрипту
      res = await q(COLS);
    }
    if (res.error) {
      st.error = /dept_meetings|relation|schema cache/i.test(res.error.message || '') ? 'Наради ще не ввімкнено в базі.' : 'Не вдалося завантажити наради: ' + res.error.message;
    } else {
      st.error = '';
      st.rows = res.data || [];
    }
    st.loaded = true;
    render();
  } finally {
    st.busy = false;
  }
}

/** Видалити нараду: доріжки з кошика, потім рядок. Незворотно — спершу питаємо. */
async function remove(id) {
  const r = st.rows.find((x) => x.id === id);
  if (!r) return;
  const what = `${r.title || r.room_label || 'Нарада'} (${ddmm(r.started_at)}, ${hhmm(r.started_at)})`;
  if (!confirm(`Видалити нараду «${what}»?\n\nЗ порталу зникнуть запис, транскрипт, субтитри й протокол. Відновити не можна.\nКартки доручень у «Справах» лишаються.`)) return;
  if (st.demo) {
    st.rows = st.rows.filter((x) => x.id !== id);
    render();
    return st.toast('🗑 Нараду видалено (демо: у базі нічого не змінено)');
  }
  const paths = (r.tracks || []).filter((t) => t && t.path).map((t) => t.path);
  if (paths.length) {
    // Доріжок уже може не бути (скрипт прибирає їх після розшифровки) — це не помилка
    try { await st.sb.storage.from('meetings').remove(paths); } catch (_) { /* немає — і добре */ }
  }
  const { data, error } = await st.sb.from('dept_meetings').delete().eq('id', id).select('id');
  if (error) return st.toast('Нараду не видалено: ' + error.message, true);
  if (!data?.length) {
    return st.toast('Нараду не видалено: база ще не дозволяє видаляти наради (потрібна міграція migration_2026-12-21b_meetings_delete.sql) або у вас немає прав на цю нараду.', true);
  }
  st.rows = st.rows.filter((x) => x.id !== id);
  render();
  st.toast('🗑 Нараду видалено з порталу');
}

/** opts: { sb, dept: () => відділ, openCase(id), caseTitle(id) → назва або '', toast } або { demo: true, rows }. */
export function initMeetings(opts) {
  st.root = document.getElementById('spMeet');
  if (!st.root) return;
  Object.assign(st, opts);
  st.root.addEventListener('click', (e) => {
    const del = e.target.closest('button[data-del]');
    if (del) { e.preventDefault(); remove(del.dataset.del); return; }
    const b = e.target.closest('button[data-case]');
    if (!b) return;
    e.preventDefault();
    if (st.caseTitle(b.dataset.case)) st.openCase(b.dataset.case);
    else st.toast('Цієї картки немає серед справ відділу (можливо, вона в іншому відділі чи закрита)', true);
  });
  // Розгорнули блок — свіжий стан (розшифровка й протокол з'являються, поки сторінка відкрита)
  // Перемальований <details open> теж шле toggle — тому вантажимо лише при переході «згорнуто → розгорнуто»,
  // інакше load → render → toggle → load без кінця (21.12.2026: блок не закривався, записи не відкривалися)
  st.root.addEventListener('toggle', (e) => {
    if (e.target !== st.root.firstElementChild) return;
    const was = st.open;
    st.open = e.target.open;
    if (st.open && !was) load();
  }, true);
  if (st.demo) { st.loaded = true; st.rows = opts.rows || []; render(); return; }
  render();
  load();
  setInterval(() => { if (!document.hidden && st.open) load(); }, 120e3);
}

/** Інший відділ у перемикачі «Справ». */
export function setMeetingsDept() {
  st.rows = [];
  st.loaded = false;
  render();
  load();
}
