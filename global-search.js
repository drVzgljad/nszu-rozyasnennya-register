// Глобальний пошук «одне вікно» (Ctrl+K).
// Ліниво імпортується з auth-v2.js при першому виклику; індекс data/search_global.json
// генерує tools/build_global_search.py (запускати після оновлення документів/договорів).
//
// З 20.11.2026 — три шари відповіді:
//   1. швидкий перехід: запит схожий на код (M51.1, 40303-00, A67001, 718-7, P37, 46201, «ДСГ I10»,
//      «пакет 3») — перший рядок веде в Кодер, Кадри чи Обладнання, де цей код розкривається;
//   2. індекс порталу: спершу збіг за підрядком, далі те, що знаходить спільний пошук
//      (pmg-code-search.js): слова в іншому відмінку чи порядку, побутові назви зі словника;
//   3. для слів — три двері в довідники, які шукають за словами самі.

let indexPromise = null;
let overlay = null;
let state = { entries: [], blobs: [], results: [], selected: 0, prefix: './' };

const GROUPS = [
  { type: 9, label: 'Швидкий перехід за кодом', icon: '⚡' },
  { type: 1, label: 'Пакети ПМГ-2026', icon: '📦' },
  { type: 2, label: 'Постанова 1808', icon: '📜' },
  { type: 8, label: 'Нормативна база', icon: '⚖️' },
  { type: 4, label: 'Класифікатор НК 025', icon: '🩺' },
  { type: 5, label: 'Класифікатор НК 026', icon: '🔬' },
  { type: 6, label: 'Таблиця співставлення', icon: '🔗' },
  { type: 7, label: 'Спеціальності та посади', icon: '🪪' },
  { type: 11, label: 'Стандарти та настанови ДЕЦ МОЗ', icon: '🏥' },
  { type: 0, label: "Роз'яснення НСЗУ", icon: '📄' },
  { type: 3, label: 'Договори ЗОЗ', icon: '🏥' },
  { type: 10, label: 'Шукати в довідниках', icon: '🧭' },
];
const GROUP_ORDER = { 1: 0, 2: 1, 8: 2, 6: 3, 4: 4, 5: 5, 7: 6, 11: 7, 0: 8, 3: 9 };
const PER_GROUP = 7;

function buildUrl(entry, prefix) {
  const [type, , , , link] = entry;
  switch (type) {
    case 0: return `${prefix}rozjasnennya.html?q=${encodeURIComponent(link)}`;
    case 1: return `${prefix}passport/index.html?package=${encodeURIComponent(link)}`;
    case 2: return `${prefix}postanova/index.html?node=${encodeURIComponent(link)}`;
    case 3: return `${prefix}zoz-dogovr/index.html?q=${encodeURIComponent(link)}`;
    case 4: return `${prefix}classifiers/index.html?code=${encodeURIComponent(link)}`;
    case 5: return `${prefix}classifiers/nk026.html?code=${encodeURIComponent(link)}`;
    case 6: return `${prefix}mapping/index.html?service=${encodeURIComponent(link)}`;
    // Реєстр у link закодовано першою літерою id: S… — спеціальність
    // Додатка 7, P… — посада за наказом МОЗ № 1065.
    case 7: return `${prefix}classifiers/specialnosti.html?reg=${
      link.startsWith('P') ? 'p' : 's'}&id=${encodeURIComponent(link)}`;
    // Акт «Нормативної бази»: link — ключ акта, адреса — якір читалки
    case 8: return `${prefix}regulatory/index.html#doc/${encodeURIComponent(link)}`;
    // Швидкий перехід і двері в довідники: link — готова адреса від кореня порталу
    case 9: case 10: return `${prefix}${link}`;
    // Категорія реєстру ДЕЦ: link — назва категорії
    case 11: return `${prefix}dec/index.html?category=${encodeURIComponent(link)}`;
  }
}

function normalize(s) {
  return s.toLowerCase().replace(/[ʼ’`]/g, "'").replace(/\s+/g, ' ').trim();
}

function loadIndex(prefix) {
  if (!indexPromise) {
    indexPromise = fetch(`${prefix}data/search_global.json`)
      .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(data => {
        state.entries = data.entries;
        state.blobs = data.entries.map(e => normalize(`${e[1]} ${e[2]} ${e[3]}`));
      })
      .catch(err => { indexPromise = null; throw err; });
  }
  return indexPromise;
}

// ── Спільні модулі пошуку порталу ──────────────────────────────────────
// pmg-search-norm.js і pmg-code-search.js дають Ctrl+K те саме, що мають Кодер і довідники:
// слова в будь-якому відмінку й порядку та словник побутових назв. Вантажаться разом з індексом;
// якщо не завантажились — пошук працює по-старому, за підрядком.
let sharedPromise = null;
const W = typeof window !== 'undefined' ? window : globalThis;

// Вимоги наступного року (pmg-next-year.js): на «пакет 9» Ctrl+K додає рядок «вимоги на 2027 рік».
// Якщо модуль не завантажився, рядка просто немає.
let nextData = null, nextPromise = null;
function loadNext(prefix) {
  if (nextPromise) return nextPromise;
  const ready = W.PMG_NEXT ? Promise.resolve() : new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = prefix + 'pmg-next-year.js?v=20261209a'; s.onload = resolve; s.onerror = resolve;
    document.head.appendChild(s);
  });
  nextPromise = ready.then(() => (W.PMG_NEXT ? W.PMG_NEXT.load() : null)).then((data) => { nextData = data; }).catch(() => {});
  return nextPromise;
}

// Етапи погодження ПМГ наступного року (з 14.12.2026): «погодження 2027», «етапи погодження» →
// схема у вкладці навігатора пакетів. Рік і чи є схема — PMG_YEAR.nextWith('approval'), те саме
// правило, що й пункт меню в auth-v2.js; немає набору — немає й переходу.
let approvalYear = null, approvalPromise = null;
function loadApproval(prefix) {
  if (approvalPromise) return approvalPromise;
  const ready = W.PMG_YEAR ? Promise.resolve() : new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = prefix + 'pmg-year.js?v=20261214b'; s.onload = resolve; s.onerror = resolve;
    document.head.appendChild(s);
  });
  approvalPromise = ready.then(() => (W.PMG_YEAR && W.PMG_YEAR.nextWith ? W.PMG_YEAR.nextWith('approval') : null))
    .then((year) => { approvalYear = year; }).catch(() => {});
  return approvalPromise;
}
// «погодж…» разом із роком, «етап», «МОЗ», «пакет», «ПМГ», «специфікац» — або саме слово «погодження»
const RE_APPROVAL = /погодж/i;
const RE_APPROVAL_CTX = /^погодження$|20\d{2}|етап|моз|пакет|пмг|специфікац|умов\S* закупівлі/i;

function loadShared(prefix) {
  if (W.PMG_FIND) return Promise.resolve(W.PMG_FIND.ready()).catch(() => {});
  if (!sharedPromise) {
    const add = (src) => new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = prefix + src; s.onload = resolve; s.onerror = resolve;
      document.head.appendChild(s);
    });
    sharedPromise = add('pmg-search-norm.js?v=20261127a')
      .then(() => add('pmg-code-search.js?v=20261130a'))
      .then(() => (W.PMG_FIND ? W.PMG_FIND.ready() : null))
      .catch(() => {});
  }
  return sharedPromise;
}

const codeNorm = (s) => (W.PMG_SEARCH ? W.PMG_SEARCH.code(s) : String(s).toUpperCase().replace(/\s+/g, ''));
const RE_ICD = /^[A-Z]\d{2}(\.\d{1,2})?$/;
const RE_ACHI = /^\d{5}-\d{2}$/;

/** Запит схожий на код — перший рядок веде одразу туди, де цей код розкривається.
 *  Індекс Ctrl+K кодів нижче рубрики не тримає (це ще 30 тисяч рядків), та й не мусить:
 *  за виглядом коду видно, куди з ним іти. Рядок: [9, заголовок, підпис, '', адреса]. */
// Дефіси-двійники («‑» з docx, «–», «−») → «-», щоб скопійований код упізнавався (як PMG_SEARCH.dash).
const dashNorm = (s) => String(s || '').replace(/[‐-―−﹘﹣－]/g, '-');

export function quickJumps(query) {
  const text = dashNorm(query).trim();
  if (text.length < 2) return [];
  const out = [];
  const go = (page, q, title, sub) => out.push([9, title, sub, '', `${page}?q=${encodeURIComponent(q)}`]);
  const koder = (q, title, sub) => go('koduvannia/koder.html', q, title, sub);
  let m;
  if (approvalYear && RE_APPROVAL.test(text) && RE_APPROVAL_CTX.test(text)) {
    out.push([9, `Етапи погодження ПМГ-${approvalYear}: пакети та постанова`,
      'Навігатор пакетів · кожен пакет за етапами: подання НСЗУ, зауваження й погодження МОЗ, вимоги на сайті НСЗУ', '',
      `pakety/index.html?year=${approvalYear}&section=_approval`]);
    return out;
  }
  if ((m = text.match(/^(?:дсг|drg)\s*[:·]?\s*(\S+)$/i))) {
    koder('ДСГ ' + codeNorm(m[1]), `ДСГ ${codeNorm(m[1])}: вага, склад групи і сума`, 'Кодер');
    return out;
  }
  if ((m = text.match(/^одк\s*[:·]?\s*(\d{1,2}\s*-?\s*[a-zа-я]?)$/i))) {
    koder('ОДК ' + m[1], `ОДК ${m[1]}: діагнози і групи`, 'Кодер');
    return out;
  }
  // «пакет 9 2027» — вимоги саме цього року в навігаторі пакетів (рік без набору вимог навігатор
  // сам зводить до чинного)
  if ((m = text.match(/^пакет\s*№?\s*(\d{1,2})\s*[,·]?\s+(20\d{2})(?:\s*р(?:ік|оку|\.)?)?$/i))) {
    out.push([9, `Пакет ${m[1]}: вимоги на ${m[2]} рік`, 'Навігатор пакетів · специфікація, умови закупівлі, зміни проти чинного року', '',
      `pakety/index.html?year=${m[2]}&package=${m[1]}`]);
    return out;
  }
  if ((m = text.match(/^пакет\s*№?\s*(\d{1,2})$/i))) {
    go('classifiers/kadry.html', 'пакет ' + m[1], `Пакет ${m[1]}: кадрові вимоги`, 'Кадри · вимога → спеціальність → посада → код');
    go('classifiers/obladnannia.html', 'пакет ' + m[1], `Пакет ${m[1]}: обладнання за специфікацією`, 'Обладнання');
    koder('пакет ' + m[1], `Пакет ${m[1]}: послуги Таблиці співставлення`, 'Кодер');
    // пов'язані документи пакета — окремі пункти навігатора пакетів (з 04.12.2026)
    const nav = (sec, title, sub) => out.push([9, title, sub, '', `pakety/index.html?package=${m[1]}&section=${sec}`]);
    nav('_reg', `Пакет ${m[1]}: регламентні документи`, 'Навігатор пакетів · закони, постанови й накази, на які спирається пакет');
    nav('_dec', `Пакет ${m[1]}: клінічні стандарти та настанови`, 'Навігатор пакетів · ДЕЦ МОЗ');
    nav('_rel', `Пакет ${m[1]}: пов'язані роз'яснення`, 'Навігатор пакетів · листи НСЗУ');
    const next = nextData && W.PMG_NEXT ? W.PMG_NEXT.pkg(nextData, m[1]) : { state: 'none' };
    if (next.state === 'present') {
      out.push([9, `Пакет ${m[1]}: вимоги на ${nextData.to} рік`, `Навігатор пакетів · оприлюднено НСЗУ · ${next.text || 'текст без змін'}`, '',
        `pakety/index.html?year=${nextData.to}&package=${m[1]}`]);
    } else if (next.state === 'absent') {
      out.push([9, `Пакет ${m[1]}: у вимогах на ${nextData.to} рік його немає`, `Навігатор пакетів · ${next.note}`, '',
        `pakety/index.html?year=${nextData.to}&package=${next.into || 'absent-' + m[1]}${next.into && next.left_out ? '&section=_left' : ''}`]);
    }
    return out;
  }
  if ((m = text.match(/^(?:ліки|мнн|реімбурсація)\s*[:·]?\s*(.{2,60})$/i))) {
    koder('ліки ' + m[1], `${m[1]}: чи реімбурсується за «Доступними ліками»`, 'Кодер · МНН, група й форма за пунктом 194 Порядку');
    return out;
  }
  // Перелік медичного обладнання для ЕСОЗ (наказ МОЗ № 697) і проєкт його нової редакції
  if (/^(?:(?:наказ|перелік|про(?:є|е)кт)\s*(?:моз\s*)?(?:№\s*)?)?697$|^перелік\s+(?:медичного\s+)?обладнання$/i.test(text)) {
    out.push([9, 'Перелік медичного обладнання (наказ МОЗ № 697) і проєкт нової редакції',
      'Обладнання · що заклад вносить до Реєстру в ЕСОЗ, чинні типи й нові позиції проєкту', '', 'classifiers/obladnannia.html?list=697']);
    return out;
  }
  if ((m = text.match(/^табель\s*№?\s*(\d{2,4})$/i))) {
    go('classifiers/obladnannia.html', 'табель ' + m[1], `Табель, наказ МОЗ № ${m[1]}: вимоги пакетів із відповідником`, 'Обладнання');
    return out;
  }
  const parts = text.split(/[\s,;]+/).filter(Boolean).map(codeNorm);
  if (parts.length > 1) {
    if (parts.every((c) => RE_ICD.test(c) || RE_ACHI.test(c))) {
      koder(parts.join(' '), `${parts.join(' ')}: група і сума випадку`, 'Кодер · діагноз і втручання разом');
    }
    return out;
  }
  const c = parts[0] || '';
  if (RE_ICD.test(c)) {
    koder(c, `${c} — діагноз: ОДК, групи, послуги, сума`, 'Кодер · НК 025');
    go('dec/index.html', c, `${c} — стандарти й настанови ДЕЦ`, 'ДЕЦ МОЗ · документи, у яких є ця рубрика МКХ-10');
  }
  if (RE_ACHI.test(c)) koder(c, `${c} — втручання: групи, послуги, пакети`, 'Кодер · НК 026');
  if (/^\d{1,7}-\d$/.test(c)) koder(c, `${c} — лабораторний код LOINC`, 'Кодер · послуги пакета 9, для яких він потрібен');
  if (/^[A-Z]\d{5}$/.test(c)) koder(c, `${c} — код послуги ЕСОЗ`, 'Кодер · як послугу обліковують у пакеті 9');
  if (/^P\d{1,3}$/.test(c)) go('classifiers/kadry.html', c, `${c} — код посади НСЗУ`, 'Кадри · ланцюжок до спеціальності й характеристики');
  if (/^\d{5}$/.test(c)) go('classifiers/obladnannia.html', c, `${c} — код НК 024`, 'Обладнання · вимоги пакетів, що ведуть до цього коду');
  if (/^[A-Z](\d{2}){2,5}$/.test(c)) go('classifiers/obladnannia.html', c, `${c} — код НК 031`, 'Обладнання · вимоги пакетів, що ведуть до цього коду');
  return out;
}

/** Слова — крім знайденого в індексі, три двері в довідники з власним пошуком за словами.
 *  Рядок: [10, заголовок, підпис, '', адреса]. */
export function wordJumps(query) {
  const text = String(query || '').trim();
  if (text.length < 3 || quickJumps(text).length) return [];
  const q = encodeURIComponent(text);
  return [
    [10, `«${text}» у Кодері`, 'діагнози, втручання, групи, послуги ЕСОЗ, лабораторні коди', '', `koduvannia/koder.html?q=${q}`],
    [10, `«${text}» у Кадрах`, 'посади, спеціальності, коди посад', '', `classifiers/kadry.html?q=${q}`],
    [10, `«${text}» в Обладнанні`, 'вироби з вимог пакетів, НК 024, НК 031, табелі', '', `classifiers/obladnannia.html?q=${q}`],
    [10, `«${text}» у стандартах ДЕЦ`, 'стандарти медичної допомоги, клінічні настанови, протоколи', '', `dec/index.html?q=${q}`],
    // назва ліків — одне-два слова; торговельну назву переводить на МНН словник (сфера «liky»)
    ...(text.split(/\s+/).length <= 2
      ? [[10, `«${text}» у «Доступних ліках»`, 'чи реімбурсується, група й форма за пунктом 194 Порядку', '', `koduvannia/koder.html?q=${encodeURIComponent('ліки ' + text)}`]]
      : []),
  ];
}

const entryText = (e) => e._t || (e._t = W.PMG_SEARCH.text(`${e[1]} ${e[2]} ${e[3]}`));

function search(query) {
  const q = normalize(dashNorm(query));
  if (q.length < 2) return [];
  const tokens = q.split(' ');
  const scored = [];
  for (let i = 0; i < state.entries.length; i++) {
    const blob = state.blobs[i];
    let ok = true;
    for (const t of tokens) {
      if (!blob.includes(t)) { ok = false; break; }
    }
    if (!ok) continue;
    const entry = state.entries[i];
    const title = normalize(entry[1]);
    let score = 0;
    if (title.startsWith(q)) score += 4;
    else if (title.includes(q)) score += 2;
    for (const t of tokens) if (title.includes(t)) score += 1;
    scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || GROUP_ORDER[a.entry[0]] - GROUP_ORDER[b.entry[0]]);
  // Спільний пошук порталу: те, чого підрядок не знайшов, — інший відмінок, порядок слів, словник.
  // Чотири сфери словника: коди, кадри, обладнання, ДЕЦ. Ці рядки йдуть після точних збігів.
  if (W.PMG_FIND && W.PMG_SEARCH) {
    const have = new Set(scored.map((s) => s.entry));
    for (const scope of ['', 'kadry', 'equipment', 'dec']) {
      for (const e of W.PMG_FIND.extra(state.entries, query, have, { text: entryText, scope }).items) {
        have.add(e);
        scored.push({ entry: e, score: -1 });
      }
    }
  }
  // Групуємо: не більше PER_GROUP на тип, зберігаючи порядок груп
  const byType = new Map();
  for (const s of scored) {
    const t = s.entry[0];
    if (!byType.has(t)) byType.set(t, []);
    if (byType.get(t).length < PER_GROUP) byType.get(t).push(s.entry);
  }
  const flat = [];
  for (const g of GROUPS) {
    for (const e of (byType.get(g.type) || [])) flat.push(e);
  }
  return quickJumps(query).concat(flat, wordJumps(query));
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function highlight(text, query) {
  const safe = escapeHtml(text);
  const tokens = normalize(query).split(' ').filter(t => t.length > 1);
  if (!tokens.length) return safe;
  try {
    const pattern = tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "[ʼ’`']")).join('|');
    return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark>$1</mark>');
  } catch { return safe; }
}

function render() {
  const list = overlay.querySelector('.gs-results');
  const query = overlay.querySelector('.gs-input').value;
  if (!state.results.length) {
    list.innerHTML = normalize(query).length < 2
      ? `<div class="gs-empty">Почніть вводити: назву пакета, тему роз'яснення, главу постанови, назву чи ЄДРПОУ закладу —
           або код: M51.1, 40303-00, A67001, P37, «ДСГ I10», «пакет 3»…</div>`
      : `<div class="gs-empty">Нічого не знайдено за запитом «${escapeHtml(query)}»</div>`;
    return;
  }
  let html = '';
  let lastType = null;
  state.results.forEach((entry, i) => {
    const [type, title, sub] = entry;
    if (type !== lastType) {
      const g = GROUPS.find(g => g.type === type);
      html += `<div class="gs-group">${g.icon} ${g.label}</div>`;
      lastType = type;
    }
    html += `
      <a class="gs-item${i === state.selected ? ' selected' : ''}" data-i="${i}" href="${buildUrl(entry, state.prefix)}">
        <span class="gs-item-title">${highlight(title, query)}</span>
        ${sub ? `<span class="gs-item-sub">${escapeHtml(sub)}</span>` : ''}
      </a>`;
  });
  list.innerHTML = html;
  const sel = list.querySelector('.gs-item.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function navigate() {
  const entry = state.results[state.selected];
  if (entry) window.location.href = buildUrl(entry, state.prefix);
}

const STYLES = `
.gs-overlay { position: fixed; inset: 0; z-index: 12000; background: rgba(15, 23, 42, 0.45); backdrop-filter: blur(3px); display: flex; align-items: flex-start; justify-content: center; padding: 10vh 16px 16px; }
.gs-box { width: 100%; max-width: 640px; background: #fff; border-radius: 14px; box-shadow: 0 24px 64px rgba(2, 6, 23, 0.35); overflow: hidden; display: flex; flex-direction: column; max-height: 72vh; }
.gs-input-row { display: flex; align-items: center; gap: 10px; padding: 14px 16px; border-bottom: 1px solid #e2e8f0; }
.gs-input-row .gs-icon { font-size: 18px; opacity: 0.6; }
.gs-input { flex: 1; border: 0; outline: 0; font-size: 16px; background: transparent; color: #0f172a; }
.gs-kbd { font: 600 11px/1 system-ui, sans-serif; color: #64748b; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 5px; padding: 3px 6px; }
.gs-results { overflow-y: auto; padding: 6px 0 10px; }
.gs-group { font: 700 11px/1 system-ui, sans-serif; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; padding: 12px 16px 6px; }
.gs-item { display: block; padding: 8px 16px; text-decoration: none; cursor: pointer; }
.gs-item.selected, .gs-item:hover { background: #eff6ff; }
.gs-item-title { display: block; font-size: 14px; font-weight: 600; color: #0f172a; }
.gs-item-title mark { background: #fde68a; color: inherit; border-radius: 3px; padding: 0 1px; }
.gs-item-sub { display: block; font-size: 12px; color: #64748b; margin-top: 1px; }
.gs-empty { padding: 28px 20px; text-align: center; font-size: 13.5px; color: #64748b; }
.gs-footer { display: flex; gap: 14px; padding: 9px 16px; border-top: 1px solid #e2e8f0; font-size: 11.5px; color: #64748b; }
.gs-footer b { font-weight: 600; color: #475569; }
html.dark-theme .gs-box { background: #1e293b; }
html.dark-theme .gs-input { color: #f1f5f9; }
html.dark-theme .gs-input-row, html.dark-theme .gs-footer { border-color: #334155; }
html.dark-theme .gs-kbd { background: #334155; border-color: #475569; color: #cbd5e1; }
html.dark-theme .gs-item.selected, html.dark-theme .gs-item:hover { background: #334155; }
html.dark-theme .gs-item-title { color: #f1f5f9; }
html.dark-theme .gs-item-title mark { background: #a16207; }
html.dark-theme .gs-group, html.dark-theme .gs-item-sub, html.dark-theme .gs-empty { color: #94a3b8; }
@media (max-width: 768px) {
  /* На телефоні палітра стає повноекранною — зручніше з клавіатурою */
  .gs-overlay { padding: 0; align-items: stretch; }
  .gs-box { max-width: none; max-height: none; height: 100%; border-radius: 0; }
  .gs-input-row { padding: 14px 14px calc(14px); }
  .gs-kbd { display: none; }
  .gs-footer { display: none; }
  .gs-item { padding: 12px 16px; }
  .gs-results { padding-bottom: calc(16px + env(safe-area-inset-bottom)); }
}
`;

function ensureOverlay() {
  if (overlay) return;
  const style = document.createElement('style');
  style.textContent = STYLES;
  document.head.appendChild(style);

  overlay = document.createElement('div');
  overlay.className = 'gs-overlay';
  overlay.style.display = 'none';
  overlay.innerHTML = `
    <div class="gs-box" role="dialog" aria-modal="true" aria-label="Глобальний пошук">
      <div class="gs-input-row">
        <span class="gs-icon">🔍</span>
        <input class="gs-input" type="text" placeholder="Пошук по порталу: пакети, постанова, роз'яснення, договори, коди…" autocomplete="off" spellcheck="false">
        <span class="gs-kbd">Esc</span>
      </div>
      <div class="gs-results"></div>
      <div class="gs-footer"><span><b>↑↓</b> вибір</span><span><b>Enter</b> відкрити</span><span><b>Esc</b> закрити</span></div>
    </div>`;
  document.body.appendChild(overlay);

  const input = overlay.querySelector('.gs-input');
  let typing = 0;
  input.addEventListener('input', () => {
    if (!state.entries.length) return; // індекс ще вантажиться — open() відрендерить після завершення
    // коротка пауза: спільний пошук проходить індекс тричі (за сферами словника)
    clearTimeout(typing);
    typing = setTimeout(() => {
      state.results = search(input.value);
      state.selected = 0;
      render();
    }, 90);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); state.selected = Math.min(state.selected + 1, state.results.length - 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); state.selected = Math.max(state.selected - 1, 0); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); navigate(); }
    else if (e.key === 'Escape') { close(); }
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  overlay.querySelector('.gs-results').addEventListener('mousemove', (e) => {
    const item = e.target.closest('.gs-item');
    if (item && +item.dataset.i !== state.selected) { state.selected = +item.dataset.i; render(); }
  });
}

export function close() {
  if (overlay) overlay.style.display = 'none';
}

export async function open(prefix) {
  state.prefix = prefix || './';
  ensureOverlay();
  overlay.style.display = 'flex';
  const input = overlay.querySelector('.gs-input');
  const list = overlay.querySelector('.gs-results');
  input.focus();
  input.select();
  if (!state.entries.length) {
    list.innerHTML = '<div class="gs-empty">Завантаження індексу…</div>';
    try {
      await Promise.all([loadIndex(state.prefix), loadShared(state.prefix), loadNext(state.prefix), loadApproval(state.prefix)]);
    } catch (err) {
      list.innerHTML = '<div class="gs-empty">Не вдалося завантажити індекс пошуку. Спробуйте оновити сторінку.</div>';
      return;
    }
  }
  state.results = search(input.value);
  state.selected = 0;
  render();
}
