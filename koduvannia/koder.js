/* Кодер — одна вкладка на весь ланцюжок:
 *   діагноз (НК 025) → ОДК → втручання (НК 026) → групер → ДСГ → Таблиця співставлення → тариф.
 *
 * Вхід з будь-якого рівня: код діагнозу, код втручання, «ДСГ I10», «ОДК 8», «пакет 4»
 * або слова. Сторінка нічого не рахує по-своєму:
 *   назви            — індекси НК 025 / НК 026 (classifiers/data);
 *   ОДК, групи, ваги — koduvannia/data/core.json, dx.json, iv.json (з Таблиці співставлення
 *                      й постанови 1808);
 *   сума             — pmg-tariff.js (той самий розрахунок для всіх розділів);
 *   пошук за словами — pmg-code-search.js.
 *   точна група      — grouper.js (той самий модуль, що на сторінці «Групер ДСГ»).
 *   ймовірна група   — case-guess.js (ядро колишнього «Кодування випадку», з 18.12.2026 сторінка — переадресація сюди): без входу, для випадку з втручанням.
 *   послуги ЕСОЗ     — classifiers/data/esoz (картки), algorithms/data/ambulatory_9.json
 *                      (як послугу обліковують у пакеті 9: клас, хто надає, коди спостережень);
 *   LOINC            — classifiers/data/loinc/loinc_pmg.json: назви лише тих кодів, що
 *                      трапляються в документах НСЗУ. Повний довідник — окрема сторінка.
 * Дані, потрібні не кожному запиту (картки ЕСОЗ, пакет 9, LOINC), довантажуються за першою
 * потребою — див. need().
 * Рівень «Групер»: тим, хто ввійшов у портал, Кодер показує точну групу з урахуванням
 * супутніх діагнозів — правила групування лежать у базі під замком. Без входу — лише
 * перелік можливих груп за Таблицею співставлення.
 * Рівень «Тариф»: базова сума плюс «Умови випадку» — коефіцієнти пункту 38, які рахує
 * спільний модуль pmg-tariff.js.
 * Перевірка тексту: якщо в поле вставлено абзац чи цілий лист, Кодер знаходить у ньому всі
 * коди й про кожен каже, чи є він у класифікаторі і як набраний (див. scanText). Текст
 * опрацьовується лише в браузері; в адресу сторінки й у сховище він не потрапляє.
 */
(function () {
  'use strict';

  const V = 'v=20261225c';
  const GROUPER = './grouper.js?v=20261218b';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (n, d) => Number(n).toLocaleString('uk-UA', d == null ? {} : { minimumFractionDigits: d, maximumFractionDigits: d });
  const kf = (v) => String(v).replace('.', ',');
  const days = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'доба' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'доби' : 'діб');
  const LEVELS = [
    ['dx', 'Діагноз'], ['odk', 'ОДК'], ['iv', 'Втручання'], ['grouper', 'Групер'],
    ['drg', 'ДСГ'], ['service', 'Таблиця співставлення'], ['tariff', 'Тариф'],
  ];
  const RE_ICD = /^[A-Z]\d{2}(\.\d{1,2})?$/;
  const RE_ACHI = /^\d{5}-\d{2}$/;
  const RE_ESOZ = /^[A-Z]\d{5}$/;
  const RE_POS = /^P\d{1,3}$/;          // посада ЕСОЗ; P10…P99 виглядають як код НК 025
  const RE_LOINC = /^\d{1,7}-\d$/;      // у НК 026 після дефіса дві цифри, у LOINC — одна

  let CORE, DX, IV, VAL, NK025, NK026, SVC, BY_ICD, BY_ACHI, ESOZ;
  const N25 = new Map(), N26 = new Map(), GROUP = new Map(), ODKN = new Map(), ESOZM = new Map();
  const PAL_STATES = [];             // стани з критеріїв паліативних послуг постанови (core.json → palliative)
  let NOTES = null;                 // накази 377, 182, роз'яснення — довантажуються після першої відповіді
  let notesWait = null;
  let hidden = new Set();
  let EXACT = null;                 // модуль grouper.js із піднятими правилами
  let GUESS = null;                 // ймовірна група без входу — спільне ядро case-guess.js (PMG_CASE)
  let exactState = 'idle';          // idle · loading · ready · guest · error
  let exactInfo = {};               // версія правил і дата, або текст помилки
  const COND = {};                  // «Умови випадку»: id коефіцієнта пункту 38 → значення
  let condOpen = false;
  let mode = '';                    // вид останньої відповіді (parse().kind)
  let lastText = null;              // текст, з якого перейшли до картки коду; живе лише в пам'яті сторінки
  let ESOZ_LETTERS = new Set();     // з яких літер починаються коди послуг ЕСОЗ

  try { hidden = new Set(JSON.parse(localStorage.getItem('koder-hidden') || '[]')); } catch (e) { /* без сховища */ }

  /* Завантаження з обмеженням часу й повтором: обірване з'єднання інколи не дає помилки,
     а просто мовчить — тоді сторінка назавжди лишалась би на «Завантаження…». */
  async function get(url) {
    const full = url + (url.includes('?') ? '&' : '?') + V;
    let last;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      try {
        const r = await fetch(full, { signal: ctl.signal });
        if (!r.ok) throw new Error(url + ' ' + r.status);
        return await r.json();
      } catch (e) {
        last = e;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last;
  }

  // ── завантаження ─────────────────────────────────────────────────────
  async function boot() {
    renderLevelChips();
    bind();
    try {
      [CORE, DX, IV, VAL, SVC, BY_ICD, BY_ACHI] = await Promise.all([
        get('data/core.json'), get('data/dx.json'), get('data/iv.json'), get('data/validate.json'),
        get('../mapping/data/services_lite.json'), get('../mapping/data/by_icd.json'),
        get('../mapping/data/by_achi.json'),
      ]);
      [NK025, NK026, ESOZ] = await Promise.all([
        get('../classifiers/data/nk025_index.json'), get('../classifiers/data/nk026_index.json'),
        get('../classifiers/data/esoz/esoz_index.json'),
      ]);
    } catch (e) {
      $('krStatus').innerHTML = '<span class="kr-err">Не вдалося завантажити довідники. Оновіть сторінку.</span>';
      return;
    }
    for (const e of NK025) { e._t = PMG_SEARCH.text(e.n); N25.set(e.c, e); }
    // зсунуту назву замінюємо одразу: тоді правильну бачать і пошук, і переліки, і картки
    for (const e of NK026) {
      if (NAME_SHIFT[e.c]) { e.printed = e.n; e.n = NAME_SHIFT[e.c].n; }
      e._t = PMG_SEARCH.text(e.n); N26.set(e.c, e);
    }
    for (const e of ESOZ) { e._t = PMG_SEARCH.text(e.n); ESOZM.set(e.c, e); }
    // Повний перелік кодів посад - «Коди посад НСЗУ 2026» (довідник кодування персоналу для договірної кампанії) у
    // кадровому графі. У документах НСЗУ названо лише частину посад, і Кодер відповідав «такого коду немає» на P254,
    // P255 (08.12.2026). Посади, яких документи не згадують, беремо звідти з позначкою src: 'kadry'.
    try {
      for (const n of await get('../classifiers/data/kadry/nodes_code.json')) {
        const c = n.id.slice(5);
        if (!RE_POS.test(c) || ESOZM.has(c)) continue;
        const e = { c, n: n.name, k: 'position', t: '', p: [], src: 'kadry' };
        e._t = PMG_SEARCH.text(e.n); ESOZ.push(e); ESOZM.set(c, e);
      }
    } catch (e) { /* без кадрового переліку лишаються посади з документів НСЗУ */ }
    ESOZ_LETTERS = new Set(ESOZ.filter((e) => RE_ESOZ.test(e.c)).map((e) => e.c[0]));
    CORE.groups.forEach((g, i) => { g._i = i; g._t = PMG_SEARCH.text(g.t); GROUP.set(g.c, g); });
    CORE.odk.forEach((o, i) => { o._i = i; ODKN.set(PMG_SEARCH.code(o.num), o); });
    if (window.PMG_CASE) GUESS = PMG_CASE.create({ core: CORE, dx: DX, iv: IV, sum: (g, st) => {
      try { return PMG_TARIFF.calcCase(g, CORE, st); } catch (e) { return null; } } });
    // стани з критеріїв паліативних послуг («стійкий вегетативний стан (апалічний синдром)» — R40.3): коду R40.3
    // немає в НК 025:2021, тож словами його знаходить лише цей перелік (core.json → palliative)
    for (const [pkg, pp] of Object.entries((CORE.palliative || {}).packages || {})) {
      for (const s of pp.services) {
        for (const st of s.states) {
          const have = PAL_STATES.find((x) => x.n === st.name && x.dx.join() === st.dx.join());
          if (have) { have.svc.push([pkg, s.code]); continue; }
          PAL_STATES.push({ c: st.dx.length > 1 ? st.dx[0] + '…' : st.dx[0], n: st.name, dx: st.dx, svc: [[pkg, s.code]],
            _t: PMG_SEARCH.text(st.name) });
        }
      }
    }
    if (window.PMG_FIND) PMG_FIND.ready().then(() => { if ($('krQ').value.trim()) run(); });

    const q = new URLSearchParams(location.search).get('q') || new URLSearchParams(location.search).get('code');
    if (q) $('krQ').value = q;
    fit();
    run();
    if (window.PMG_NEXT) PMG_NEXT.load().then((data) => { NEXT = data; if (data && /^\s*пакет/i.test($('krQ').value)) run(); });
    loadExact();
  }

  /* Точний групер. Логіка — у grouper.js, тут лише виклик: копії правил вибору групи
     в Кодері немає. Правила модуль бере з бази під замком, тож без входу в портал
     він чесно відмовляє, і рівень «Групер» лишається попереднім. */
  function loadExact() {
    exactState = 'loading';
    let mod;
    Promise.resolve()
      .then(() => import(GROUPER))
      .then((m) => { mod = m; return m.load({ core: CORE, dx: DX, iv: IV }); })
      .then((info) => { EXACT = mod; exactInfo = info || {}; exactState = 'ready'; })
      .catch((e) => {
        const msg = String((e && e.message) || e || '');
        exactState = /НЕМАЄ СЕСІЇ|СЕСІЯ ЗАСТАРІЛА/.test(msg) ? 'guest' : 'error';
        exactInfo = { error: msg };
      })
      .then(() => { if ($('krQ').value.trim()) run(); });
  }

  /* Ймовірна група випадку з втручанням — ядро колишнього «Кодування випадку» (case-guess.js): кандидати в
     межах класу діагнозу, комбінації кодів епізоду, ієрархія AR-DRG. Звірка 18.12.2026 на 60 740 хірургічних
     випадках пакета 3: збіг з фактичною групою ЕСОЗ 93,5 %, а найважчої групи за Таблицею — 77,1 %. Без
     втручання групу визначає діагноз, і цей шлях не потрібен. */
  function guess(dx, ivs) {
    if (!GUESS || !ivs.length || !DX[dx]) return null;
    let b = null;
    try { b = GUESS.buildCase(dx, ivs, Object.assign({ share: true, balance: true }, COND)); } catch (e) { return null; }
    const top = b && b.top;
    if (!top || !top.win || !inGrid(top.win.g)) return null;
    return { g: top.win.g, R: top, branch: b.branch, pre: b.PRE.has(top.root) };
  }

  /* Чим доведено ймовірну групу — простими реченнями, без розмітки колишнього «Кодування випадку». */
  function guessWhy(G) {
    const R = G.R, out = [];
    if (G.pre) out.push(['Pre-MDC', 'тривала вентиляція, трахеостомія чи ЕКМО визначають групу раніше за клас основного діагнозу']);
    else out.push(['Клас діагнозу', /^втручання в межах/.test(G.branch)
      ? 'втручання веде до груп у межах ОДК основного діагнозу' : G.branch]);
    if (R.countWin) out.push(['Кратність', `${R.root} — це ${R.countWin.label}: ${(R.countWin.alone.length ? R.countWin.alone : R.countWin.hit).join(', ')}`]);
    if (R.comboBy) out.push(['Комбінація кодів', `${R.root} чи ${R.comboBy.other} розрізняє ${R.comboBy.label}: ` +
      (R.comboBy.hit.length ? `у випадку є ${R.comboBy.hit.join(', ')}` : 'жодного такого коду у випадку немає')]);
    if (R.pick) out.push(['Рівень групи', `${R.pick.g.g.c}: його вмикає код ${R.pick.by.join(', ')}`]);
    else if (R.lv.length > 1 && R.split.kind !== 'same') {
      out.push(['Рівень групи', `показано базовий рівень ${R.win.g.c}; рівень усередині ${R.root} визначає ${R.split.q}`]);
    }
    if (!R.comboBy && !R.countWin && !G.pre) out.push(['Ієрархія', 'з кількох можливих груп обрано ту, що стоїть вище в ієрархії втручань AR-DRG (специфічність, потім вартість)']);
    return out;
  }

  function exact(dx, add, ivs) {
    if (!EXACT) return null;
    try { return EXACT.group(dx, add, ivs); } catch (e) { return { error: 'Групер не зміг опрацювати цей випадок.' }; }
  }

  /* Дані, потрібні не кожному запиту. need('cards', 'amb') повертає true, коли все названо
     вже на місці (або не завантажилось — тоді відповідь будується без цього шматка);
     інакше запускає завантаження і після нього перемальовує відповідь. */
  const LAZY = {
    cards: { url: '../classifiers/data/esoz/esoz_cards.json' },
    amb: { url: '../algorithms/data/ambulatory_9.json', prep: indexAmb },
    loinc: { url: '../classifiers/data/loinc/loinc_pmg.json', prep: indexLoinc },
    docs: { url: '../rozjasnennya/data/index.json', prep: (d) => new Map((d.documents || []).map((x) => [x.id, x.title || ''])) },
    // «Доступні ліки»: МНН, форми й групи пункту 194 Порядку (postanova/build_reimbursement.py)
    // адреса — від чинного року програми (pmg-year.js)
    reimb: { url: () => PMG_YEAR.url('reimbursement'), prep: indexReimb },
    // переліки реімбурсації попередніх років (tools/reimb_acts.py, полиця редакцій zakon.rada)
    reimbHist: { url: '../postanova/data/reimbursement_history.json' },
    // для підбору за змістом: пункти постанови чинного року й правила наказу № 377 (другі - лише тим, хто ввійшов)
    npa: { url: () => PMG_YEAR.url('resolution'), prep: indexNpa },
    n377: { url: '../algorithms/data/algorithms_377.json', prep: index377 },
    // теми кодування («грип» → усі коди стану): data/coding_topics.json → build_topics.py
    topics: { url: 'data/topics.json', prep: indexTopics },
    // ролі кодів у системі «хрестик і зірочка» (classifiers/build_pilot_koduvannia.py) — для застережень випадку
    dual: { url: '../classifiers/data/pilot_koduvannia.json', prep: (d) => d.byCode || {} },
  };

  /* Локальна модель (pmg-lite.js): опис своїми словами → коди НК 025 / НК 026. Кличемо її, лише коли точний пошук
     в усіх довідниках нічого певного не дав; вантажиться тоді ж і один раз (~15 МБ). Рахує браузер. */
  const MODEL_V = 'v=20261225b';
  const MODEL_WORDS = 40;           // довший текст - це вже лист, а не опис випадку
  const MODEL_SURE = 0.45;          // нижче - «схожого, найімовірніше, немає»
  const LAW_SURE = 0.4;             // те саме для пунктів постанови, правил № 377 і груп ДСГ (замір: noise_npa.py)
  const MODEL = { m: null, wait: null, failed: false };
  function needModel() {
    if (MODEL.m || MODEL.failed) return MODEL.m;
    if (!MODEL.wait) {
      MODEL.wait = PMG_LITE.load('../data/model/clin', MODEL_V).then((m) => { MODEL.m = m; }, () => { MODEL.failed = true; })
        .then(() => { MODEL.wait = null; run(); });
    }
    return null;
  }

  /* Питання про оплату й правила («скільки платять за пологи», «паперове направлення»): модель шукає пункт Порядку
     (постанова чинного року), а тим, хто ввійшов, - ще й правило наказу № 377. Цитату бере з чинного файла постанови,
     а не з моделі: якщо текст змінився після навчання, лишається тільки посилання на пункт. */
  const RE_ASK = /тариф|ставк|коефіцієнт|оплат|оплач|плат[ия]|кошту|кошт|договор|договір|вартіст|вартост|капітац|реімбурс|направленн|постанов|поряд[оа]?к|наказ|правил|нсзу|пакет|деклараці|строк|глобальн|узуфрукт|збалансован|скільки|коли|хто |чи |чому|за що|які |який |мінімум|додат/i;
  const signedIn = () => { try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token(\.\d+)?$/.test(k)); } catch (e) { return false; } };
  const flat = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const cutTo = (t, n) => (t.length > n ? t.slice(0, t.lastIndexOf(' ', n)) + '…' : t);

  // цитата з середини пункту без його початку незрозуміла: спершу початок пункту, потім знайдене місце; службові {примітки} не показуємо
  const clean = (t) => flat(t.replace(/\{[^}]*\}?/g, ' ').replace(/^[^{}]*\}/, ' '));
  function lead(it, quote) {
    const q = clean(quote), head = clean(it.text).replace(/^\d+(-\d+)?\.\s*/, '');
    return head.startsWith(q.slice(0, 40)) ? cutTo(q, 330) : cutTo(head, 120).replace(/…?$/, ' … ') + cutTo(q, 260);
  }

  function npaList(m, text) {
    if (!need('npa') || !LAZY.npa.data) return [];
    const X = LAZY.npa.data;
    return m.describe(text, 'npa', 4).filter((x) => X.has(x.code));
  }

  function n377List(m, text) {
    if (!signedIn() || !need('n377') || !LAZY.n377.data) return [];
    return m.describe(text, 'n377', 4).filter((x) => LAZY.n377.data.has(x.code));
  }

  function npaBlock(list) {
    if (!list.length) return '';
    const X = LAZY.npa.data;
    return `<section class="kr-found kr-model"><h2>${esc(X.title)} <span class="kr-src">підбір за змістом</span></h2>` + list.map((x) => {
      const it = X.get(x.code), quote = flat(x.text), ok = quote && it.text.includes(quote);
      return `<a class="kr-hit" href="${esc(`../postanova/index.html?node=${encodeURIComponent(it.node)}&paragraph=${encodeURIComponent(x.code)}`)}">
        <span class="kr-c">п. ${esc(it.number)}</span><span class="kr-t">${esc(ok ? lead(it, quote) : cutTo(it.text, 330))}
          <span class="kr-fine">· ${esc(cutTo(it.where, 80))}</span></span></a>`;
    }).join('') + '</section>';
  }

  function n377Block(list) {
    if (!list.length) return '';
    return `<section class="kr-found kr-model"><h2>Наказ НСЗУ № 377 <span class="kr-src">підбір за змістом</span></h2>` + list.map((x) => {
      const r = LAZY.n377.data.get(x.code);
      return `<a class="kr-hit" href="${esc('../algorithms/index.html?' + (r.rule ? 'code=' : 'source=') + encodeURIComponent(x.code))}">
        <span class="kr-c">${esc(r.rule ? x.code : r.short)}</span><span class="kr-t">${esc(cutTo(r.name, 330))}</span></a>`;
    }).join('') + '</section>';
  }

  /* «Не те»: експерт сам надсилає запит, на якому модель помилилась (таблиця koder_feedback, RLS: пише expert і вище).
     Без натискання «Надіслати» нічого не йде; довгі числа не приймаємо - там бувають РНОКПП і телефони. */
  const FB = { shown: [] };
  const RE_LONGNUM = /\d(?:[\s-]?\d){7,}/;
  function feedback(text, lists) {
    if (!signedIn()) return '';
    FB.shown = [...new Set(lists.flat().slice(0, 40).map((x) => x.code))];
    return `<details class="kr-fb"><summary>Не те? Підкажіть правильну відповідь</summary>
      <div class="kr-fb-form">
        <label>Запит, який буде надіслано<textarea id="krFbQ" rows="2" maxlength="400">${esc(text)}</textarea></label>
        <label>Правильний код, група чи пункт (якщо знаєте)<input id="krFbA" type="text" maxlength="200" placeholder="наприклад, S52.5 або п. 53"></label>
        <p class="kr-fine">Приберіть прізвища, дати народження, номери карток та інші дані про людину. Запит і відповідь
          збережуться в базі порталу разом із вашим обліковим записом; на них модель навчатимуть далі.</p>
        <button type="button" class="kr-fb-send" data-fb-send>Надіслати</button> <span id="krFbS" role="status"></span>
      </div></details>`;
  }

  async function sendFeedback(btn) {
    const say = (t) => { $('krFbS').textContent = t; };
    const query = flat($('krFbQ').value), answer = flat($('krFbA').value);
    if (query.length < 3) return say('Запит порожній.');
    if (RE_LONGNUM.test(query) || RE_LONGNUM.test(answer)) return say('Є довге число, схоже на номер документа чи телефон. Приберіть його.');
    btn.disabled = true;
    say('Надсилаю…');
    try {
      const P = window.PMG_PKG_RULES, t = P.token();
      if (!t) throw new Error('сесія завершилась, увійдіть у портал ще раз');
      const r = await fetch(`${P.url}/rest/v1/koder_feedback`, { method: 'POST',
        headers: { apikey: P.key, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ query, answer: answer || null, shown: FB.shown, model: MODEL_V.slice(2) }) });
      if (r.status === 404) throw new Error('таблицю для відгуків ще не створено');
      if (r.status === 401) throw new Error('сесія застаріла, увійдіть у портал ще раз');
      if (r.status === 403) throw new Error('надсилати можуть лише експерти порталу');
      if (!r.ok) throw new Error(`помилка бази ${r.status}`);
      say('Дякую, збережено.');
    } catch (e) {
      btn.disabled = false;
      say('Не надіслано: ' + ((e && e.message) || e) + '.');
    }
  }

  // near - коди й групи; law - пункти постанови й правила (окремо: їх показуємо й поруч із певним збігом слів)
  /* Група й базова сума поруч зі знайденим кодом: з переліку одразу видно, куди він веде в стаціонарі.
     Для втручання - лише групи в ОДК знайдених діагнозів (odks); без діагнозу - усі його групи. */
  function hitGroups(code, odks, quiet, q) {
    // 345 кодів збігаються: I10 - і гіпертензія в НК 025, і група ДСГ; що саме в рядку, каже запит кнопки
    if (/^ДСГ /.test(q || '') && GROUP.has(code)) return ` <span class="kr-fine">· ${esc(sumOf(GROUP.get(code)))}</span>`;
    const isIv = RE_ACHI.test(code);
    if (isIv ? !IV[code] : !DX[code]) return '';
    // діагноз сам по собі не веде до груп, що потребують втручання (H06 у переліку I85.0)
    const all = isIv ? ivGroupsIn(code, odks || []) : dxGroups(code);
    const ther = isIv ? all : all.filter((g) => !g.ni);
    const gs = roots(ther.length ? ther : all).filter((g) => sumOf(g))
      .sort((a, b) => (b.k[0] || 0) - (a.k[0] || 0));
    if (!gs.length) return isIv && !quiet && odks && odks.length ? ' <span class="kr-fine">· при цих діагнозах групи не міняє</span>' : '';
    return ` <span class="kr-fine">· стаціонар: ${gs.slice(0, 3).map((g) => `${esc(g.root)} ${esc(sumOf(g))}${isIv ? '' : ambShort(g, code)}`).join(' або ')}${gs.length > 3 ? ` і ще ${gs.length - 3}` : ''}</span>`;
  }

  function modelBlocks(text, wantCodes) {
    if (!window.PMG_LITE || PMG_LITE.words(text).length > MODEL_WORDS || !/[а-яіїєґ]{3}/i.test(text)) return '';
    const ask = RE_ASK.test(text) && PMG_LITE.words(text).length > 1;
    if (!wantCodes && !ask) return '';
    const m = needModel();
    if (MODEL.failed) return '<p class="kr-fine">Підбір за змістом зараз недоступний: модель не завантажилась. Оновіть сторінку.</p>';
    // текст постанови й правил теж мусить бути на місці, інакше на мить з'явилась би неповна відповідь
    const texts = need(...(signedIn() ? ['npa', 'n377'] : ['npa']));
    if (!m || !texts) return '<p class="kr-fine" role="status">Завантажую підбір за змістом (15 МБ, лише першого разу; до пів хвилини)…</p>';
    const top = (l) => (l.length ? l[0].score : 0);
    // модель навчено на друкованих назвах НК 026: код зі зсунутою назвою беремо, лише коли запит має слово з правильної
    const stems = PMG_LITE.words(text).filter((w) => w.length > 4).map((w) => w.slice(0, 5));
    const misled = (c) => (NAME_SHIFT[c] || {}).stale && !stems.some((w) => N26.get(c)._t.includes(w));
    const rows = (kind, map, re) => m.describe(text, kind, 12).filter((x) => map.has(x.code) && (!re || re.test(x.code)) && !misled(x.code)).slice(0, 8);
    const law = npaList(m, text), rule = n377List(m, text);
    const lawSure = Math.max(top(law), top(rule)) >= LAW_SURE;
    const lawHtml = [[law, npaBlock], [rule, n377Block]].sort((a, b) => top(b[0]) - top(a[0]))
      .map(([l, f]) => f(l.filter((x, i) => !i || x.score >= LAW_SURE).slice(0, 3))).join('');
    const lawNote = '<p class="kr-fine"><b>Де це написано.</b> Пункти дібрано за змістом запитання; відповідь - у тексті пункту, відкрийте його.</p>';
    if (!wantCodes) return lawSure ? lawNote + lawHtml + feedback(text, [law, rule]) : '';
    const dx = rows('dx', N25), iv = rows('iv', N26, RE_ACHI);
    for (const [c, z] of Object.entries(NAME_SHIFT)) {
      if (!z.say || !iv.length || !stems.some((w) => z.say.includes(w)) || !stems.some((w) => z.of.includes(w))) continue;
      iv.splice(0, iv.length, { code: c, score: Math.max(top(iv), MODEL_SURE) }, ...iv.filter((x) => x.code !== c).slice(0, 7));
    }
    const gr = m.describe(text, 'drg', 6).filter((x) => GROUP.has(x.code) && !GROUP.get(x.code).sfx).slice(0, 5);
    const sure = Math.max(top(dx), top(iv)) >= MODEL_SURE;
    const odks = top(dx) >= MODEL_SURE ? dxOdk(dx[0].code) : [];
    const block = (title, list, map, q = '') => (list.length ? `<section class="kr-found kr-model"><h2>${esc(title)} <span class="kr-src">підбір за змістом</span></h2>` +
      list.map((x) => `<button type="button" class="kr-hit" data-q="${esc(q + x.code)}">
        <span class="kr-c">${esc(x.code)}</span><span class="kr-t">${esc(map.get(x.code).n || map.get(x.code).t)}${hitGroups(x.code, odks, true, q)}</span></button>`).join('') + '</section>' : '');
    const fold = (t, h) => (h ? `<details class="kr-model-weak"><summary>${esc(t)}</summary>${h}</details>` : '');
    // першим - довідник із сильнішим збігом; слабкий згортаємо, щоб не збивав («болить спина» - це діагноз, а не втручання)
    const codes = [['Діагнози · НК 025', dx, N25], ['Втручання · НК 026', iv, N26]].sort((a, b) => top(b[1]) - top(a[1]))
      .map(([t, l, map]) => (sure && top(l) < MODEL_SURE ? fold(t + ': схоже лише віддалено', block(t, l, map)) : block(t, l, map))).join('') +
      (top(gr) >= LAW_SURE ? fold('Групи ДСГ, близькі за змістом', block('Групи · ДСГ', gr, GROUP, 'ДСГ ')) : '');
    const fb = feedback(text, [dx, iv, gr, law, rule]);
    if (ask && lawSure) return lawNote + lawHtml + (sure ? fold('Коди, близькі за змістом', codes) : '') + fb;
    if (sure) {
      return `<p class="kr-fine"><b>Точного збігу слів немає. Це коди, найближчі за змістом.</b> Модель може помилитися, тож звірте назву
          перед тим, як брати код. Рахує ваш браузер, текст нікуди не надсилається.</p>${codes}` +
        (lawSure ? fold('Пункти постанови й правила, близькі за змістом', lawHtml) : '') + fb;
    }
    return `<p class="kr-fine"><b>Схожого, найімовірніше, немає.</b> Спробуйте описати інакше.</p>` +
      fold('Показати найближче, що є в довідниках', codes + lawHtml) + fb;
  }

  /* Пункти постанови: id пункту → номер, глава, текст одним рядком (для звірки цитати моделі). */
  function indexNpa(d) {
    const X = new Map();
    X.title = 'Постанова № ' + (((d.document || {}).number) || (String((d.document || {}).title || '').match(/№\s*(\d+)/) || [])[1] || '1808');
    for (const g of [...(d.parts || []), ...(d.chapters || [])]) {
      for (const it of g.items || []) X.set(it.id, { node: g.id, number: it.number, where: g.title, text: flat(it.text) });
    }
    return X;
  }

  function index377(d) {
    const X = new Map();
    for (const x of d.documents || []) X.set(x.id, { name: flat(x.title), short: x.short_title || 'документ' });
    for (const r of d.records || []) if (/^(LR|[IІ]R)\./.test(r.code) && !X.has(r.code)) X.set(r.code, { name: flat(r.name), rule: true });
    for (const r of d.records || []) if (r.old && X.get(r.code)) X.set(r.code, { name: flat(d.records.filter((x) => x.code === r.code && !x.old)[0].name), rule: true });
    // правила Додатків 1 і 2: за кодом, про який правило, і загальні - за класом чи групою
    X.rules = (d.records || []).filter((r) => r.source_id === 'appendix-1' || r.source_id === 'appendix-2');
    X.groups = d.rule_groups || {};
    X.amb = new Map((d.records || []).filter((r) => r.source_id === 'appendix-3').map((r) => [r.code, r]));
    X.prev = new Map((d.records || []).filter((r) => r.source_id === 'appendix-4').map((r) => [r.code, r]));
    return X;
  }

  function indexReimb(d) {
    d.list = (d.items || []).map((e, i) => Object.assign(e, { c: String(i),
      _t: PMG_SEARCH.text(`${e.inn} ${e.en} ${e.group}`) }));
    return d;
  }

  function need(...keys) {
    let ready = true;
    for (const k of keys) {
      const z = LAZY[k];
      if (z.data || z.failed) continue;
      ready = false;
      if (!z.wait) {
        z.wait = Promise.resolve(typeof z.url === 'function' ? z.url() : z.url).then(get).then((d) => { z.data = z.prep ? z.prep(d) : d; }, () => { z.failed = true; })
          .then(() => { z.wait = null; run(); });
      }
    }
    return ready;
  }

  const pushTo = (map, key, v) => { if (!map.has(key)) map.set(key, []); map.get(key).push(v); };

  /* Пакет 9: рядки додатків чинного листа НСЗУ. Індекси — за кодом послуги, за кодом
     спостереження (LOINC) і за посадою, що надає послугу. */
  function indexAmb(a) {
    const x = { byCode: new Map(), byObs: new Map(), byPos: new Map(), flags: a.flags || {},
      consult: (a.records || []).filter((r) => r.sv === 'consult'),
      letter: (a.basis || {}).letter || {}, pos: a.pos_names || {}, odk: a.odk_names || {},
      sv: new Map((a.services || []).map((s) => [s.key, s.name])),
      flag: new Map((a.flag_catalogue || []).map((f) => [f.key, f.title])),
      spec: a.spec || null, tariff: a.tariff || {}, groupOf: new Map() };
    // класи пакета 9: назва класу з рядка додатка дослівно → група (algorithms/spec_p9.py)
    for (const g of (x.spec || {}).groups || []) {
      g.recs = [];
      g._t = `${g.title} ${g.names.join(' ')} ${x.sv.get(g.sv) || ''}`;
      for (const n of g.names) x.groupOf.set(g.sv + '|' + n, g);
    }
    for (const r of a.records || []) {
      pushTo(x.byCode, r.code, r);
      const g = x.groupOf.get(r.sv + '|' + r.class);
      if (g) g.recs.push(r);
      for (const o of r.obs || []) if (RE_LOINC.test(o)) pushTo(x.byObs, o, r);
      for (const ps of r.pos || []) pushTo(x.byPos, ps, r);
    }
    return x;
  }

  function indexLoinc(d) {
    d.list = Object.keys(d.codes).map((c) => ({ c, n: d.codes[c].n, _t: PMG_SEARCH.text(d.codes[c].n + ' · ' + d.codes[c].e) }));
    return d;
  }

  function loadNotes() {
    if (NOTES) return Promise.resolve(NOTES);
    if (notesWait) return notesWait;
    return notesWait = Promise.all([
      get('../algorithms/data/rehab_182.json').catch(() => null),
      get('../algorithms/data/algorithms_377.json').catch(() => null),
      get('../rozjasnennya/data/codes_index.json').catch(() => null),
      // стандарти ДЕЦ: коди МКХ-10 з паспорта документа (dec/extract_icd.py) → категорія реєстру ДЕЦ
      get('../dec/data/dec_icd.json').catch(() => null),
    ]).then(([r182, a377, roz, dec]) => {
      const n = { r182: new Map(), a377: new Map(), roz: (roz && roz.index) || {}, wording: [], dec: [] };
      if (dec && dec.categories) {
        for (const [cat, info] of Object.entries(dec.categories)) {
          if ((info.codes || []).length) n.dec.push({ cat, codes: info.codes, from: info.from || '' });
        }
      }
      if (r182) {
        n.wording = r182.wordings || [];
        for (const x of r182.records || []) n.r182.set(x.code, x);
      }
      if (a377) {
        for (const x of a377.records || []) {
          if (!n.a377.has(x.code)) n.a377.set(x.code, []);
          n.a377.get(x.code).push(x);
        }
      }
      NOTES = n;
      return n;
    });
  }

  // ── розбір запиту ────────────────────────────────────────────────────
  function parse(raw) {
    const text = raw.trim();
    if (!text) return { kind: 'empty' };
    let m;
    if ((m = text.match(/^(?:дсг|drg)\s*[:·]?\s*(\S+)$/i))) {
      const c = PMG_SEARCH.code(m[1]);
      return GROUP.has(c) ? { kind: 'drg', code: c } : { kind: 'unknown', what: `ДСГ ${m[1]}` };
    }
    if ((m = text.match(/^одк\s*[:·]?\s*(\d{1,2}\s*-?\s*[a-zа-я]?)$/i))) {
      const num = PMG_SEARCH.code(m[1]).replace('-', '');
      return ODKN.has(num) ? { kind: 'odk', num } : { kind: 'unknown', what: `ОДК ${m[1]}` };
    }
    if ((m = text.match(/^пакет\s*№?\s*(\d{1,2})$/i))) return { kind: 'package', num: m[1] };
    if ((m = text.match(/^тема\s*[:·]?\s*(.{2,60})$/i))) return { kind: 'words', text: m[1].trim() };
    if ((m = text.match(/^(?:ліки|мнн|реімбурсація|доступні ліки)\s*[:·]?\s*(.{2,60})$/i))) return { kind: 'drug', name: m[1].trim() };
    // номер правила наказу № 377: «IR.1.01», «ІR 1.1» (і кирилицею), «LR.03», «правило LR.2.12»
    if ((m = text.match(/^(?:правило\s*)?(lr|[iі][rр])[.\s]*(\d{1,2}(?:\.\d{1,2}){0,2})\.?$/i))) return { kind: 'rule377', no: (/^l/i.test(m[1]) ? 'LR.' : 'IR.') + m[2] };
    // Додаток 4 до наказу № 377: «епізод профілактика» → увесь перелік діагнозів
    if (/^(?:діагнози\s+)?епізод[уі]?\s*[«"“„]?профілактик[аи][»"”]?$/i.test(text)) return { kind: 'prev377' };
    // клас пакета 9: «клас ендоскопія урологічна» → коефіцієнт і вимоги специфікації до класу
    if ((m = text.match(/^клас\s*[:·]?\s*(.{3,160})$/i))) return { kind: 'class9', name: m[1].trim() };
    if ((m = text.match(/^(?:посада|есоз|esoz)\s*[:·]?\s*(\S+)$/i))) {
      const c = PMG_SEARCH.code(m[1]);
      return ESOZM.has(c) ? { kind: 'esoz', code: c } : { kind: 'unknown', what: `Код ЕСОЗ ${m[1]}` };
    }
    if ((m = text.match(/^(?:loinc|лоінк|лоїнк)\s*[:·]?\s*(\S+)$/i))) {
      const c = PMG_SEARCH.code(m[1]);
      return RE_LOINC.test(c) ? { kind: 'loinc', code: c } : { kind: 'unknown', what: `Код LOINC ${m[1]}` };
    }

    /* Вік і стать у запиті випадку: «O80 Z37.0 ж 30 р.», «P07.3 5 дн», «N40 ч вік 70» — для застережень
       віку й статі (case-notes.js). Беруться, лише якщо решта запиту — самі коди. */
    const flat = text.replace(/вік\s*[:·]?\s*(\d{1,3})(?!\d)(?!\s*(?:дн|доб|діб|ден))/gi, '$1р')
      .replace(/(\d{1,3})\s+(р\.?|рік|роки|років|дн\.?|днів|дні|день|доба|доби|діб)(?=[\s,;]|$)/gi, '$1$2');
    const parts = flat.split(/[\s,;]+/).filter(Boolean);
    if (parts.length === 1) {
      const c = PMG_SEARCH.code(parts[0]);
      if (RE_LOINC.test(c)) return { kind: 'loinc', code: c };
      // посада ЕСОЗ, якщо такого коду діагнозу немає (P8, P126; P13 — діагноз, посада через «посада P13»)
      if (RE_POS.test(c) && ESOZM.has(c) && !N25.has(c) && !DX[c]) return { kind: 'esoz', code: c };
    }
    const dx = [], iv = [], other = [], meta = {};
    for (const p of parts) {
      const low = p.toLowerCase().replace(/\.$/, '');
      let mm;
      if (/^(ж|жін|жінка|жіноча)$/.test(low)) { meta.sex = 'F'; continue; }
      if (/^(ч|чол|чоловік|чоловіча)$/.test(low)) { meta.sex = 'M'; continue; }
      if ((mm = low.match(/^(\d{1,3})(р|рік|роки|років)$/))) { meta.age = Number(mm[1]); continue; }
      if ((mm = low.match(/^(\d{1,3})(дн|днів|дні|день|доба|доби|діб)$/))) { meta.days = Number(mm[1]); continue; }
      const c = PMG_SEARCH.code(p);
      if (RE_ICD.test(c)) dx.push(c);
      else if (RE_ACHI.test(c)) iv.push(c);
      else other.push(p);
    }
    if (!other.length && (dx.length || iv.length)) {
      // «K12», «K11», «E62» — і рубрика НК 025, і ДСГ. Рубрика без четвертого знака в групування не йде
      // (у dx.json її немає), тож людина, найпевніше, шукає групу (23.11.2026).
      if (dx.length === 1 && !iv.length && GROUP.has(dx[0]) && !DX[dx[0]]) return { kind: 'drg', code: dx[0] };
      return { kind: 'case', dx, iv, meta };
    }
    if (parts.length === 1) {
      const c = PMG_SEARCH.code(parts[0]);
      if (RE_ESOZ.test(c) && ESOZM.has(c)) return { kind: 'esoz', code: c };
      if (GROUP.has(c)) return { kind: 'drg', code: c };
      if (RE_ESOZ.test(c)) return { kind: 'unknown', what: `Код послуги ЕСОЗ ${c}`, why: 'у довіднику, зібраному з документів НСЗУ, такого немає' };
    }
    // абзац або лист: якщо в ньому є хоч один код — перевіряємо коди, а не шукаємо за словами
    if (isText(text)) {
      const scan = scanText(text);
      if (scan.items.length) return { kind: 'text', text, scan };
    }
    return { kind: 'words', text };
  }

  // ── перевірка кодів у тексті ─────────────────────────────────────────
  /* Людина вставляє абзац або цілий лист — Кодер знаходить у ньому коди й про кожен каже,
     чи є він у своєму класифікаторі і як набраний. Розпізнаються коди, набрані великими
     літерами. Чи велика літера — кириличний двійник латинської, вирішує PMG_SEARCH.code:
     власної таблиці літер тут немає. Дати, номери листів, суми й телефони відсіюються
     межами (що стоїть упритул до запису) і контрольною цифрою LOINC. */
  const TXT_MIN = 7;                               // від скількох слів запит — це вже текст
  const AL = '0-9A-Za-zА-Яа-яІЇЄҐіїєґ';
  const UP = 'A-ZА-ЯІЇЄҐ';
  const RE_AL = new RegExp('[' + AL + ']');
  const ICD_SRC = '[' + UP + ']\\d{2}(?:\\.\\d{1,2})?';
  // порядок — це першість: запис, який забрав свій шматок тексту, нижчим у переліку не дістається
  const TEXT_PATTERNS = [
    ['odk', new RegExp('(?:ОДК|одк)\\s*№?\\s*(\\d{1,2}[' + UP + ']?)', 'g')],
    ['drgnum', /(?:ДСГ|дсг|DRG|drg)\s*[:№]?\s*(\d{3}(?:\.\d)?)/g],        // 801, 961.0 — лише після слова
    ['achi', /\d{5}-\d{2}/g],
    ['dash1', /\d{1,7}-\d/g],                                           // LOINC або обірваний код НК 026
    ['esoz', new RegExp('[' + UP + ']\\d{5}', 'g')],
    ['range', new RegExp('(' + ICD_SRC + ')\\s?-\\s?(' + ICD_SRC + ')', 'g')],
    ['drgx', new RegExp('[' + UP + ']\\d{2}(?:[' + UP + '](?:-\\d{2})?|-\\d{2}|-[' + UP + '])', 'g')],  // C16A, B06-01, B02-A
    ['icd', new RegExp(ICD_SRC, 'g')],
    ['pos', new RegExp('[' + UP + ']\\d{1,3}', 'g')],
  ];
  const RE_CTX_DRG = /(?:дсг|drg|діагностично-споріднен\S*\s+груп\S*)\s*[:«"“(№]?\s*$/i;
  const RE_CTX_GROUP = /груп\S{0,3}\s*[:«"“(]?\s*$/i;
  const RE_CTX_POS = /посад\S*\s*(?:есоз\s*)?[:«"“(]?\s*$/i;
  const RE_CTX_ESOZ = /(?:послуг\S*|есоз|esoz)\s*[:«"“(]?\s*$/i;
  const RE_CTX_LOINC = /(?:loinc|лоінк|лоїнк)[^.;\n]{0,24}$/i;
  const RE_CTX_VITAMIN = /(?:вітамін\S*|vitamin\S*|віт\.)\s*$/i;
  const RE_CHAIN = /^\s*(?:[,;/]|та|і|й|або|чи)?\s*$/i;                  // «ДСГ I10, I68 та B01»
  const KIND = { icd: 'НК 025', range: 'діапазон НК 025', achi: 'НК 026', drg: 'ДСГ', odk: 'ОДК',
    esoz: 'послуга ЕСОЗ', pos: 'посада ЕСОЗ', loinc: 'LOINC' };
  const KIND_ORDER = Object.keys(KIND);

  const isText = (s) => /\S\s*\n\s*\S/.test(s) || s.trim().split(/\s+/).filter(Boolean).length >= TXT_MIN;
  const plural = (n, f) => f[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 1 : 2];

  /* Контрольна цифра LOINC (алгоритм Луна). «3-5 днів» чи «стаття 351-1» її не проходять. */
  function luhn(code) {
    const [num, d] = code.split('-');
    let sum = 0;
    [...num].reverse().forEach((ch, i) => { let v = +ch; if (i % 2 === 0) { v *= 2; if (v > 9) v -= 9; } sum += v; });
    return (10 - sum % 10) % 10 === +d;
  }

  /* Що стоїть упритул до запису: «19198-08-26» і «10473/8-15-26» — номери листів, «2026-11-20» —
     дата, «В12-дефіцитна» — вітамін, а не коди. */
  function edges(kind, t, a, b, taken) {
    const p = t[a - 1] || '', n = t[b] || '', n2 = t[b + 1] || '';
    if (RE_AL.test(p) || RE_AL.test(n)) return false;
    if (kind === 'achi' || kind === 'dash1') {
      if (p === '-' || n === '-') return false;
      // після косої риски — лише якщо перед нею теж код втручання («30445-00/30446-00»)
      if (p === '/' && !(kind === 'achi' && taken.some((s) => s[1] === a - 1))) return false;
      if (kind === 'dash1' && (/[.,]/.test(p) || (/[.,]/.test(n) && /\d/.test(n2)))) return false;
      return true;
    }
    if (p === '-') return false;
    if (n === '.' && /\d/.test(n2)) return false;
    if (kind === 'icd' && n === '-' && RE_AL.test(n2)) return false;
    return true;
  }

  function icdCheck(code) {
    const e = N25.get(code);
    if (e) return { name: e.n, flags: [] };
    if (DX[code]) return { name: '', flags: [['ed11', 'немає в НК 025:2021, є в 11-му виданні']] };
    let up = code, near = null;
    while (up.length > 3 && !near) { up = up.slice(0, -1).replace(/\.$/, ''); if (N25.has(up)) near = [up]; }
    return { name: '', flags: [['none', 'коду немає в НК 025']], near };
  }

  function rangeItem(a, b) {
    const flags = [];
    const lo = a < b ? a : b, hi = (a < b ? b : a) + '￿';
    const plain = !a.includes('.') && !b.includes('.');
    let count = 0;
    for (const e of NK025) if (e.c >= lo && e.c <= hi && (!plain || e.c.length === 3)) count++;
    if (a > b) flags.push(['rev', 'межі діапазону переставлено']);
    const miss = [a, b].filter((c) => !N25.has(c) && !DX[c]);
    if (miss.length) flags.push(['end', (miss.length > 1 ? 'меж ' : 'межі ') + miss.join(' і ') + ' немає в НК 025']);
    return { kind: 'range', code: a + '-' + b, ends: [a, b].filter((c) => N25.has(c) || DX[c]), flags,
      name: `у діапазоні ${nf(count)} ${plain ? plural(count, ['рубрика', 'рубрики', 'рубрик']) : plural(count, ['код', 'коди', 'кодів'])} НК 025` };
  }

  /* Один знайдений запис → що це за код і що з ним не так. null — це не код. */
  function classify(c, lead, chained, prev, L, loincCtx) {
    const ctx = (re, name) => re.test(lead) || (chained && prev.ctx === name);
    const none = (kind, code, why, extra) => Object.assign({ kind, code, name: '', flags: [['none', why]] }, extra);
    if (c.kind === 'odk') {
      const o = ODKN.get(PMG_SEARCH.code(c.raw));
      return o ? { kind: 'odk', code: o.id, name: o.name, q: o.id, flags: [] }
        : none('odk', 'ОДК ' + c.raw, 'такої ОДК немає в Таблиці співставлення');
    }
    if (c.kind === 'drgnum') {
      const g = GROUP.get(c.raw);
      return g ? { kind: 'drg', code: g.c, name: g.t, q: 'ДСГ ' + g.c, flags: [], ctx: 'drg' }
        : none('drg', c.raw, 'такої діагностично-спорідненої групи немає', { ctx: 'drg' });
    }
    if (c.kind === 'achi') {
      const e = N26.get(c.raw);
      if (e) return { kind: 'achi', code: c.raw, name: e.n, q: c.raw, flags: [] };
      if (IV[c.raw]) return { kind: 'achi', code: c.raw, name: '', q: c.raw, flags: [['ed11', 'немає в НК 026:2021, є в 11-му виданні']] };
      return none('achi', c.raw, 'коду немає в НК 026', { near: NK026.filter((x) => x.c.startsWith(c.raw.slice(0, 6))).map((x) => x.c).slice(0, 8) });
    }
    if (c.kind === 'dash1') {
      const e = L && L.codes[c.raw];
      if (e) return { kind: 'loinc', code: c.raw, name: e.n, q: c.raw, flags: [], ctx: 'loinc' };
      const num = c.raw.split('-')[0];
      if (num.length === 5) {
        const full = [...new Set(NK026.map((x) => x.c).concat(Object.keys(IV)).filter((x) => x.startsWith(c.raw)))];
        if (full.length) {
          return { kind: 'achi', code: c.raw, name: '', near: full.slice(0, 8),
            flags: [['cut', 'обірваний код: після дефіса в НК 026 дві цифри']] };
        }
      }
      const unsure = { kind: 'loinc', code: c.raw, name: '', flags: [], ctx: 'loinc', loose: true };
      if (ctx(RE_CTX_LOINC, 'loinc')) {
        return luhn(c.raw) ? unsure : none('loinc', c.raw, 'такого коду LOINC не існує: не сходиться контрольна цифра', { ctx: 'loinc' });
      }
      return loincCtx && num.length >= 3 && luhn(c.raw) ? unsure : null;
    }
    if (c.kind === 'range') {
      const a = PMG_SEARCH.code(c.m[1]), b = PMG_SEARCH.code(c.m[2]);
      return RE_ICD.test(a) && RE_ICD.test(b) ? rangeItem(a, b) : null;
    }
    const code = PMG_SEARCH.code(c.raw);
    if (!/^[A-Z0-9.-]+$/.test(code)) return null;          // лишилась кирилиця без латинського двійника — це не код
    if (c.kind === 'esoz') {
      const e = ESOZM.get(code);
      if (e) return { kind: 'esoz', code, name: e.n, q: code, flags: [], ctx: 'esoz' };
      return ESOZ_LETTERS.has(code[0]) || ctx(RE_CTX_ESOZ, 'esoz')
        ? none('esoz', code, 'у довіднику ЕСОЗ, зібраному з документів НСЗУ, такого коду немає', { ctx: 'esoz' }) : null;
    }
    const hard = ctx(RE_CTX_DRG, 'drg');
    const drg = (g) => ({ kind: 'drg', code: g.c, name: g.t, q: 'ДСГ ' + g.c, flags: [], ctx: 'drg' });
    if (c.kind === 'drgx') {
      if (GROUP.has(code)) return drg(GROUP.get(code));
      const r = code.match(/^([A-Z])(\d{2})-(\d{2})$/);                // «I60-64» — скорочений діапазон
      if (r && !hard && +r[3] > +r[2]) return rangeItem(r[1] + r[2], r[1] + r[3]);
      return hard ? none('drg', code, 'такої діагностично-спорідненої групи немає', { ctx: 'drg' }) : null;
    }
    const pos = (ok) => (ok ? { kind: 'pos', code, name: ESOZM.get(code).n, q: 'посада ' + code, flags: [], ctx: 'pos' }
      : none('pos', code, 'такої посади в довіднику ЕСОЗ немає', { ctx: 'pos' }));
    if (c.kind === 'pos') {
      if (!RE_POS.test(code)) return null;
      const named = ctx(RE_CTX_POS, 'pos');
      // без слова «посада» — лише тризначні коди (P104): «P8» чи «Р2» можуть бути чим завгодно
      if (ESOZM.has(code) && (named || code.length === 4)) return pos(true);
      return named ? pos(false) : null;
    }
    // c.kind === 'icd'
    if (!RE_ICD.test(code) || RE_CTX_VITAMIN.test(lead)) return null;
    const bare = !code.includes('.');
    if (bare && GROUP.has(code) && (hard || RE_CTX_GROUP.test(lead))) return drg(GROUP.get(code));
    if (bare && hard) return none('drg', code, 'такої діагностично-спорідненої групи немає', { ctx: 'drg' });
    if (RE_POS.test(code) && ctx(RE_CTX_POS, 'pos')) return pos(ESOZM.has(code));
    const r = icdCheck(code);
    const absent = r.flags.some((f) => f[0] === 'none');
    if (bare && absent) {
      if (GROUP.has(code)) return drg(GROUP.get(code));
      if (RE_POS.test(code) && ESOZM.has(code)) return pos(true);
    }
    return { kind: 'icd', code, name: r.name, q: absent ? '' : code, flags: r.flags, near: r.near };
  }

  /** Усі коди в тексті. Повертає { items, mentions, wait, raw }: один запис на код, з лічильником згадок. */
  function scanText(raw) {
    const text = raw.replace(/[‐‑‒–—−]/g, '-').replace(/ /g, ' ');   // довжина рядка не міняється
    const taken = [], cands = [];
    const free = (a, b) => !taken.some((s) => a < s[1] && b > s[0]);
    for (const [kind, re] of TEXT_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        // у «ОДК 8» і «ДСГ 801» код — дужка в кінці, слово перед нею — лише ознака
        const led = kind === 'odk' || kind === 'drgnum';
        const str = led ? m[1] : m[0];
        const a = m.index + m[0].length - str.length, b = a + str.length;
        if (led && RE_AL.test(text[m.index - 1] || '')) continue;
        if (!free(a, b) || !edges(kind, text, a, b, taken)) continue;
        taken.push([a, b]);
        cands.push({ kind, a, b, raw: str, m });
      }
    }
    cands.sort((x, y) => x.a - y.a);

    // LOINC: назви — у витягу, який довантажується за потребою; після нього відповідь перемалюється
    const dashy = cands.filter((c) => c.kind === 'dash1');
    const wait = dashy.length ? !need('loinc') : false;
    const L = LAZY.loinc.data;
    const loincCtx = /loinc|лоінк|лоїнк/i.test(text) || dashy.some((c) => L && L.codes[c.raw]);

    const byKey = new Map();
    let prev = null, mentions = 0;
    for (const c of cands) {
      const lead = text.slice(Math.max(0, c.a - 60), c.a);
      const chained = !!prev && RE_CHAIN.test(text.slice(prev.b, c.a));
      const hit = classify(c, lead, chained, prev, L, loincCtx);
      if (!hit) continue;
      hit.b = c.b;
      prev = hit;
      mentions++;
      // кирилиця: запис після нормалізації відрізняється від набраного (ОДК і числові коди не чіпаємо)
      const typed = c.raw.toUpperCase().replace(/\s+/g, '');
      const cyr = !['odk', 'loinc', 'achi'].includes(hit.kind) && c.kind !== 'drgnum' && PMG_SEARCH.code(c.raw) !== typed
        ? [...typed].filter((ch) => ch.charCodeAt(0) > 127) : [];
      const key = hit.kind + '|' + hit.code;
      let it = byKey.get(key);
      if (!it) { it = Object.assign(hit, { n: 0, a: c.a, at: [c.a, c.b], cyrN: 0, cyrL: new Set() }); byKey.set(key, it); }
      it.n++;
      if (cyr.length) {
        if (!it.cyrN) it.at = [c.a, c.b];                  // у витягу показуємо місце з кирилицею
        it.cyrN++;
        cyr.forEach((ch) => it.cyrL.add(ch));
      }
    }
    const items = [...byKey.values()];
    for (const it of items) {
      if (!it.cyrN) continue;
      const l = [...it.cyrL];
      it.flags.push(['cyr', `набрано кирилицею: ${l.length > 1 ? 'літери' : 'літера'} ${l.map((x) => '«' + x + '»').join(', ')}` +
        (it.cyrN < it.n ? ` — у ${it.cyrN} з ${it.n} згадок` : '')]);
    }
    return { items, mentions, wait, raw };
  }

  /* Шматок тексту довкола коду — щоб знайти місце в листі. Лишається на екрані, нікуди не йде. */
  function snippet(raw, a, b) {
    let from = Math.max(0, a - 44), to = Math.min(raw.length, b + 44);
    if (from > 0) { const sp = raw.indexOf(' ', from); if (sp > -1 && sp < a) from = sp + 1; }
    if (to < raw.length) { const sp = raw.lastIndexOf(' ', to); if (sp >= b) to = sp; }
    const flat = (s) => esc(s.replace(/\s+/g, ' '));
    return `<span class="kr-snip">${from > 0 ? '…' : ''}${flat(raw.slice(from, a))}<mark>${esc(raw.slice(a, b))}</mark>${flat(raw.slice(b, to))}${to < raw.length ? '…' : ''}</span>`;
  }

  function renderText(p) {
    const s = p.scan;
    const row = (x) => {
      const bad = x.flags.length > 0;
      const near = (x.near || []).length
        ? ` <span class="kr-near">${x.flags.some((f) => f[0] === 'cut') ? 'повний код' : x.kind === 'icd' ? 'найближчий наявний код' : 'у цьому блоці є'}: ${
          x.near.map((c) => chip(c, c, ((x.kind === 'icd' ? N25 : N26).get(c) || {}).n)).join(' ')}</span>` : '';
      const ends = x.kind === 'range' && x.ends.length ? ` <span class="kr-near">межі: ${x.ends.map((c) => chip(c, c, (N25.get(c) || {}).n)).join(' ')}</span>` : '';
      const loose = x.loose ? ` ${tag('не перевірено')} у документах НСЗУ цього коду немає, а повного довідника Кодер не тримає.
        ${more('../classifiers/loinc.html?code=' + encodeURIComponent(x.code), 'перевірити в довіднику LOINC')}` : '';
      return `<div class="kr-row${bad ? ' kr-flagged' : ''}">${x.q ? chip(x.code, x.q, 'відкрити картку коду') : `<span class="kr-c">${esc(x.code)}</span>`}
        <span class="kr-t">${esc(x.name)} ${tag(KIND[x.kind])} ${x.n > 1 ? tag('згадок: ' + x.n) : ''}
          ${x.flags.map((f) => tag(f[1], 'kr-warn')).join(' ')}${near}${ends}${loose}${bad || x.loose ? snippet(s.raw, x.at[0], x.at[1]) : ''}</span></div>`;
    };
    const order = (x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || x.a - y.a;
    const bad = s.items.filter((x) => x.flags.length).sort((x, y) => x.a - y.a);
    const loose = s.items.filter((x) => !x.flags.length && x.loose).sort((x, y) => x.a - y.a);
    const fine = s.items.filter((x) => !x.flags.length && !x.loose).sort(order);
    const CAP = 200;
    const block = (title, list, cls) => (list.length ? `<section class="kr-found${cls ? ' ' + cls : ''}"><h2>${esc(title)} <span class="kr-src">${nf(list.length)}</span></h2>
      ${list.slice(0, CAP).map(row).join('')}${list.length > CAP ? `<p class="kr-fine">Показано перші ${CAP}.</p>` : ''}</section>` : '');
    const WHAT = [['none', 'немає в класифікаторі'], ['cut', 'обірваний'], ['cyr', 'набрано кирилицею'],
      ['ed11', 'лише в 11-му виданні'], ['end', 'межі діапазону немає'], ['rev', 'межі переставлено']];
    const parts = WHAT.map(([k, t]) => [t, bad.filter((x) => x.flags.some((f) => f[0] === k)).length]).filter((x) => x[1]);
    return `<section class="kr-found kr-text">
        <h2>Перевірка кодів у тексті <span class="kr-src">текст опрацьовано у вашому браузері: він нікуди не надсилається і не зберігається</span></h2>
        <p class="kr-tsum"><b>Знайдено кодів: ${nf(s.items.length)}</b>
          ${bad.length ? `<b class="kr-tbad">з вадою: ${nf(bad.length)}</b>` : '<b class="kr-tgood">вад не знайдено</b>'}
          ${s.mentions > s.items.length ? `<span class="kr-fine">згадок у тексті: ${nf(s.mentions)}</span>` : ''}</p>
        ${parts.length ? `<p class="kr-chips">${parts.map(([t, n]) => tag(`${t}: ${n}`, 'kr-warn')).join(' ')}</p>` : ''}
        ${loose.length ? `<p class="kr-fine">Не перевірено: ${nf(loose.length)} — схожі на коди LOINC, яких немає у витягу Кодера.</p>` : ''}
        ${s.wait ? '<p class="kr-fine">Завантажую назви лабораторних кодів…</p>' : ''}
        <p class="kr-fine">Кнопка з кодом відкриває його картку; назад веде кнопка «до перевірки тексту».</p>
      </section>` +
      block('З вадою', bad, 'kr-textbad') + block('Не перевірено', loose) + block('Без зауважень', fine) +
      `<p class="kr-fine">Кодер перевіряє, чи є код у класифікаторі і як його набрано. Чи доречний код у цьому місці тексту —
        не перевіряє. Коди, записані малими літерами, і коди втручань без дефіса в тексті не розпізнаються.
        ${bad.some((x) => x.kind === 'achi' && x.flags.some((f) => f[0] === 'none')) ? 'Повного переліку втручань 11-го видання в Кодері немає: код, якого немає в НК 026, звірте з джерелом.' : ''}</p>`;
  }

  // ── дані рівнів ──────────────────────────────────────────────────────
  const decode = (x) => (x < 0 ? { i: -x - 1, cond: true } : { i: x, cond: false });
  /* У dx.json ОДК записано ПОРЯДКОВИМ номером у core.odk (21 = «ОДК 21A», 22 = «ОДК 21B»),
     а в групах — порядковим номером у core.mdc. Власний номер ОДК беремо лише з об'єкта. */
  // рубрика без власного рядка в Таблиці («K25») бере ОДК своїх підкодів
  const rubOdk = (code) => (/^[A-Z]\d\d$/.test(code)
    ? [...new Set([].concat(...Object.keys(DX).filter((c) => c.startsWith(code + '.')).map((c) => DX[c][0])))] : []);
  const dxOdk = (code) => (DX[code] ? DX[code][0] : rubOdk(code)).map((i) => CORE.odk[i]).filter(Boolean);
  const groupOdk = (g) => (g.mdc || []).map((mi) => CORE.odk.find((o) => o.mdc === CORE.mdc[mi])).filter(Boolean);
  const inGrid = (g) => g && (g.a === 'appendix-1' || g.a === 'appendix-2');

  function dxGroups(code) {
    const d = DX[code];
    if (!d) return [];
    const list = d[3] === 0 ? d[2] : d[3];
    return list.map(decode).map((x) => CORE.groups[x.i]).filter(inGrid);
  }

  function ivGroupsIn(code, odks) {
    const rec = IV[code];
    if (!rec) return [];
    const want = odks.map((o) => o.mdc);
    return rec[1].map((i) => CORE.groups[i]).filter(inGrid)
      .filter((g) => !want.length || (g.mdc || []).some((mi) => want.includes(CORE.mdc[mi])));
  }

  /** Можливі групи випадку за Таблицею співставлення (не групер!). */
  function candidates(dx, ivs) {
    const odk = dxOdk(dx);
    if (!ivs.length) {
      return { groups: dxGroups(dx), rule: 'Втручань немає — група визначається основним діагнозом.' };
    }
    const set = new Map();
    let gi = false, known = 0;
    for (const c of ivs) {
      const rec = IV[c];
      if (!rec) continue;
      known++;
      if (rec[2]) gi = true;
      for (const g of ivGroupsIn(c, odk)) set.set(g.c, g);
    }
    if (set.size) return { groups: [...set.values()], rule: 'Втручання веде до цих груп у межах ОДК основного діагнозу.' };
    if (gi && GROUP.has('801')) {
      return { groups: [GROUP.get('801')], rule: 'Втручання загальне і не належить до ОДК діагнозу — група 801.' };
    }
    return {
      groups: dxGroups(dx),
      rule: known ? 'Втручання не веде до жодної групи в ОДК цього діагнозу — лишається група за діагнозом.'
        : 'Втручання не бере участі в групуванні — група за діагнозом.',
    };
  }

  /** Одна група на корінь (варіант «до 24 годин» ховаємо за основною), важчі — вище. */
  const roots = (groups) => {
    const seen = new Map();
    for (const g of groups) {
      const old = seen.get(g.root);
      if (!old || (old.sfx && !g.sfx)) seen.set(g.root, g);
    }
    return [...seen.values()].sort((a, b) => (b.k[0] || 0) - (a.k[0] || 0));
  };

  function limits(code, isIv) {
    const out = [];
    if (!VAL) return out;
    if (!isIv) {
      const age = VAL.ageDx.find((x) => x[0] === code);
      if (age && VAL.ageUa[age[1]]) out.push('вік: ' + VAL.ageUa[age[1]].join(', '));
      const sex = VAL.sexDx.find((x) => x[0] === code);
      if (sex) out.push(sex[1] === 'FEML' ? 'лише жінки' : 'лише чоловіки');
      if (VAL.exclUncond.includes(code)) out.push('як супутній тяжкості випадку не підвищує');
    } else {
      const sex = VAL.sexIv.find((x) => x[0] === code);
      if (sex) out.push(sex[1] === 'FEML' ? 'лише жінки' : 'лише чоловіки');
      if (VAL.obstIv.includes(code)) out.push('акушерське втручання');
    }
    return out;
  }

  function calc(g, extra) {
    try {
      return PMG_TARIFF.calcCase(g, CORE, Object.assign({ share: true, balance: true }, COND, extra));
    } catch (e) { return null; }
  }

  // ── розмітка ─────────────────────────────────────────────────────────
  const chip = (code, q, title) =>
    `<button type="button" class="kr-code" data-q="${esc(q || code)}"${title ? ` title="${esc(title)}"` : ''}>${esc(code)}</button>`;
  const more = (href, text) => `<a class="kr-go" href="${esc(href)}">${esc(text)} →</a>`;
  const tag = (t, cls) => `<span class="kr-tag${cls ? ' ' + cls : ''}">${esc(t)}</span>`;

  function level(key, body, opts) {
    const i = LEVELS.findIndex((l) => l[0] === key);
    if (hidden.has(key)) return '';
    const o = opts || {};
    return `<section class="kr-level${o.entry ? ' kr-entry' : ''}${o.empty ? ' kr-empty' : ''}" data-level="${key}">
      <div class="kr-n" aria-hidden="true">${i + 1}</div>
      <div class="kr-body">
        <h2>${esc(LEVELS[i][1])}${o.entry ? ' <span class="kr-entrytag">вхід</span>' : ''}
          ${o.src ? `<span class="kr-src">${esc(o.src)}</span>` : ''}</h2>
        ${body}
      </div>
    </section>`;
  }

  function dxLine(code) {
    const e = N25.get(code);
    const inChain = !!DX[code];
    const tags = [];
    if (!e) tags.push(tag(inChain ? 'немає в НК 025:2021, є в 11-му виданні' : 'немає в НК 025', 'kr-warn'));
    limits(code, false).forEach((t) => tags.push(tag(t)));
    return `<div class="kr-row"><span class="kr-c">${esc(code)}</span>
      <span class="kr-t">${esc(e ? e.n : 'назви в класифікаторі немає')} ${tags.join(' ')}</span></div>`;
  }

  function ivLine(code) {
    const e = N26.get(code);
    const rec = IV[code];
    const tags = [];
    if (!e) tags.push(tag(rec ? 'немає в НК 026:2021, є в 11-му виданні' : 'немає в НК 026', 'kr-warn'));
    if (e && e.pk && e.pk.length) tags.push(tag('пакети: ' + e.pk.join(', ')));
    if (rec && rec[2]) tags.push(tag('загальне втручання'));
    if (!rec) tags.push(tag('у групуванні не бере участі'));
    limits(code, true).forEach((t) => tags.push(tag(t)));
    return `<div class="kr-row"><span class="kr-c">${esc(code)}</span>
      <span class="kr-t">${esc(e ? ivName(code) : 'назви в класифікаторі немає')} ${tags.join(' ')}</span></div>`;
  }

  function odkBlock(odks) {
    if (!odks.length) return '<p class="kr-none">Діагноз не віднесено до жодної ОДК Таблиці співставлення.</p>';
    return odks.map((o) => `<div class="kr-row">${chip(o.id, o.id)}
        <span class="kr-t">${esc(o.name)} ${tag(nf(o.n) + ' діагнозів')}</span></div>`).join('');
  }

  function drgRows(groups) {
    return groups.map((g) => {
      const k = g.k || [];
      const extra = [];
      if (k[1] != null) extra.push('діти ' + kf(k[1]));
      if (k[2] != null) extra.push('травма ' + kf(k[2]));
      const variant = CORE.groups.some((x) => x.root === g.root && x.sfx) && !g.sfx ? tag('є варіант «до 24 годин»') : '';
      return `<div class="kr-row">${chip(g.c, 'ДСГ ' + g.c)}
        <span class="kr-t">${esc(g.t)} ${tag('вага ' + kf(k[0]))} ${extra.map((x) => tag(x)).join(' ')}
          ${tag(CORE.appendixLabel[g.a] || g.a)} ${variant}</span></div>`;
    }).join('');
  }

  function serviceRows(groups, extraIds) {
    const codes = new Set(groups.map((g) => g.root));
    const rows = SVC.filter((s) => s.c && codes.has(s.c));
    let html = rows.map((s) => `<div class="kr-row"><span class="kr-c">${esc(s.c)}</span>
      <span class="kr-t">${esc(s.n)} ${s.p.map((p) => chip('пакет ' + p, 'пакет ' + p)).join(' ')}
        ${more('../mapping/index.html?service=' + s.i, 'рядок Таблиці')}</span></div>`).join('');
    const others = (extraIds || []).map((i) => SVC[i]).filter((s) => s && !rows.includes(s));
    if (others.length) {
      html += `<details class="kr-fold"${rows.length ? '' : ' open'}><summary>${rows.length ? 'Ще ' : ''}${nf(others.length)} ${others.length === 1 ? 'послуга' : 'послуг'} Таблиці з цим кодом</summary>` +
        others.slice(0, 40).map((s) => `<div class="kr-row"><span class="kr-c">${esc(s.c || '—')}</span>
          <span class="kr-t">${esc(s.n.length > 150 ? s.n.slice(0, 150) + '…' : s.n)} ${s.p.map((p) => tag('пакет ' + p)).join(' ')}</span></div>`).join('') +
        '</details>';
    }
    return html || '<p class="kr-none">Послуги Таблиці співставлення для цих груп не знайдено.</p>';
  }

  /* Додаток 3 до наказу № 377: чи підпадає випадок під коефіцієнт 0,6 (п. 38 пп. 13) у групі g. Лише тим, хто ввійшов.
     Діагноз - основний; виняток «лише для 4 пакету», вік і коди Y36 / Y96 - з таблиці Додатка. Втручання - окремо
     (sure: false): Додаток не каже, як рахувати випадок, де поруч є втручання поза переліком. */
  function ambAssoc(g, c) {
    if (!c || !signedIn() || !need('n377') || !LAZY.n377.data) return null;
    const amb = LAZY.n377.data.amb, pk = (g.p || []).map(String), meta = c.meta || {};
    const kid = meta.days != null ? true : meta.age != null ? meta.age < 18 : null;
    const military = (c.dx || []).some((x) => /^Y(36|96)/.test(x));
    const d = c.dx && c.dx.length ? amb.get(c.dx[0]) : null;
    if (d && pk.some((p) => (d.pkg4_only ? [String(d.pkg4_only)] : d.packages).includes(p))) {
      if (kid ? d.children : d.adults && !military) {
        return { sure: true, code: d.code, except: [d.children || kid === false ? '' : 'дітей', kid ? '' : 'дорослих із кодами Y36 чи Y96'].filter(Boolean) };
      }
    }
    const iv = (c.iv || []).find((x) => amb.has(x));
    if (iv && !kid && !military && pk.some((p) => p === '3' || p === '47')) {
      return { sure: false, code: iv, except: [kid === false ? '' : 'дітей', 'пацієнтів із кодами Y36 чи Y96'].filter(Boolean) };
    }
    return null;
  }

  // те саме одним рядком - у переліках пошуку й темах
  function ambShort(g, dx) {
    const a = COND.amb_assoc ? null : ambAssoc(g, { dx: [dx] }), low = a && a.sure ? calc(g, { amb_assoc: true }) : null;
    return low ? ` (з × 0,6 - ${nf(low.total, 2)} грн)` : '';
  }

  function ambRow(g, a, plain) {
    const low = calc(g, { amb_assoc: true });
    if (!low) return '';
    const sum = (x) => nf(x.perDay.length ? x.grand : x.total, 2) + ' грн';
    const src = more('../algorithms/index.html?code=' + encodeURIComponent(a.code), 'наказ № 377, Додаток 3');
    const but = a.except.length ? ` Не стосується: ${a.except.join(', ')}.` : '';
    return a.sure
      ? `<b class="kr-sum">${sum(low)}</b> <span class="kr-formula">${esc(PMG_TARIFF.formulaText(low))}</span>
          <span class="kr-condwarn">${esc(a.code)} - амбулаторно-асоційований стан: до ваги групи застосовано × 0,6
            (п. 38 пп. 13).${but} Без коефіцієнта: ${sum(plain)}.</span>${src}`
      : `<b class="kr-sum">${sum(plain)}</b> <span class="kr-formula">${esc(PMG_TARIFF.formulaText(plain))}</span>
          <span class="kr-condwarn">${esc(a.code)} є в переліку амбулаторно-асоційованих втручань. З коефіцієнтом 0,6
            (п. 38 пп. 13): <b>${sum(low)}</b>.${but} Чи застосовано коефіцієнт, видно у звіті про оплату.</span>${src}`;
  }

  function tariffRows(groups, c) {
    const active = Object.keys(COND).length;
    return groups.map((g) => {
      const res = calc(g);
      if (!res) return '';
      const amb = COND.amb_assoc ? null : ambAssoc(g, c);
      const per = res.perDay.map((p) => `<span class="kr-formula">+ ${esc(p.f.label)}: ${p.days} ${days(p.days)} × ${kf(p.f.value)} × ${nf(res.rate)}
        = ${nf(p.sum, 2)} грн — поверх випадку, без частки застосування</span>`).join('');
      const warn = res.unknown.map((u) => `<span class="kr-condwarn">Не враховано «${esc(u.f.label)}»: ${esc(u.why)}.</span>`).join('');
      return `<div class="kr-row"><span class="kr-c">${esc(g.c)}</span>
        <span class="kr-t">${amb ? ambRow(g, amb, res) : `<b class="kr-sum">${nf(res.perDay.length ? res.grand : res.total, 2)} грн</b>
          <span class="kr-formula">${esc(PMG_TARIFF.formulaText(res))}</span>`}${per}${warn}</span></div>`;
    }).join('') + condPanel(groups[0]) + (active
      ? `<p class="kr-fine">Сума з позначеними умовами. Чи має заклад право на коефіцієнт, визначають умови
          пункту 38 і договір — Кодер цього не перевіряє.</p>`
      : `<p class="kr-fine">Базова сума: ставка ${nf(CORE.rate.case)} грн × вага × частка застосування.
          Вік, травму, тривалість лікування чи інтенсивну терапію додають «Умови випадку».</p>`);
  }

  /* «Умови випадку» — перемикачі коефіцієнтів пункту 38. Перелік, значення й підписи
     беруться з core.json (постанова 1808), рахує pmg-tariff.js; тут лише форма. */
  function condPanel(g) {
    if (!g) return '';
    const pk = new Set(g.p || []);
    const items = CORE.factors.map((f) => {
      if (f.stage === 'final' || !['mul', 'addw', 'altw_days', 'rateday'].includes(f.kind)) return '';
      const otherPkg = f.packages && f.packages.length && pk.size && !f.packages.some((p) => pk.has(p));
      const noCol = f.kind === 'addw' && g.k[f.column] == null;
      const noDrg = f.drg && !f.drg.includes(g.c);
      const noShort = f.kind === 'altw_days' && !(CORE.shortStay && CORE.shortStay[g.root || g.c]);
      const off = otherPkg || noCol || noDrg || noShort;
      const why = otherPkg ? `лише ${f.packages.length > 1 ? 'пакети' : 'пакет'} ${f.packages.join(', ')}`
        : noCol ? `для ${g.c} у додатку значення немає`
        : noDrg ? `лише ДСГ ${f.drg.join(', ')}`
        : noShort ? `для ${g.c} значення не відновлено` : '';
      const id = esc(f.id), v = off ? '' : COND[f.id], dis = off ? ' disabled' : '';
      let ctl, val = '';
      if (f.kind === 'mul' && f.options) {
        ctl = `<select data-cond="${id}"${dis}><option value="">ні</option>${f.options.map((o) =>
          `<option value="${o.value}"${Number(v) === o.value ? ' selected' : ''}>${esc(o.label)} × ${kf(o.value)}</option>`).join('')}</select>`;
      } else if (f.kind === 'mul' || f.kind === 'addw') {
        ctl = `<input type="checkbox" data-cond="${id}"${v ? ' checked' : ''}${dis}>`;
        val = f.kind === 'mul' ? `× ${kf(f.value)}` : (g.k[f.column] != null ? `+ ${kf(g.k[f.column])} до ваги` : '');
      } else {
        ctl = `<input type="number" min="0" max="${f.max_days || 30}" step="1" inputmode="numeric" placeholder="діб"
          data-cond="${id}" value="${v ? esc(v) : ''}"${dis}>`;
        val = f.kind === 'rateday'
          ? `${kf(f.value)} ставки за добу${f.from_day ? `, з ${f.from_day}-ї доби` : ''}${f.max_days ? `, не більше ${f.max_days}` : ''}`
          : 'замість ваги: за втручання + за кожен день';
      }
      return `<label class="kr-conditem${off ? ' kr-off' : ''}" title="${esc(f.note || '')}">${ctl}
        <span><b>пп. ${esc(f.sub)}</b> ${esc(f.label)}${val ? ` <i>${esc(val)}</i>` : ''}${why ? ` <em>${esc(why)}</em>` : ''}</span></label>`;
    }).join('');
    const n = Object.keys(COND).length;
    return `<details class="kr-cond" id="krCond"${condOpen || n ? ' open' : ''}>
      <summary>Умови випадку${n ? ` · позначено ${n}` : ' — вік, травма, тривалість, інтенсивна терапія'}</summary>
      <div class="kr-condgrid">${items}</div>
      <p class="kr-fine">Тут не рахується: кілька операцій при травмі чи на парних органах (пп. 11) — який коефіцієнт
        ділиться, визначають алгоритми НСЗУ; кардіохірургічні ваги додатка 2 (пп. 15) — це окремий рядок групи.
        Коефіцієнти короткого лікування (пп. 9-10) відновлено з фактичних оплат, у постанові їх немає.
        ${n ? '<button type="button" class="kr-reset" data-cond-reset>скинути умови</button>' : ''}</p>
    </details>`;
  }

  /* «Чому саме ця група» до кінця: щабель і всі кандидати групера — те, що раніше було лише на сторінці
     «Групер ДСГ» (з 18.12.2026). Перелік будує сам grouper.js (candidateList), Кодер лише малює. Згорнуто:
     спершу група й причини. */
  function exactCands(ex) {
    if (!EXACT || !EXACT.candidateList) return '';
    const list = EXACT.candidateList(ex);
    if (!list.length) return '';
    const tier = EXACT.tierName ? EXACT.tierName(ex) : '';
    const TAG = { win: tag('обрано'), grid: tag('поза сіткою 1808', 'kr-warn'), tier: tag('поза щаблем') };
    const rows = list.map((x) => `<div class="kr-row${x.status && x.status !== 'win' ? ' kr-off' : ''}">
        <span class="kr-c">${esc(x.code)}${x.to !== x.code ? ' → ' + esc(x.to) : ''}</span>
        <span class="kr-t">${esc(x.name || '—')}${x.from.length ? ` <i class="kr-fine">${esc(x.from.join(' · '))}</i>` : ''} ${TAG[x.status] || ''}</span></div>`).join('');
    const odk = (ex.mdcs || []).length ? `ОДК ${ex.mdcs.join(', ')}` : '';
    return `<details class="kr-fold"><summary>Усі кандидати групера: ${list.length}${tier ? ` · ${esc(tier)}` : ''}</summary>
      ${odk ? `<p class="kr-fine">${esc(odk)}${tier ? `; групу обрано в межах щабля «${esc(tier)}»` : ''}.</p>` : ''}
      <p class="kr-fine">Звідки кожен кандидат: основний діагноз, супутній чи втручання. «Поза щаблем» — кандидат є,
        але в цьому щаблі не змагається; «поза сіткою 1808» — групи немає серед груп постанови.</p>${rows}</details>`;
  }

  /* Рівень «Групер»: точна група для тих, хто ввійшов, інакше — попередня за Таблицею. */
  /* Перевірка комбінації — колишній режим B «Інструментів ДСГ» (у Кодері з 18.12.2026): які групи втручань
     відсічено умовою за ОДК основного діагнозу (саме тому випадок іде в 801 чи в іншу групу) і скільки дав би той
     самий діагноз без операції. Інверсія — операція оплачується дешевше, ніж лікування без неї. Пороги аномалій
     моделі (розкид, «дешева хірургія» по всій сітці) лишаються в «Інструментах ДСГ»: це аналітика моделі, не випадку. */
  function comboCheck(dx, ivs, pick) {
    if (!pick || !ivs.length || !DX[dx]) return '';
    const own = dxOdk(dx);
    const ownMdc = new Set(own.map((o) => o.mdc));
    const by = new Map();
    const cut = [];
    for (const c of ivs) {
      for (const g of (IV[c] ? IV[c][1] : []).map((i) => CORE.groups[i]).filter(inGrid)) {
        if (g.root === pick.root || !(g.mdc || []).length) continue;
        if (g.mdc.some((mi) => ownMdc.has(CORE.mdc[mi]))) continue;
        if (!by.has(g.root)) { by.set(g.root, new Set()); cut.push(g); }
        by.get(g.root).add(c);
      }
    }
    const sum = (g) => { const r = calc(g); return r ? r.total : 0; };
    const cutRows = roots(cut).map((g) => `<div class="kr-row kr-off">${chip(g.c, 'ДСГ ' + g.c)}
        <span class="kr-t">${esc(g.t)} <i class="kr-fine">за кодом ${esc([...by.get(g.root)].join(', '))} · потребує ${esc(groupOdk(g).map((o) => o.id).join(' або ') || 'іншої ОДК')}</i></span></div>`).join('');
    // без операції — лише групи без переліку втручань (ni = 0): F10 при інфаркті вимагає стентування
    const med = roots(dxGroups(dx)).filter((g) => g.root !== pick.root && !g.ni).sort((a, b) => sum(b) - sum(a));
    const best = med[0];
    const inversion = best && sum(pick) > 0 && sum(pick) < sum(best);
    let html = '';
    if (cutRows) {
      html += `<details class="kr-fold"${pick.root === '801' ? ' open' : ''}><summary>Відсічено умовою за ОДК: ${roots(cut).length}</summary>
        <p class="kr-fine">Код втручання є в переліку цих груп, але група вимагає іншої ОДК основного діагнозу; діагноз
          ${esc(dx)} — ${esc(own.map((o) => o.id).join(', ') || 'поза ОДК')}.${pick.root === '801' ? ' Тому випадок іде в 801.' : ''}</p>${cutRows}</details>`;
    }
    if (med.length) {
      html += `<details class="kr-fold"><summary>Той самий діагноз без операції: ${med.slice(0, 3).map((g) => esc(g.root)).join(', ')}${med.length > 3 ? '…' : ''}</summary>
        ${med.slice(0, 8).map((g) => `<div class="kr-row">${chip(g.c, 'ДСГ ' + g.c)}<span class="kr-t">${esc(g.t)} ${tag(nf(sum(g), 2) + ' грн')}</span></div>`).join('')}</details>`;
    }
    if (inversion) {
      html += `<div class="kr-flag kr-flag-warn"><b>Інверсія.</b> Випадок з операцією (${esc(pick.root)} — ${nf(sum(pick), 2)} грн)
        оплачується дешевше, ніж той самий діагноз без неї (${esc(best.root)} — ${nf(sum(best), 2)} грн).
        <span class="kr-src">постанова № 1808, додатки 1 і 2; Таблиця співставлення</span></div>`;
    }
    return html ? `<div class="kr-combo"><p class="kr-fine"><b>Перевірка комбінації.</b></p>${html}</div>` : '';
  }

  function grouperBlock(ex, exGroup, cand, table, addDx, gs) {
    const byTable = `<p>${esc(cand.rule)}</p>` +
      (table.length > 1 ? `<p class="kr-fine">Можливих груп ${table.length}. Котру з них обере ЕСОЗ, визначають правила групування.</p>` : '');
    // Опис моделі групера (до 18.12.2026 — окрема сторінка «Групер ДСГ»): як вирішує, точність, межі.
    const ab = EXACT && EXACT.about ? EXACT.about() : null;
    const link = ab ? `<details class="kr-fold"><summary>Як працює групер: порядок вибору, точність, межі</summary>
        <div class="kr-about"><p class="kr-fine"><b>Для службового користування.</b> Це реконструкція логіки групування з
          відкритих додатків AR-DRG і Таблиці співставлення, перевірена на фактично згрупованих випадках. Це не офіційний
          групер НСЗУ і не підстава для рішень щодо оплати.</p>
        <p><b>Як приймається рішення</b></p><ol>${ab.how}</ol>
        ${ab.meta}
        <p><b>Чого групер не вміє</b></p><ul>${ab.limits}</ul>
        <p class="kr-fine">${esc(ab.version)}</p></div></details>` : '';
    if (ex && exGroup) {
      const stamp = [exactInfo.version ? 'версія правил ' + exactInfo.version : '',
        exactInfo.uploaded ? 'оновлено ' + new Date(exactInfo.uploaded).toLocaleDateString('uk-UA') : ''].filter(Boolean).join(', ');
      return `<p class="kr-exact">${chip(exGroup.c, 'ДСГ ' + exGroup.c)} <b>${esc(exGroup.t)}</b> ${tag('точне групування')}</p>
        <ul class="kr-why">${(ex.why || []).map((w) => `<li><b>${esc(w.rule)}.</b> ${esc(w.text)}</li>`).join('')}</ul>
        <p class="kr-fine">Групу визначено правилами групера з урахуванням супутніх діагнозів${stamp ? ' (' + esc(stamp) + ')' : ''}.
          Це відтворення логіки ЕСОЗ, звірене на фактично згрупованих випадках; остаточну групу визначає ЕСОЗ.</p>${exactCands(ex)}${link}`;
    }
    if (gs) {
      const why = ex && ex.group ? `<p class="kr-fine">Групер дав групу ${esc(ex.group)}, але в сітці постанови № 1808 її немає.</p>`
        : ex && ex.error ? `<p class="kr-fine">${esc(ex.error)}</p>` : '';
      const sec = addDx.length && !EXACT ? ' Супутні діагнози тут не враховано: інколи саме вони змінюють групу.' : '';
      const who = exactState === 'loading' ? ' Завантажую правила групера…'
        : EXACT ? '' : ' Точну групу з урахуванням супутніх діагнозів Кодер показує тим, хто ввійшов у портал.';
      return `${why}<p class="kr-exact">${chip(gs.g.c, 'ДСГ ' + gs.g.c)} <b>${esc(gs.g.t)}</b> ${tag('ймовірна група')}</p>
        <ul class="kr-why">${guessWhy(gs).map(([r, t]) => `<li><b>${esc(r)}.</b> ${esc(t)}</li>`).join('')}</ul>
        <p class="kr-fine">Групу обрано правилами ієрархії AR-DRG за кодами випадку (спільний модуль case-guess.js). На 60 740
          хірургічних випадках пакета 3 вона збіглася з фактичною групою ЕСОЗ у 93,5 % (звірка 18.12.2026); остаточну
          групу визначає ЕСОЗ.${sec}${who}</p>
        ${EXACT ? link : ''}`;
    }
    if (ex && ex.group) {
      return `<p class="kr-fine">Групер дав групу ${esc(ex.group)}, але в сітці постанови № 1808 її немає. Нижче — групи за Таблицею співставлення.</p>${byTable}${link}`;
    }
    if (ex && ex.error) return `<p class="kr-fine">${esc(ex.error)} Нижче — групи за Таблицею співставлення.</p>${byTable}${link}`;
    const sec = addDx.length ? '<p class="kr-fine">Супутні діагнози тут не враховано: інколи саме вони змінюють групу.</p>' : '';
    const note = exactState === 'loading' ? '<p class="kr-fine">Завантажую правила групера…</p>'
      : exactState === 'error' ? `<p class="kr-fine">Правила групера не завантажились (${esc(exactInfo.error || 'помилка')}); показано групи за Таблицею.</p>`
      : '<p class="kr-fine">Точну групу з урахуванням супутніх діагнозів Кодер показує тим, хто ввійшов у портал.</p>';
    return byTable + sec + note;
  }

  /* Застереження до випадку — спільний модуль case-notes.js (перенесено з «Кодування випадку»):
     код прояву за «хрестиком і зірочкою», правила перевибору основного стану MB1/MB3/MB4, наслідки поруч
     із гострим станом, вік і стать. Вік і стать беруться із запиту («ж 30 р.»); без них — лише суперечності
     між самими кодами. Стоїть одразу під діагнозом: це відповідь на «чи правильно закодовано», не довідка. */
  let NOTES_E = null, NOTES_D = null;
  function notesE() {
    const dual = LAZY.dual.data || null;
    if (!NOTES_E || NOTES_D !== dual) {
      NOTES_E = PMG_CASE_NOTES.create({ dx: DX, val: VAL, dual, engine: GUESS });
      NOTES_D = dual;
    }
    return NOTES_E;
  }

  function caseWarn(dx, addDx, ivs, meta) {
    if (!window.PMG_CASE_NOTES || (!DX[dx] && !N25.has(dx))) return '';
    need('dual');
    const N = notesE();
    const all = [dx].concat(addDx);
    const st = Object.assign({ share: true, balance: true }, COND);
    const has = meta.age != null || meta.days != null || !!meta.sex;
    const notes = [].concat(N.dual(dx), N.mb(dx, addDx, ivs, st), N.sequelae(all),
      has ? N.flags(all, ivs, meta.age != null ? meta.age : null, meta.days != null ? meta.days : null, meta.sex || null, { noUncond: true })
        : N.inner(all, ivs));
    const who = [meta.age != null ? meta.age + ' р.' : '', meta.days != null ? meta.days + ' дн.' : '',
      meta.sex ? (meta.sex === 'F' ? 'жіноча стать' : 'чоловіча стать') : ''].filter(Boolean).join(', ');
    if (!notes.length) {
      return who ? `<p class="kr-fine kr-caseinfo">Вік і стать із запиту: ${esc(who)} — конфліктів з кодами випадку немає.</p>` : '';
    }
    return `<section class="kr-flags" aria-label="Застереження до випадку">
      <p class="kr-flags-h">Застереження до випадку${who ? ` · ${esc(who)}` : ''}</p>
      ${notes.map((n) => `<div class="kr-flag kr-flag-${n.tone}">${n.html}${n.src ? ` <span class="kr-src">${esc(n.src)}</span>` : ''}</div>`).join('')}
      ${more('../algorithms/mkh10.html', 'правила вибору основного стану — МКХ-10, том 2')}
    </section>`;
  }

  // ── відповіді ────────────────────────────────────────────────────────
  function renderCase(p) {
    const dx = p.dx[0];
    const addDx = p.dx.slice(1);
    const ivs = p.iv;
    let html = '';
    const q = encodeURIComponent($('krQ').value.trim());

    if (dx) {
      const d = DX[dx];
      const cand = candidates(dx, ivs);
      const table = roots(cand.groups);
      const ex = exact(dx, addDx, ivs);
      const exGroup = ex && ex.group
        ? roots(CORE.groups.filter((g) => g.root === ex.group && inGrid(g)))[0] : null;
      const gs = exGroup ? null : guess(dx, ivs);
      const pick = exGroup || (gs && gs.g);
      const groups = pick ? [pick] : table;
      const others = pick ? table.filter((g) => g.root !== pick.root) : [];
      html += level('dx', dxLine(dx) +
        (addDx.length ? `<p class="kr-fine">Супутні:</p>${addDx.map(dxLine).join('')}` : '') +
        `<div id="krNotes" class="kr-notes"></div>` +
        more('../classifiers/index.html?code=' + encodeURIComponent(dx), 'паспорт коду в НК 025'),
        { entry: true, src: 'НК 025:2021' });
      const head = html + caseWarn(dx, addDx, ivs, p.meta || {});
      html = '';
      html += level('odk', odkBlock(dxOdk(dx)), { src: 'Таблиця співставлення, таблиця 2' });
      html += level('iv', ivs.length ? ivs.map(ivLine).join('') +
        more('../classifiers/nk026.html?code=' + encodeURIComponent(ivs[0]), 'паспорт коду в НК 026')
        : '<p class="kr-none">Втручання не вказано. Допишіть код НК 026 через пробіл — побачите хірургічну групу.</p>',
        { src: 'НК 026:2021', empty: !ivs.length, entry: !!ivs.length });
      html += level('grouper', grouperBlock(ex, exGroup, cand, table, addDx, gs),
        { src: exGroup ? 'точно, за правилами групування' : gs ? 'ймовірно, за ієрархією AR-DRG' : 'попередньо, за Таблицею співставлення' });
      html += level('drg', groups.length ? drgRows(groups) +
          (others.length ? `<details class="kr-fold"><summary>Інші групи, можливі за Таблицею співставлення: ${others.length}</summary>${drgRows(others)}</details>` : '') +
          comboCheck(dx, ivs, pick)
        : !DX[dx] && N25.has(dx) ? `<p class="kr-none">${esc(dx)} — рубрика: групу визначає повний код діагнозу. ${rubricKids(dx)}</p>`
        : '<p class="kr-none">Цей діагноз не веде до жодної групи з вагою в постанові.</p>',
        { src: 'постанова № 1808, додатки 1 і 2' });
      html += level('service', serviceRows(groups, BY_ICD[dx]), { src: 'Таблиця співставлення, таблиця 1' });
      html += level('tariff', groups.length ? tariffRows(groups, p)
        : '<p class="kr-none">Немає групи — немає суми.</p>', { src: 'постанова № 1808, пункти 34 і 38' });
      /* Стан, який постанова прямо називає в критеріях паліативної послуги (R40.3 — апалічний синдром, Z99.1 — ШВЛ…).
         Без втручань людина питає саме про це, а сума ДСГ пакета 4 першою читається як відповідь (14.12.2026):
         спершу паліатив, стаціонарний ланцюжок — згорнуто. З втручанням — звичайний випадок, паліатив нижче. */
      const pal = palBlocks(dx);
      if (pal && !ivs.length && !addDx.length) {
        const inpatient = groups.length
          ? `група ${groups.slice(0, 3).map((g) => g.root).join(', ')}`
          : 'груп із вагою в постанові цей діагноз не дає';
        return head + pal + `<details class="kr-fold kr-inpatient"><summary>Стаціонарний випадок за ДСГ: ${esc(inpatient)}</summary>${html}</details>`;
      }
      /* Діагноз із Додатка 4 до наказу № 377: питають, як його обліковують амбулаторно. Якщо груп із вагою він не дає,
         сім рівнів зі словами «немає групи - немає суми» згортаємо - як і для паліативу. */
      const prev = prev377(dx);
      if (prev && !pal && !ivs.length && !addDx.length && !groups.length && LAZY.n377.data && LAZY.n377.data.prev.has(dx)) {
        return head + prev + `<details class="kr-fold kr-inpatient"><summary>Стаціонарний випадок за ДСГ: груп із вагою в постанові цей діагноз не дає</summary>${html}</details>`;
      }
      return head + prev + html + pal + ivs.slice(0, 3).map(rules377).join('') + ivIn9(ivs);
    }

    // лише втручання
    const groups = roots([].concat(...ivs.map((c) => ivGroupsIn(c, []))));
    const odk = [...new Set([].concat(...groups.map(groupOdk)))];
    /* Код із переліку пакета 9 (кольпоскопія, біопсія, ендоскопія): людина питає, де і як його обліковують
       амбулаторно. Сім рівнів стаціонарного випадку без діагнозу дають тут гіпотетичну групу й суму, яких
       ніхто не отримає, — тому спершу пряма відповідь, а ланцюжок згорнуто (30.11.2026). */
    const ambReady = need('amb');
    const in9 = ambReady && LAZY.amb.data ? ivs.filter((c) => LAZY.amb.data.byCode.has(c)).slice(0, 3) : [];
    if (!ambReady || in9.length) {
      const head = level('iv', ivs.map(ivLine).join('') + `<div id="krNotes" class="kr-notes"></div>` +
        more('../classifiers/nk026.html?code=' + encodeURIComponent(ivs[0]), 'паспорт коду в НК 026'),
        { entry: true, src: 'НК 026:2021' });
      if (!ambReady) return head + '<p class="kr-fine">Перевіряю, чи є код у переліку пакета 9…</p>';
      const chain = level('odk', odk.length ? `<p class="kr-fine">Втручання працює в цих ОДК:</p>` + odkBlock(odk)
          : '<p class="kr-none">Втручання не належить до жодної ОДК.</p>', { src: 'Таблиця співставлення' }) +
        level('drg', groups.length ? drgRows(groups) : '<p class="kr-none">Втручання не веде до груп з вагою в постанові.</p>',
          { src: 'постанова № 1808, додатки 1 і 2' }) +
        level('service', serviceRows(groups, BY_ACHI[ivs[0]]), { src: 'Таблиця співставлення, таблиця 1' }) +
        level('tariff', groups.length ? tariffRows(groups, p) : '<p class="kr-none">Немає групи — немає суми.</p>',
          { src: 'постанова № 1808, пункти 34 і 38' });
      const inpatient = groups.length
        ? `можливі групи — ${groups.slice(0, 4).map((g) => g.root).join(', ')}${groups.length > 4 ? '…' : ''}; яка саме і скільки — залежить від діагнозу`
        : 'груп із вагою в постанові це втручання не дає';
      return head + ivs.slice(0, 3).map(rules377).join('') + in9.map((c) => esozIn9(c, ivs.length > 1, true)).join('') +
        `<details class="kr-fold kr-inpatient"><summary>У стаціонарі: ${esc(inpatient)}</summary>
          <p class="kr-fine">Нижче — шлях коду в стаціонарному випадку. Діагноз не вказано, тому група й сума умовні:
            допишіть код діагнозу через пробіл, щоб порахувати випадок.</p>${chain}</details>`;
    }
    html += level('dx', '<p class="kr-none">Діагноз не вказано. Допишіть код НК 025 — ланцюжок звузиться до його ОДК.</p>', { empty: true, src: 'НК 025:2021' });
    html += level('odk', odk.length ? `<p class="kr-fine">Втручання працює в цих ОДК:</p>` + odkBlock(odk)
      : '<p class="kr-none">Втручання не належить до жодної ОДК.</p>', { src: 'Таблиця співставлення' });
    html += level('iv', ivs.map(ivLine).join('') + `<div id="krNotes" class="kr-notes"></div>` +
      more('../classifiers/nk026.html?code=' + encodeURIComponent(ivs[0]), 'паспорт коду в НК 026'),
      { entry: true, src: 'НК 026:2021' });
    html += level('grouper', '<p>Група залежить від основного діагнозу: втручання дає групу лише в межах його ОДК.' +
      ' Додайте код діагнозу в запит — Кодер покаже групу випадку.</p>', { src: 'попередньо, за Таблицею співставлення' });
    html += level('drg', groups.length ? drgRows(groups) : '<p class="kr-none">Втручання не веде до груп з вагою в постанові.</p>',
      { src: 'постанова № 1808, додатки 1 і 2' });
    html += level('service', serviceRows(groups, BY_ACHI[ivs[0]]), { src: 'Таблиця співставлення, таблиця 1' });
    html += level('tariff', groups.length ? tariffRows(groups, p) : '<p class="kr-none">Немає групи — немає суми.</p>',
      { src: 'постанова № 1808, пункти 34 і 38' });
    return html + ivs.slice(0, 3).map(rules377).join('') + ivIn9(ivs);
  }

  /* Паліативні послуги, в критеріях яких постанова називає цей код (core.json → palliative, збирач
     20_кодування/palliative_services.py). Коефіцієнт, ставка й критерії — дослівно з пункту; Кодер не вирішує,
     чи пацієнт відповідає критеріям, і не рахує корекцію за тривалістю. */
  function palBlocks(dx) {
    const P = CORE.palliative, pairs = (CORE.palliativeDx || {})[dx];
    if (!P || !pairs || !pairs.length) return '';
    const byPkg = new Map();
    pairs.forEach(([pkg, code]) => pushTo(byPkg, pkg, code));
    const r2 = (x) => Math.round(x * 100) / 100;
    let html = '';
    for (const [pkg, codes] of byPkg) {
      const pp = P.packages[pkg];
      if (!pp) continue;
      const rows = codes.map((code) => {
        const s = pp.services.find((x) => x.code === code);
        if (!s) return '';
        const st = s.states.find((x) => x.dx.includes(dx));
        const perDay = /за кожний день/.test(s.text);
        const sum = pp.kind === 'year'
          ? `капітаційна ставка ${nf(pp.rate, 2)} грн на рік; за тиждень, у якому був щонайменше один візит (п. 129): 1/52 ставки ${nf(r2(pp.rate / 52), 2)} × ${kf(s.coef)} = ${nf(r2(r2(pp.rate / 52) * s.coef), 2)} грн`
          : `${nf(pp.rate)} × ${kf(s.coef)} = ${nf(r2(pp.rate * s.coef), 2)} грн ${perDay ? 'за кожний день' : 'за пролікований випадок'}`;
        const items = s.text.split(/;\s+/).map((t) => t.trim()).filter(Boolean);
        return `<div class="kr-row"><span class="kr-c">${esc(s.code)}</span><span class="kr-t">
            <b>× ${kf(s.coef)}</b> · ${esc(sum)}
            ${st ? `<p class="kr-fine">У критеріях названо: <b>${esc(st.name)}</b> (${esc(st.dx.join(', '))})</p>` : ''}
            <details class="kr-fold"><summary>Критерії послуги ${esc(s.code)} — дослівно</summary><ul class="kr-why">${
              items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details></span></div>`;
      }).join('');
      const ch = (pp.chapter.match(/Глава\s+(\d+)/) || [])[1];
      const href = ch ? `../postanova/index.html?node=chapter-${ch}&paragraph=chapter-${ch}-p${pp.punkt}` : '../postanova/index.html';
      html += side(`Паліатив — пакет ${pkg}`, `${P.act}, п. ${pp.punkt}`,
        `<p class="kr-fine">${esc(pp.chapter.replace(/^Глава\s+\d+\.\s*/, ''))}</p>` + rows +
        (pp.extra ? `<p class="kr-fine">${tag('умова договору', 'kr-warn')} ${esc(pp.extra)} (п. ${esc(pp.factPunkt)})</p>` : '') +
        more(href, `пункт ${pp.punkt} постанови`) + more('../pakety/index.html?package=' + pkg, `специфікація пакета ${pkg}`));
    }
    return html;
  }

  /* Втручання, яке є ще й у переліку послуг пакета 9 (амбулаторно): сервіс, клас, хто надає.
     Сім рівнів вище — про стаціонарний випадок; це окремий шлях того самого коду. */
  function ivIn9(ivs) {
    if (!ivs.length || !need('amb') || !LAZY.amb.data) return '';
    const list = ivs.filter((c) => LAZY.amb.data.byCode.has(c)).slice(0, 3);
    return list.map((c) => esozIn9(c, ivs.length > 1)).join('');
  }

  function codeList(codes, map, label) {
    const CAP = 60;
    const rows = codes.slice(0, CAP).map((c) => chip(c, c, (map.get(c) || {}).n)).join(' ');
    return `<p class="kr-fine">${esc(label)}: ${nf(codes.length)}${codes.length > CAP ? `, показано перші ${CAP}` : ''}</p>
      <div class="kr-chips">${rows}</div>`;
  }

  // повні коди діагнозу під рубрикою НК 025 (K12 → K12.0, K12.1…) — кнопками
  function rubricKids(code) {
    const kids = Object.keys(DX).filter((c) => c.startsWith(code + '.')).sort();
    if (!kids.length) return '';
    const CAP = 12;
    return 'Повні коди діагнозу: ' + kids.slice(0, CAP).map((c) => chip(c, c, (N25.get(c) || {}).n)).join(' ') +
      (kids.length > CAP ? ` і ще ${nf(kids.length - CAP)}` : '');
  }

  function renderDrg(p) {
    const g = GROUP.get(p.code);
    const same = CORE.groups.filter((x) => x.root === g.root && inGrid(x));
    const dxs = Object.keys(DX).filter((c) => dxGroups(c).some((x) => x.root === g.root));
    const ivs = Object.keys(IV).filter((c) => (IV[c][1] || []).some((i) => CORE.groups[i].root === g.root));
    const amb = !N25.has(p.code) ? ''
      : DX[p.code] ? `<p class="kr-fine">${esc(p.code)} — це ще й код діагнозу «${esc(N25.get(p.code).n)}».
      ${chip('показати діагноз ' + p.code, p.code)}</p>`
      : `<p class="kr-fine">${esc(p.code)} — це ще й рубрика НК 025 «${esc(N25.get(p.code).n)}». ${rubricKids(p.code)}</p>`;
    let html = '';
    html += level('dx', dxs.length ? codeList(dxs, N25, 'Діагнозів, що ведуть у групу як основні')
      : '<p class="kr-none">Жоден діагноз не веде в групу напряму — вона визначається втручанням.</p>', { src: 'Таблиця співставлення' });
    html += level('odk', odkBlock(groupOdk(g)), { src: 'Таблиця співставлення' });
    html += level('iv', ivs.length ? codeList(ivs, N26, 'Втручань, що ведуть у групу')
      : '<p class="kr-none">Група терапевтична: втручання для неї не потрібне.</p>', { src: 'Таблиця співставлення' });
    html += level('grouper', '<p>Потрапити в групу можна, якщо основний діагноз належить до її ОДК, а втручання — до її переліку.</p>',
      { src: 'попередньо' });
    html += level('drg', amb + drgRows(same) + more('../drg/index.html?code=' + encodeURIComponent(g.root), 'аналітика групи — Інструменти ДСГ'),
      { entry: true, src: 'постанова № 1808, додатки 1 і 2' });
    html += level('service', serviceRows([g]), { src: 'Таблиця співставлення, таблиця 1' });
    html += level('tariff', tariffRows(same), { src: 'постанова № 1808, пункти 34 і 38' });
    return html;
  }

  function renderOdk(p) {
    const o = ODKN.get(p.num);
    const groups = roots(CORE.groups.filter((g) => inGrid(g) && groupOdk(g).includes(o)));
    const dxs = Object.keys(DX).filter((c) => DX[c][0].includes(o._i));
    let html = '';
    html += level('dx', codeList(dxs, N25, 'Діагнозів в ОДК'), { src: 'Таблиця співставлення, таблиця 2' });
    html += level('odk', `<div class="kr-row"><span class="kr-c">${esc(o.id)}</span><span class="kr-t">${esc(o.name)}</span></div>` +
      more('../mapping/index.html?odk=' + encodeURIComponent(o.id), 'склад ОДК у Таблиці співставлення'),
      { entry: true, src: 'Таблиця співставлення, таблиця 2' });
    html += level('drg', groups.length ? `<p class="kr-fine">Груп у цій ОДК: ${groups.length}</p>` + drgRows(groups)
      : '<p class="kr-none">У цій ОДК немає груп з вагою в постанові.</p>', { src: 'постанова № 1808' });
    return html;
  }

  // Вимоги наступного року до пакета — рядок спільного модуля pmg-next-year.js (Кодер нічого не рахує)
  let NEXT = null;
  const nextLine = (num) => (window.PMG_NEXT ? PMG_NEXT.line(NEXT, num) : '');
  function renderPackage(p) {
    const rows = SVC.filter((s) => s.p.includes(p.num));
    if (!rows.length) return `<p class="kr-none">У Таблиці співставлення немає послуг пакета ${esc(p.num)}.</p>` + nextLine(p.num);
    const body = rows.slice(0, 120).map((s) => `<div class="kr-row">${s.c && GROUP.has(s.c) ? chip(s.c, 'ДСГ ' + s.c) : `<span class="kr-c">${esc(s.c || '—')}</span>`}
      <span class="kr-t">${esc(s.n.length > 160 ? s.n.slice(0, 160) + '…' : s.n)}
        ${s.k && s.k[0] && s.k[0].k[0] ? tag('вага ' + s.k[0].k[0]) : ''}</span></div>`).join('');
    return level('service', `<p class="kr-fine">Послуг пакета ${esc(p.num)} у Таблиці співставлення: ${nf(rows.length)}</p>${body}` +
      more('../mapping/index.html', 'Таблиця співставлення'), { entry: true, src: 'Таблиця співставлення, таблиця 1' }) + nextLine(p.num);
  }

  // ── поза ланцюжком: послуги й посади ЕСОЗ, LOINC ───────────────────────
  const side = (title, src, body, entry) => `<section class="kr-level${entry ? ' kr-entry' : ''}">
    <div class="kr-n" aria-hidden="true">•</div><div class="kr-body">
      <h2>${esc(title)}${entry ? ' <span class="kr-entrytag">вхід</span>' : ''}${src ? ` <span class="kr-src">${esc(src)}</span>` : ''}</h2>
      ${body}</div></section>`;
  const fold = (rows, cap, label) => (rows.length <= cap ? rows.join('')
    : rows.slice(0, cap).join('') + `<details class="kr-fold"><summary>Ще ${nf(rows.length - cap)} ${esc(label)}</summary>${rows.slice(cap, cap + 300).join('')}</details>`);
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  const anyCode = (c) => (RE_LOINC.test(c) || RE_ACHI.test(c) || (RE_ESOZ.test(c) && ESOZM.has(c)) ? chip(c, c)
    : `<span class="kr-c">${esc(c)}</span>`);
  const letterSrc = (A) => (A.letter.number ? `лист НСЗУ № ${A.letter.number}, додатки` : 'чинний лист НСЗУ про пакет 9');
  const flagTags = (A, flags) => (flags || []).map((f) =>
    tag((A.flag.get(f.key) || f.key) + (f.detail ? ': ' + f.detail : '') + (f.on ? ` (${f.on})` : ''), 'kr-warn')).join(' ');
  const mentionRows = (list, title) => list.slice().sort((x, y) => (y.n || 0) - (x.n || 0)).map((m) =>
    `<div class="kr-row"><span class="kr-c">згадок: ${nf(m.n || 1)}</span><span class="kr-t">
      <a href="../rozjasnennya/index.html?doc=${encodeURIComponent(m.d)}">${esc(title(m) || 'Документ № ' + m.d)}</a></span></div>`);

  /* Як послугу обліковують у пакеті 9 — рядки додатків чинного листа, без домислів. */
  function esozIn9(code, named, full) {
    const A = LAZY.amb.data;
    const recs = A ? A.byCode.get(code) || [] : [];
    if (!recs.length) return '';
    const bySv = new Map();
    recs.forEach((r) => pushTo(bySv, r.sv, r));
    let html = '';
    for (const [sv, list] of bySv) {
      const cls = uniq(list.map((r) => r.class)), grp = uniq(list.map((r) => r.group));
      // клас — кнопкою: за нею коефіцієнт і вимоги специфікації до класу
      const clsHtml = cls.slice(0, 8).map((c) => {
        const g = A.groupOf.get(sv + '|' + c);
        return g && !full ? chip(g.title, classQ(A, g), 'коефіцієнт і вимоги специфікації до класу') : esc(g ? g.title : c);
      }).join(', ');
      html += `<p class="kr-fine"><b>${esc(A.sv.get(sv) || sv)}</b>${cls.length ? ' · клас: ' + clsHtml + (cls.length > 8 ? '…' : '') : ''}${
        grp.length && grp.length <= 4 ? ' · група: ' + esc(grp.join(', ')) : ''} · рядків у додатку: ${nf(list.length)}</p>`;
      if (sv === 'lab') {
        html += '<p class="kr-fine">Результат записують кодом спостереження LOINC:</p>' + fold(list.map((r) => {
          const obs = r.obs || [];
          const code1 = obs.find((o) => RE_LOINC.test(o));
          const text = r.obs_name || obs.find((o) => !RE_LOINC.test(o)) || r.report_name || r.name;
          return `<div class="kr-row">${code1 ? chip(code1, code1) : '<span class="kr-c">—</span>'}
            <span class="kr-t">${esc(text)} ${code1 ? '' : tag('коду спостереження в додатку немає')}
              ${r.category ? tag(String(r.category).toLowerCase()) : ''} ${r.referral === 'так' ? tag('за направленням') : ''}
              ${r.note ? tag(r.note) : ''} ${flagTags(A, r.flags)}</span></div>`;
        }), 10, 'рядків');
      } else {
        const pos = uniq([].concat(...list.map((r) => r.pos || [])));
        const odk = uniq([].concat(...list.map((r) => r.odk || [])));
        if (pos.length) {
          html += `<p class="kr-fine">Хто надає (посади ЕСОЗ): ${nf(pos.length)}</p><div class="kr-chips">${
            pos.slice(0, 40).map((c) => chip(c, 'посада ' + c, A.pos[c] || (ESOZM.get(c) || {}).n)).join(' ')}</div>`;
        }
        // у полі ОДК додатка стоять і номери ОДК, і окремі діагнози, і «Всі»
        const nums = odk.filter((o) => A.odk[o]), dxs = odk.filter((o) => RE_ICD.test(o));
        const rest = odk.filter((o) => !A.odk[o] && !RE_ICD.test(o));
        if (nums.length || rest.length) {
          html += `<p class="kr-fine">ОДК діагнозів: ${nums.map((o) => chip('ОДК ' + o, 'ОДК ' + o, A.odk[o].name)).join(' ')}
            ${esc(rest.map((o) => (/^всі$/i.test(o) ? 'усі ОДК' : o)).join(', '))}</p>`;
        }
        if (dxs.length) html += `<p class="kr-fine">Окремі діагнози: ${dxs.slice(0, 40).map((o) => chip(o, o)).join(' ')}</p>`;
        const fl = flagTags(A, [].concat(...list.map((r) => r.flags || []))
          .filter((f, i, all) => all.findIndex((g) => g.key === f.key && g.detail === f.detail) === i));
        if (fl) html += `<p class="kr-fine">${fl}</p>`;
        // відповідь на місці: коефіцієнт класу і що специфікація вимагає для нього
        if (full && A.spec) {
          for (const g of uniq(cls.map((c) => A.groupOf.get(sv + '|' + c))).slice(0, 2)) {
            html += classCoef(A, g) + `<details class="kr-fold"><summary>Що специфікація вимагає для класу «${esc(g.title)}»</summary>${
              classRules(A, g)}${more(A.spec.source.href, 'специфікація пакета 9 — Навігатор пакетів')}</details>`;
          }
        }
      }
    }
    return side((full ? 'Амбулаторно — пакет 9' : 'Пакет 9: як обліковується') + (named ? ' · ' + code : ''), letterSrc(A), html +
      more('../algorithms/ambulatory.html?q=' + encodeURIComponent(code), 'усі правила — Кодування амбулаторки'));
  }

  // ── клас пакета 9: коефіцієнт і те, що специфікація вимагає саме для нього ──
  const classQ = (A, g) => `клас ${g.title} · ${A.sv.get(g.sv) || g.sv}`;
  const wordsOf = (t) => PMG_SEARCH.text(String(t)).toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);

  function classHits(A, name) {
    const want = wordsOf(name);
    const all = ((A.spec || {}).groups || []).filter((g) => {
      const have = wordsOf(g._t);
      return want.every((w) => have.some((h) => h.startsWith(w)));
    });
    // кнопка класу несе назву і сервіс («Гематологія» є і серед консультацій, і серед лабораторних класів)
    const full = all.filter((g) => wordsOf(classQ(A, g)).slice(1).join(' ') === want.join(' '));
    if (full.length) return full;
    const exact = all.filter((g) => wordsOf(g.title).join(' ') === want.join(' '));
    return exact.length ? exact : all;
  }

  const ruleHtml = (r, note) => `<div class="kr-rule"><p><b>${esc(r.label)}.</b> ${esc(r.head)}${note ? ' ' + tag(note) : ''}</p>${
    r.items.length ? (r.items.length > 5 || r.items.some((i) => i.length > 400)
      ? `<details class="kr-fold"><summary>Підпунктів: ${nf(r.items.length)}${r.cut ? ' (лише ті, де названо сервіс чи клас)' : ''}</summary><ul class="kr-why">${r.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`
      : `<ul class="kr-why">${r.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`) : ''}</div>`;

  function classCoef(A, g) {
    const rate = Number(A.tariff.rate) || 0;
    const sum = (k) => `${nf(rate)} × ${kf(k)} = ${nf(Math.round(rate * k * 100) / 100, 2)} грн`;
    return g.coef != null
      ? `<div class="kr-row"><span class="kr-c">× ${kf(g.coef)}</span><span class="kr-t">коефіцієнт класу · внесок однієї послуги в річний розрахунок глобальної ставки: ${sum(g.coef)}</span></div>`
      : (g.options || []).length
        ? g.options.map(([label, k]) => `<div class="kr-row"><span class="kr-c">× ${kf(k)}</span><span class="kr-t">${esc(label)} · ${sum(k)}</span></div>`).join('') +
          (g.coef_note ? `<p class="kr-fine">${esc(g.coef_note)}</p>` : '')
        : '<p class="kr-none">Коефіцієнта для цього класу в пункті 62 Порядку за назвою не знайдено.</p>';
  }

  function classRules(A, g) {
    const S = A.spec, svName = A.sv.get(g.sv) || g.sv;
    const key = g.cls == null ? null : S.classes[g.cls].key;
    const names = (keys) => keys.map((k) => '«' + (S.classes.find((c) => c.key === k) || { name: k }).name + '»').join(', ');
    let html = '';
    for (const sec of ['organization', 'specialists', 'equipment']) {
      const rules = S.rules.filter((r) => r.sec === sec && !r.extra);
      const own = rules.filter((r) => key && (r.classes.includes(key) || r.mentions.includes(key)));
      const whole = rules.filter((r) => !own.includes(r) && r.sv.includes(g.sv) && !r.classes.length);
      const others = rules.filter((r) => r.sv.includes(g.sv) && r.classes.length && !(key && r.classes.includes(key)));
      html += own.map((r) => ruleHtml(r, 'клас названо')).join('') +
        whole.map((r) => ruleHtml(r, r.sv.length > 1 ? '' : 'для всього сервісу')).join('');
      if (sec === 'equipment' && !own.length && !whole.length) {
        html += `<div class="kr-rule"><p><b>Обладнання.</b> ${tag('окремого переліку для класу немає', 'kr-warn')}
          Серед вимог до переліку обладнання немає блоку ні для цього класу, ні для сервісу «${esc(svName)}» загалом.</p>${
          others.map((r) => `<p class="kr-fine">Для сервісу «${esc(svName)}» обладнання названо лише для класів ${esc(names(r.classes))}:
            «${esc(r.head)}»</p>`).join('')}</div>`;
      }
    }
    const extra = S.rules.filter((r) => r.extra);
    if (extra.length) {
      html += `<details class="kr-fold"><summary>Додаткові вимоги специфікації — окремий блок, класів не називає: ${nf(extra.length)}</summary>
        <p class="kr-fine">Ці вимоги специфікація подає під заголовками «Додаткові вимоги…»; до жодного класу вони не прив'язані.</p>${
        extra.map((r) => `<div class="kr-rule"><p><b>${esc(r.extra)}.</b> ${esc(r.head)}</p>${
          r.items.length ? `<ul class="kr-why">${r.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}</div>`).join('')}</details>`;
    }
    return html;
  }

  function renderClass9(p) {
    const settled = need('amb');
    const A = LAZY.amb.data;
    if (!settled) return side('Клас пакета 9', '', '<p class="kr-fine">Завантажую класи пакета 9…</p>', true);
    if (!A || !A.spec) return side('Клас пакета 9', '', '<p class="kr-err">Дані пакета 9 не завантажились. Оновіть сторінку.</p>', true);
    const hits = classHits(A, p.name);
    if (!hits.length) {
      return `<p class="kr-none">Класу «${esc(p.name)}» серед класів пакета 9 немає. Класи є в чотирьох сервісах:
        консультування та лікування, процедури, інструментальні й лабораторні дослідження.</p>` +
        more('../algorithms/ambulatory.html', 'усі класи — Кодування амбулаторки');
    }
    if (hits.length > 1) {
      return `<section class="kr-found"><h2>Класи пакета 9 <span class="kr-src">${nf(hits.length)}</span></h2>${
        hits.slice(0, 40).map((g) => `<button type="button" class="kr-hit" data-q="${esc(classQ(A, g))}">
          <span class="kr-c">${g.coef != null ? '× ' + kf(g.coef) : '—'}</span><span class="kr-t">${esc(g.title)}
          <span class="kr-fine">· ${esc(A.sv.get(g.sv) || g.sv)} · кодів: ${nf(new Set(g.recs.map((r) => r.code)).size)}</span></span></button>`).join('')}</section>`;
    }
    const g = hits[0], S = A.spec, T = A.tariff, svName = A.sv.get(g.sv) || g.sv;
    const c = g.cls == null ? null : S.classes[g.cls];
    const coef = classCoef(A, g);
    let html = side('Клас пакета 9', c ? `специфікація пакета 9, пункт ${c.no}` : 'додаток 1 до листа НСЗУ',
      `<div class="kr-row"><span class="kr-c">клас</span><span class="kr-t"><b>${esc(c ? c.name : g.title)}</b> ${tag('сервіс «' + svName + '»')}
        ${c && c.text ? `<br>${esc(c.text)}` : ''}</span></div>
      ${c && wordsOf(c.name).join(' ') !== wordsOf(g.title).join(' ') ? `<p class="kr-fine">У додатку до листа НСЗУ клас названо «${esc(g.title)}».</p>` : ''}
      ${c ? '' : '<p class="kr-fine">У переліку класів специфікації такої назви немає: клас названо лише в додатку до листа НСЗУ.</p>'}
      ${coef}
      <p class="kr-fine">Це не ціна послуги: пакет 9 оплачується глобальною ставкою на місяць, а її база — обсяги ${esc(T.base_year || 'попереднього')} року.</p>
      ${T.source ? more(T.source.href, 'пункт ' + T.source.point + ' Порядку') : ''}`, true);
    html += side('Що специфікація вимагає для класу', S.source.title, classRules(A, g) +
      more(S.source.href, 'специфікація пакета 9 — Навігатор пакетів'));
    const seen = new Map();
    g.recs.forEach((r) => { if (!seen.has(r.code)) seen.set(r.code, r); });
    const pos = uniq([].concat(...g.recs.map((r) => r.pos || [])));
    html += side('Коди класу', letterSrc(A),
      `<p class="kr-fine">Кодів у класі: ${nf(seen.size)}. Заклад обліковує ті, які фактично надає.</p>` +
      fold([...seen.values()].map((r) => `<div class="kr-row">${anyCode(r.code)}<span class="kr-t">${esc(r.name)} ${flagTags(A, r.flags)}</span></div>`), 12, 'кодів') +
      (pos.length ? `<p class="kr-fine">Хто надає (посади ЕСОЗ): ${nf(pos.length)}</p><div class="kr-chips">${
        pos.slice(0, 40).map((x) => chip(x, 'посада ' + x, A.pos[x] || (ESOZM.get(x) || {}).n)).join(' ')}</div>` : '') +
      more('../algorithms/ambulatory.html?q=' + encodeURIComponent(g.names[0]), 'рядки класу — Кодування амбулаторки'));
    return html;
  }

  /* Правила сервісів лабораторної та інструментальної діагностики (наказ НСЗУ № 377, Додатки 1 і 2) - лише тим, хто ввійшов.
     Коротко: умови, частота, з чим не поєднується; повний текст - згорнуто. Усе береться з полів, які збирач
     (algorithms/rules_377.py) вирізав із клітинок таблиці; тут нічого не тлумачиться. */
  const own377 = (r, code) => (r.own || []).some((o) => o === code || (/^\d{5}$/.test(o) && code.startsWith(o + '-')));
  const has377 = (list, code) => (list || []).some((o) => o === code || (/^\d{5}$/.test(o) && code.startsWith(o + '-')));
  const chips377 = (list) => (list.length > 10 ? `${chips377(list.slice(0, 8))} <details class="kr-fold"><summary>ще ${nf(list.length - 8)}</summary>${chips377(list.slice(8))}</details>`
    : list.map((c) => (/^\d{5}$/.test(c) ? `<b>${esc(c)}</b> (усі коди пункту)`
    : RE_ACHI.test(c) && !N26.has(c) ? `<b>${esc(c)}</b>` : chip(c, c, (N26.get(c) || ESOZM.get(c) || {}).n))).join(' '));
  const where377 = (r) => '../algorithms/' + r.href;

  // у Додатку 2 назви класів набрано великими літерами
  const cls377 = (t) => (t === t.toUpperCase() ? t[0] + t.slice(1).toLowerCase() : t);

  function text377(r) {
    return esc(r.text || r.name).replace(/\n/g, '<br>');
  }

  function full377(r, title) {
    return `<details class="kr-fold"><summary>${esc(title || 'Повний текст правила ' + r.code)}</summary>
      <p class="kr-fulltext">${text377(r)}</p>
      <p class="kr-fine">Запроваджено, змінено: ${esc(r.date || 'у Додатку дату не вказано')} · <a href="${esc(where377(r))}" target="_blank" rel="noopener">Додаток ${
        r.source_id === 'appendix-1' ? 1 : 2}, стор. ${nf(r.page)}</a></p></details>`;
  }

  // чого стосується правило Додатка 1: текст без рядків про частоту й коефіцієнти, довгий перелік кодів - словом
  function lead377(r) {
    const freq = (r.brief || {}).freq || [];
    const t = (r.text || '').split('\nПри визначенні вартості')[0].split('\n')
      .filter((x) => !freq.includes(x.replace(/^[▪-]\s*/, '').replace(/[\s;.]+$/, ''))).join(' ');
    return cutTo(t.replace(/(?:(?:код[аи]?\s+)?[A-Z]?\d[\d-]{2,}\*?[\s,;()]*){6,}/g, '(перелік кодів у повному тексті) '), 300);
  }

  function facts377(r, code) {
    const b = r.brief || {}, out = [];
    const add = (k, v) => out.push(`<li><b>${k}:</b> ${v}</li>`);
    const no = /^Дослідження, які не підлягають оплаті/.test(r.text || '');
    if (no) add('Не оплачують', 'дослідження в переліку тих, які не підлягають оплаті');
    else if (r.short) add('Правило', esc(r.short));
    // сполучник, що лишився від переліку «(а) … та (б) …», прибираємо
    else if (b.cond) add('За умови', esc(b.cond.replace(/[,;]?\s+та(?=;|$)/g, '')));
    else add('Правило', esc(lead377(r)));
    (b.freq || []).forEach((f) => add('Як часто', esc(f)));
    if (b.freqIn) add('Як часто', 'залежить від показання, строки названо в повному тексті');
    if (b.no) add(`Не оплатять, якщо за попередні ${esc(b.noText || '24 години')} вже виконали`.replace('24 годин ', '24 години '), chips377(b.no));
    if (b.noLit) add('Не поєднується', esc(b.noLit));
    const w = b.noWith && (b.noWith[code] || b.noWith['*']);
    if (w) add('Не можна одночасно з', chips377(w));
    if (b.noWithLit) add('Не можна одночасно', esc(b.noWithLit));
    if (b.incl) add('Уже включає', chips377(b.incl));
    if (b.one && b.steps) add('Кілька показників разом', 'частину рахують як одне дослідження, решту - зі зменшенням; які саме - у повному тексті');
    else if (b.one) add('Кілька досліджень із правила', 'за умов правила оплачують як одне');
    else if (b.steps) add('Кілька показників разом', 'кожен наступний дешевший (коефіцієнти в повному тексті)' + (b.max ? `, оплачують не більше ${nf(b.max)}` : ''));
    else if (b.max) add('Кілька досліджень разом', `оплачують не більше ${nf(b.max)}`);
    if (b.anest) add('Анестезія', 'дослідження може її потребувати');
    return `<ul class="kr-facts">${out.join('')}</ul>`;
  }

  const rule377 = (r, code) => `<div class="kr-rule kr-r377"><p>${chip(r.code, r.code, 'відкрити правило')}</p>${facts377(r, code)}${full377(r)}</div>`;

  // класи й групи, загальні правила яких поширюються на код: «IR4», «IR4.1», «LR2»
  function scopes377(X, code, own) {
    const s = new Set();
    for (const [k, g] of Object.entries(X.groups)) if (has377(g.codes, code)) { s.add(k); s.add(k.split('.')[0]); }
    for (const r of own) if (/^LR\.\d+\.\d+$/.test(r.code)) s.add('LR' + r.code.split('.')[1]);
    const A = LAZY.amb.data;
    if (A) {
      for (const r of (A.byCode.get(code) || []).concat(A.byObs.get(code) || [])) {
        if (r.sv !== 'lab' || !r.class) continue;
        for (const [k, g] of Object.entries(X.groups)) if (/^LR/.test(k) && g.cls.startsWith(r.class)) s.add(k);
      }
    }
    const all = [...s];
    if (all.some((k) => /^IR/.test(k))) s.add('IR');
    if (all.some((k) => /^IR[1-4]/.test(k))) s.add('IMG');
    if (all.some((k) => /^LR/.test(k))) s.add('LR');
    return s;
  }

  function rules377(code) {
    if (!signedIn()) return '';
    if (!need('n377', 'amb')) return '';                 // довантажиться - відповідь перемалюється
    const X = LAZY.n377.data;
    if (!X) return '';
    const live = X.rules.filter((r) => !r.old);
    const own = live.filter((r) => own377(r, code));
    const sc = scopes377(X, code, own);
    const gen = live.filter((r) => r.scope && sc.has(r.scope));
    const day = gen.filter((r) => r.short && !has377(r.exc, code)), rest = gen.filter((r) => !day.includes(r) && !has377(r.exc, code));
    const exc = gen.filter((r) => has377(r.exc, code));
    // правила про інші дослідження, де цей код названо: як він впливає на їхню оплату
    const others = live.filter((r) => !own.includes(r) && !r.scope).map((r) => {
      const b = r.brief || {}, who = chips377((r.own || []).slice(0, 4)) + ((r.own || []).length > 4 ? '…' : '');
      const at = Object.entries(b.noWith || {}).filter(([, v]) => has377(v, code)).map(([k]) => k);
      const t = has377(b.no, code) ? `${who} не оплатять упродовж ${esc(b.noText || '24 годин')} після цього коду`
        : at.length ? `${at.includes('*') ? who : chips377(at)} не оплатять одночасно з цим кодом`
          : has377(b.incl, code) ? `входить у дослідження ${who}: чи рахують окремо - у тексті правила` : '';
      return t && { r, t };
    }).filter(Boolean);
    if (!own.length && !gen.length && !others.length) return '';
    const titles = own.filter((r) => /^[LI]R\./.test(r.code));
    const cls = [...sc].filter((k) => /^(IR|LR)\d$/.test(k)).map((k) => X.groups[k] && cls377(X.groups[k].cls)).filter(Boolean);
    return side(`Правила оплати дослідження ${code}`, 'наказ НСЗУ № 377, Додатки 1 і 2 · видно лише тим, хто ввійшов',
      (own.length ? (own.length > 1 && own.some((r) => (r.brief || {}).cond) ? `<p class="kr-fine">Правил для цього коду: ${nf(titles.length)}. Кожне описує свій випадок, коли дослідження оплачують.</p>` : '') +
          fold(own.map((r) => rule377(r, code)), 12, 'правил')
        : '<p class="kr-fine">Окремого правила про цей код Додатки не мають; діють загальні правила класу.</p>') +
      (others.length ? `<p class="kr-fine"><b>Правила інших досліджень, де названо цей код:</b></p>` + fold(others.map((o) =>
        `<div class="kr-row">${chip(o.r.code, o.r.code)}<span class="kr-t">${o.t}</span></div>`), 6, 'правил') : '') +
      (day.length ? `<p class="kr-fine"><b>Загальні правила:</b></p>` + day.map((r) =>
        `<div class="kr-row">${chip(r.code, r.code)}<span class="kr-t">${esc(r.short)}</span></div>`).join('') : '') +
      exc.map((r) => `<div class="kr-row">${chip(r.code, r.code)}<span class="kr-t">${tag('виняток')} на цей код правило не поширюється: ${
        esc(r.short || cutTo(flat(r.text), 160))}</span></div>`).join('') +
      (rest.length ? `<details class="kr-fold"><summary>Вимоги до всього класу${cls.length ? ' «' + esc(cutTo([...new Set(cls)].join('», «'), 90)) + '»' : ''}: направлення, обладнання, хто виконує</summary>${
        rest.map((r) => `<div class="kr-rule kr-r377"><p>${chip(r.code, r.code)}</p><p class="kr-fulltext">${text377(r)}</p></div>`).join('')}</details>` : ''));
  }

  // «IR.1.01» → правило (номер буває спільний у загального правила й правила класу - показуємо обидва)
  function renderRule377(p) {
    if (!signedIn()) return `<p class="kr-none">Правила наказу НСЗУ № 377 Кодер показує лише тим, хто ввійшов у портал.</p>`;
    if (!need('n377')) return '<p class="kr-fine">Завантажую правила наказу № 377…</p>';
    const X = LAZY.n377.data;
    if (!X) return '<p class="kr-none">Правила наказу № 377 не завантажились. Оновіть сторінку.</p>';
    const norm = (c) => c.slice(0, 2) + c.slice(2).split('.').map((x) => (x ? String(Number(x)) : '')).join('.');
    const exact = X.rules.filter((r) => r.code === p.no);
    const list = (exact.length ? exact : X.rules.filter((r) => norm(r.code) === norm(p.no))).sort((a, b) => Boolean(a.old) - Boolean(b.old));
    if (!list.length) {
      const near = [...new Set(X.rules.filter((r) => norm(r.code).startsWith(norm(p.no) + '.')).map((r) => r.code))];
      return `<p class="kr-none">Правила ${esc(p.no)} у Додатках 1 і 2 до наказу № 377 немає.</p>` +
        (near.length ? `<p class="kr-fine">Правила, номер яких так починається:</p><div class="kr-chips">${near.map((c) => chip(c, c)).join(' ')}</div>` : '');
    }
    return (list.length > 1 ? `<p class="kr-fine">Номер ${esc(list[0].code)} у Додатках мають кілька записів: ${nf(list.length)}.</p>` : '') + list.map((r) => {
      const g = X.groups[r.scope] || null;
      const n = (r.own || []).length;
      return side(`Правило ${r.code}`, `наказ НСЗУ № 377, Додаток ${r.source_id === 'appendix-1' ? 1 : 2}, стор. ${r.page}`,
        (r.old ? `<p>${tag('попередня редакція', 'kr-warn')} Нижче в Додатку є змінений текст цього правила.</p>` : '') +
        (n ? `<p class="kr-fine">Коди, про які правило${n > 12 ? ` (${nf(n)})` : ''}:</p><div class="kr-chips">${chips377(r.own.slice(0, 12))}${
          n > 12 ? `<details class="kr-fold"><summary>ще ${nf(n - 12)}</summary>${chips377(r.own.slice(12))}</details>` : ''}</div>`
          : `<p class="kr-fine">${esc(g ? `Загальне правило: клас «${cls377(g.cls)}»${g.grp ? ', група «' + g.grp + '»' : ''}.` : 'Загальне правило для сервісу.')}</p>`) +
        `<p class="kr-fulltext">${text377(r)}</p>
        <p class="kr-fine">Запроваджено, змінено: ${esc(r.date || 'у Додатку дату не вказано')}</p>
        ${more(where377(r), 'сторінка Додатка (PDF)')}`, true);
    }).join('');
  }

  /* Додаток 4 до наказу № 377: діагнози, які за сервісом «Консультування та лікування» пакета 9 обліковують лише в
     епізоді «Профілактика». Видно лише тим, хто ввійшов. Умови оплати - цитати з чинного файла постанови, класи -
     рядки Додатка 1 до чинного листа НСЗУ, де код (чи його рубрику) названо; висновків Кодер не робить. */
  function prevPay() {
    const X = LAZY.npa.data;
    if (!X) return '';
    const cite = (id, re, label) => {
      const it = X.get(id), m = it && it.text.match(re);
      return m ? `<li>${esc(label)}: «${esc(m[0])}» ${more(`../postanova/index.html?node=${it.node}&paragraph=${id}`, `${X.title}, п. ${it.number}`)}</li>` : '';
    };
    return cite('chapter-8-p62', /0,9\s*[-–—]\s*за консультування в рамках епізоду[^;]*?пацієнта в місяць/, 'Коефіцієнт за консультування') +
      cite('part-i-p7', /НСЗУ оплачує медичні послуги в рамках епізоду типу .профілактика.[^.]*\./, 'Як часто');
  }

  function prevClasses(code) {
    const A = LAZY.amb.data;
    if (!A) return '';
    const names = (r) => (r.dx || []).concat(r.odk || []).some((z) => z === code || z === code.slice(0, 3));
    const cls = uniq(A.consult.filter(names).map((r) => r.class));
    const src = `Додаток 1 до листа НСЗУ № ${esc(A.letter.number)}`;
    if (!cls.length) {
      const inTable = (BY_ICD[code] || []).map((i) => SVC[i]).some((s) => s && s.p.map(String).includes('9') && /Консультування та лікування/.test(s.n));
      return `<li>Класи: ${src} окремо цього коду не називає в жодному класі сервісу${inTable ? '' : '; Таблиця співставлення за цим сервісом - теж'}. Класи, де вказано ОДК загалом («усі ОДК», «1-23»), тут не враховано.</li>`;
    }
    const one = (c) => { const g = A.groupOf.get('consult|' + c); return g ? chip(g.title, classQ(A, g), 'коефіцієнт і вимоги специфікації до класу') : esc(c); };
    return `<li>Класи, де код названо (${src}): ${cls.slice(0, 6).map(one).join(' ')}${
      cls.length > 6 ? ` <details class="kr-fold"><summary>ще ${nf(cls.length - 6)}</summary>${cls.slice(6).map(one).join(' ')}</details>` : ''}</li>`;
  }

  const PREV_SRC = 'наказ НСЗУ № 377, Додаток 4 · видно лише тим, хто ввійшов';
  const prevChips = (codes) => `<div class="kr-chips">${codes.map((c) => chip(c, c, flat((N25.get(c) || {}).n || ''))).join(' ')}</div>`;

  function prev377(code) {
    if (!signedIn() || !/^Z/.test(code)) return '';
    const law = need('npa', 'amb');                      // цитати й класи дописуються, коли довантажаться; правило їх не чекає
    if (!need('n377') || !LAZY.n377.data) return '';
    const P = LAZY.n377.data.prev, r = P.get(code);
    if (r) {
      return side('Амбулаторно — епізод «Профілактика»', PREV_SRC,
        `<p>За сервісом «Консультування та лікування» пакета 9 діагноз ${esc(code)} обліковують <b>лише в епізоді «Профілактика»</b>.</p>` +
        `<ul class="kr-facts">${prevPay()}${prevClasses(code)}</ul>${law ? '' : '<p class="kr-fine">Довантажую умови оплати й класи…</p>'}` +
        (r.printed ? `<p class="kr-fine">${tag('помилка друку в наказі', 'kr-warn')} Замість коду в цьому рядку Додатка надруковано «${esc(r.printed)}». Код визначено за назвою: «${esc(r.name)}».</p>` : '') +
        more('../algorithms/' + r.href, `сторінка ${r.page} Додатка (PDF)`) + ' ' + chip('увесь перелік', 'епізод профілактика'));
    }
    // рубрика або сусідній код: перелік іде за повними кодами, тож кажемо, що з рубрики в ньому є
    const rub = code.slice(0, 3), kin = [...P.keys()].filter((c) => c.startsWith(rub + '.')).sort();
    if (!kin.length) return '';
    return side('Амбулаторно — епізод «Профілактика»', PREV_SRC,
      `<p>${code === rub ? `Перелік іде за повними кодами. З рубрики ${esc(rub)} у ньому:`
        : `${esc(code)} у переліку діагнозів, які обліковують лише в епізоді «Профілактика», <b>немає</b>. З рубрики ${esc(rub)} там названо:`}</p>` + prevChips(kin));
  }

  function renderPrev377() {
    if (!signedIn()) return `<p class="kr-none">Правила наказу НСЗУ № 377 Кодер показує лише тим, хто ввійшов у портал.</p>`;
    need('npa');
    if (!need('n377')) return '<p class="kr-fine">Завантажую перелік Додатка 4…</p>';
    if (!LAZY.n377.data) return '<p class="kr-none">Правила наказу № 377 не завантажились. Оновіть сторінку.</p>';
    const P = LAZY.n377.data.prev, by = new Map();
    for (const c of [...P.keys()].sort()) pushTo(by, c.slice(0, 3), c);
    return side('Діагнози епізоду «Профілактика»', PREV_SRC,
      `<p>За сервісом «Консультування та лікування» пакета 9 ці діагнози обліковують <b>лише в епізоді «Профілактика»</b>: ${nf(P.size)}.</p>` +
      `<ul class="kr-facts">${prevPay()}</ul>` +
      [...by].map(([rub, codes]) => `<p class="kr-fine">${esc(rub)} · ${esc(flat((N25.get(rub) || {}).n || ''))}</p>${prevChips(codes)}`).join('') +
      more('../algorithms/' + [...P.values()][0].href, 'Додаток 4 (PDF)'), true);
  }

  function renderEsoz(p) {
    const e = ESOZM.get(p.code);
    const settled = need('cards', 'amb');
    const card = (LAZY.cards.data || {})[p.code];
    const A = LAZY.amb.data;
    const isPos = e.k === 'position';
    const names = card && card.names && card.names.length > 1
      ? `<p class="kr-fine">Джерела називають цей код по-різному:</p><ul class="kr-why">${card.names.map((n) =>
          `<li>${esc(n.n)} <span class="kr-fine">— ${esc((n.src || []).join(', '))}</span></li>`).join('')}</ul>` : '';
    const note = card && card.note ? `<p>${tag('Застереження Таблиці співставлення: ' + card.note, 'kr-warn')}</p>` : '';
    if (e.src === 'kadry') {
      return side('Посада ЕСОЗ', 'коди посад НСЗУ 2026 (довідник кодування персоналу для договірної кампанії)',
        `<div class="kr-row"><span class="kr-c">${esc(e.c)}</span><span class="kr-t">${esc(e.n)}</span></div>
        <p class="kr-fine">У документах НСЗУ (роз'ясненнях, листі про амбулаторні послуги) цей код не згадується.</p>
        ${more('../classifiers/kadry.html?q=' + encodeURIComponent(e.c), 'посада, характеристика й вимоги пакетів - розділ «Кадри»')}`, true);
    }
    let html = side(isPos ? 'Посада ЕСОЗ' : 'Послуга ЕСОЗ', 'зібрано з документів НСЗУ; офіційного довідника немає',
      `<div class="kr-row"><span class="kr-c">${esc(e.c)}</span><span class="kr-t">${esc(e.n || 'назви немає')}
        ${e.t && /[а-яіїє]/i.test(e.t) ? tag(e.t) : ''} ${(e.p || []).map((x) => chip('пакет ' + x, 'пакет ' + x)).join(' ')}</span></div>
      ${note}${names}${settled ? '' : '<p class="kr-fine">Завантажую картку…</p>'}
      ${more('../classifiers/esoz.html?code=' + encodeURIComponent(e.c), 'картка в довіднику ЕСОЗ')}`, true);
    if (!settled) return html;
    if (!isPos) html += rules377(p.code);
    if (isPos) {
      const recs = A ? A.byPos.get(p.code) || [] : [];
      const seen = new Map();
      recs.forEach((r) => { if (!seen.has(r.code)) seen.set(r.code, r); });
      if (seen.size) {
        html += side('Пакет 9: які послуги надає', letterSrc(A), fold([...seen.values()].map((r) =>
          `<div class="kr-row">${anyCode(r.code)}<span class="kr-t">${esc(r.name)} ${tag(A.sv.get(r.sv) || r.sv)}</span></div>`), 12, 'послуг'));
      }
    } else {
      html += esozIn9(p.code);
      if (card && (card.services || []).length) {
        html += side('Таблиця співставлення', 'таблиця 1', card.services.map((s) =>
          `<div class="kr-row"><span class="kr-c">${(s.p || []).map((x) => 'пакет ' + esc(x)).join(', ') || '—'}</span>
            <span class="kr-t">${esc(s.s)}</span></div>`).join('') +
          more('../mapping/index.html?q=' + encodeURIComponent(p.code), 'рядки Таблиці з цим кодом'));
      }
    }
    if (card && (card.mentions || []).length) {
      html += side("Роз'яснення НСЗУ, що згадують код", nf(card.mentions.length), fold(mentionRows(card.mentions, (m) => m.t), 6, 'документів'));
    }
    return html;
  }

  const LOINC_ST = { T: 'пробний код', D: 'застарілий код', X: 'не рекомендований' };
  const LOINC_US = { 3: 'офіційний переклад', 2: 'авто-переклад', 1: 'авто-переклад, частковий' };

  function renderLoinc(p) {
    const code = p.code;
    const settled = need('loinc', 'amb', 'docs');
    if (!NOTES) loadNotes().then(run);
    const L = LAZY.loinc.data, A = LAZY.amb.data;
    const full = more('../classifiers/loinc.html?code=' + encodeURIComponent(code), 'паспорт коду в довіднику LOINC');
    if (!settled || !NOTES) {
      return side('Лабораторний код · LOINC', '', `<div class="kr-row"><span class="kr-c">${esc(code)}</span>
        <span class="kr-t">Завантажую довідник…</span></div>${full}`, true);
    }
    const e = L && L.codes[code];
    const ver = L ? 'LOINC ' + L.version : 'LOINC';
    let head;
    if (e) {
      const tags = [tag((L.classes[e.c] || e.c) + ' · ' + e.t)];
      if (LOINC_ST[e.st]) tags.push(tag(LOINC_ST[e.st], 'kr-warn'));
      if (e.un) tags.push(tag('одиниці: ' + e.un));
      if (LOINC_US[e.us]) tags.push(tag(LOINC_US[e.us]));
      head = `<div class="kr-row"><span class="kr-c">${esc(code)}</span><span class="kr-t">${esc(e.n)} ${tags.join(' ')}</span></div>
        <p class="kr-fine">Англійською: ${esc(e.e)}</p>`;
    } else if (L && (L.absent || []).includes(code)) {
      head = `<div class="kr-row"><span class="kr-c">${esc(code)}</span><span class="kr-t">${tag('у ' + ver + ' такого коду немає', 'kr-warn')}
        У документах НСЗУ код ужито, але в довіднику цієї версії його немає: помилка набору або код новіший за наш реліз.</span></div>`;
    } else {
      head = `<div class="kr-row"><span class="kr-c">${esc(code)}</span><span class="kr-t">У документах НСЗУ про програму медичних гарантій
        цей код не трапляється.</span></div>
        <p class="kr-fine">Кодер тримає назви лише тих кодів LOINC, що є в документах НСЗУ${L ? `: ${nf(L.list.length)} із ${nf(L.total)}` : ''}.
          Решту шукайте в повному довіднику.</p>`;
    }
    let html = side('Лабораторний код · LOINC', ver, head + full, true) + rules377(code);

    const used = A ? A.byObs.get(code) || [] : [];
    const own = A ? A.byCode.get(code) || [] : [];
    const fl = A ? flagTags(A, A.flags[code]) : '';
    if (used.length || own.length || fl) {
      const seen = new Map();
      used.forEach((r) => { if (!seen.has(r.code + '|' + r.name)) seen.set(r.code + '|' + r.name, r); });
      const rows = [...seen.values()].map((r) => `<div class="kr-row">${anyCode(r.code)}
        <span class="kr-t">${esc(r.name)} ${tag(A.sv.get(r.sv) || r.sv)} ${r.class ? tag(r.class) : ''}
          ${r.category ? tag(String(r.category).toLowerCase()) : ''} ${r.referral === 'так' ? tag('за направленням') : ''}</span></div>`);
      const self = own.map((r) => `<div class="kr-row"><span class="kr-c">${esc(code)}</span>
        <span class="kr-t">Обліковується як послуга: ${esc(r.name)} ${tag(A.sv.get(r.sv) || r.sv)} ${r.class ? tag(r.class) : ''}
          ${r.note ? tag(r.note) : ''}</span></div>`);
      html += side('Пакет 9: де цей код потрібен', letterSrc(A),
        (rows.length ? `<p class="kr-fine">Код спостереження для ${rows.length === 1 ? 'послуги' : 'послуг'}:</p>` + fold(rows, 10, 'послуг') : '') +
        self.join('') + (fl ? `<p class="kr-fine">${fl}</p>` : '') +
        more('../algorithms/ambulatory.html?q=' + encodeURIComponent(code), 'усі правила — Кодування амбулаторки'));
    }
    const docs = ((NOTES.roz || {}).loinc || {})[code] || [];
    if (docs.length) {
      const T = LAZY.docs.data;
      html += side("Роз'яснення НСЗУ, що згадують код", nf(docs.length), fold(mentionRows(docs, (m) => (T ? T.get(m.d) : '')), 6, 'документів'));
    }
    return html;
  }

  /* Картка ліків: чи реімбурсується МНН за розділом III Порядку, у якій групі й формі.
     Торговельну назву («Депакін») переводить на МНН словник (сфера «liky»). Відповідь лише
     з тексту Порядку: з якими діагнозами виписується рецепт — налаштування ЕСОЗ, їх тут немає. */
  const P194 = '../postanova/index.html?node=part-iii&paragraph=part-iii-p194&q=';
  const P195 = '../postanova/index.html?node=part-iii&paragraph=part-iii-p195&q=';

  function drugHits(name) {
    const R = LAZY.reimb.data;
    if (!R) return [];
    const r = PMG_FIND.search(R.list, name, { scope: 'liky', noDrop: true });
    r.items.sort((a, b) => b.score - a.score);
    return r;
  }

  /* Чи був засіб у переліках попередніх років і в якій формі. Шукаємо за назвою МНН
     до дужки (латинська назва — у дужках), без урахування регістру. */
  function drugHistory(names) {
    const H = LAZY.reimbHist.data;
    if (!H || !H.years) return '';
    const keys = names.filter(Boolean).map((n) => String(n).replace(/\s*\(.*$/, '').trim().toLowerCase());
    const rows = Object.entries(H.years).map(([y, v]) => {
      const m = (v.mnn || []).find((x) => keys.includes(x.mnn.replace(/\s*\(.*$/, '').trim().toLowerCase()));
      return `<div class="kr-row"><span class="kr-c">${esc(y)}</span><span class="kr-t">${m
        ? esc(m.forms.join('; ')) + ` <span class="kr-fine">· ${esc(m.groups.join('; '))}${(m.terms || []).length ? ' · ' + esc(m.terms.join('; ')) : ''}</span>`
        : '<span class="kr-fine">у переліку немає</span>'}</span></div>`;
    }).join('');
    return `<details class="kr-fold"><summary>У переліках 2019–2025 років</summary>${rows}
      <p class="kr-fine">${esc(H.about || '')} Знімок текстів: ${esc(H.snapshot || '')}.</p>
      ${more('../regulatory/index.html', 'тексти актів у «Нормативній базі»')}</details>`;
  }

  function renderDrug(p) {
    need('reimbHist');
    const settled = need('reimb');
    const R = LAZY.reimb.data;
    const src = R ? `пункт 194 розділу III Порядку · редакція ${R.edition || ''}` : 'розділ III Порядку';
    if (!settled) return side('Ліки · «Доступні ліки»', src, '<p class="kr-fine">Завантажую перелік…</p>', true);
    if (!R) return side('Ліки · «Доступні ліки»', src, '<p class="kr-err">Перелік не завантажився. Оновіть сторінку.</p>', true);
    const absent = PMG_FIND.groupsFor(p.name, 'liky').filter((g) => g.absent);
    const r = drugHits(p.name);
    // найкращий збіг і всі рядки тієї самої МНН (одна МНН буває в кількох групах)
    const best = r.items && r.items[0] ? r.items[0].e.inn : '';
    const rows = best ? R.list.filter((e) => e.inn === best) : [];
    let html = '';
    if (absent.length && !rows.length) {
      const g = absent[0];
      html = `<div class="kr-row"><span class="kr-c">${esc(g.to[0])}</span><span class="kr-t">${tag('у розділі III Порядку немає', 'kr-warn')}
        ${esc(g.why)}.</span></div>
        <p class="kr-fine">За програмою «Доступні ліки» реімбурсуються лише МНН і форми, наведені в розділі III Порядку (п. 5 розділу I).
          У стаціонарі лікарські засоби, необхідні для надання послуги, забезпечує заклад (п. 10 розділу I).</p>`;
    } else if (!rows.length) {
      html = `<p class="kr-none">«${esc(p.name)}» серед МНН розділу III Порядку не знайдено. Перевірте назву: торговельну назву
        Кодер знає лише тоді, коли її занесено до словника пошуку.</p>`;
    } else {
      const e0 = rows[0];
      const via = r.items[0].via ? `<p class="kr-fine">${esc(r.items[0].via)}</p>` : (r.note ? `<p class="kr-fine">${esc(r.note)}</p>` : '');
      html = via + `<div class="kr-row"><span class="kr-c">МНН</span><span class="kr-t"><b>${esc(e0.inn)}</b> (${esc(e0.en)})
          ${tag('реімбурсується')}</span></div>` +
        rows.map((e) => `<div class="kr-row"><span class="kr-c">пп. ${esc(e.subpoint)}</span><span class="kr-t">
          ${e.group ? esc(e.group) : esc(R.subpoints[String(e.subpoint)] || '')}
          <span class="kr-fine">· ${esc(e.form)}${e.atc ? ' · АТХ ' + esc(e.atc) : ''}${e.dose ? ' · ' + esc(e.dose) : ''}</span>
          ${e.conditions ? tag('додаткові умови — пункт 195', 'kr-warn') : ''}</span></div>`).join('') +
        `<p class="kr-fine">Рецепт виписує лікар; з якими діагнозами (кодами НК 025) він виписується за кожною групою,
          визначають налаштування ЕСОЗ на підставі наказу МОЗ № 360 — у Кодері їх немає.</p>` +
        more(P194 + encodeURIComponent(e0.inn), 'текст пункту 194') +
        (rows.some((e) => e.conditions) ? more(P195 + encodeURIComponent(e0.inn), 'додаткові умови — пункт 195') : '');
    }
    const hist = drugHistory([rows[0] && rows[0].inn, ...absent.map((g) => g.to[0]), p.name]);
    return side('Ліки · «Доступні ліки»', src, html + hist, true);
  }

  // у виданні НК 026:2021 назви цих кодів зсунуті: n - правильна назва, by - звідки вона, stale - модель ще вчена на старій,
  // say - як цю дію називають у запиті: разом зі словом of (про що вона) ставить код першим у підборі за змістом
  const NAME_SHIFT = {
    '90296-00': { n: 'Ендоскопічний контроль за пептичною виразкою або кровотечею', by: 'листом НСЗУ № 10473/8-15-26' },
    '35400-00': { n: 'Вертебропластика, 1 тіло хребця', by: 'ACHI, 10-те видання', stale: true },
    '35400-01': { n: 'Вертебропластика, ≥ 2 тіл хребця', by: 'ACHI, 10-те видання', stale: true },
    '35412-00': { n: 'Ендоваскулярна оклюзія мозкової аневризми або артеріовенозної мальформації', by: 'ACHI, 10-те видання', stale: true,
      say: ['ембол', 'койлі', 'спіра'], of: ['аневр', 'мальф'] },
  };
  const ivName = (c) => {
    const e = N26.get(c) || {};
    return e.printed ? `${e.n} (назва за ${NAME_SHIFT[c].by}; у НК 026:2021 — «${e.printed}»)` : e.n || '';
  };

  /* Діагнози до процедури, знайденої за назвою. Джерело - поле ОДК у додатку до листа НСЗУ 10473/8-15-26 (пакет 9)
     і склад ОДК у Таблиці співставлення; Кодер нічого не добирає сам. Рубрики найбільшого класу МКХ-10 - першими. */
  function dxForProcedure(codes) {
    if (!need('amb') || !LAZY.amb.data) return '';
    const A = LAZY.amb.data;
    const recs = [].concat(...codes.map((c) => A.byCode.get(c) || []));
    const nums = [...new Set([].concat(...recs.map((r) => r.odk || [])))].filter((o) => A.odk[o] && ODKN.has(o));
    if (!nums.length || nums.length > 3) return '';
    // у знайдених кодів різні вимоги - спільного переліку немає, відповідь дає картка самого коду
    if (new Set(recs.filter((r) => (r.odk || []).length).map((r) => [...r.odk].sort().join())).size > 1) return '';
    const from = [...new Set(recs.filter((r) => (r.odk || []).length).map((r) => r.code))];
    // діагноз веде одразу до випадку з першим знайденим втручанням: група, пакети, сума
    const iv0 = from[0];
    const row = (c) => `<button type="button" class="kr-hit" data-q="${esc(c + ' ' + iv0)}">
      <span class="kr-c">${esc(c)}</span><span class="kr-t">${esc((N25.get(c) || {}).n || '')}</span></button>`;
    return `<section class="kr-found"><h2>Діагнози, з якими обліковують · пакет 9</h2>
      <p class="kr-fine">Для ${from.slice(0, 4).map((c) => chip(c, c, (N26.get(c) || {}).n)).join(' ')}${from.length > 4 ? ' та ще ' + (from.length - 4) : ''}
        додаток 1 до листа НСЗУ № 10473/8-15-26 окремих діагнозів не називає, лише вимогу до ОДК: ${nums.join(', ')}.
        Нижче рубрики, коди яких є в ${nums.length === 1 ? 'цій ОДК' : 'цих ОДК'}; діагноз обирають за станом пацієнта.
        Натисніть діагноз, і Кодер складе випадок із ${esc(iv0)}: можливі групи ДСГ, пакети й сума в стаціонарі.</p>` +
      nums.map((n) => {
        const o = ODKN.get(n);
        const all = Object.keys(DX).filter((c) => DX[c][0].includes(o._i));
        const size = {};
        all.forEach((c) => { size[c[0]] = (size[c[0]] || 0) + 1; });
        const rub = [...new Set(all.map((c) => c.slice(0, 3)))].filter((c) => N25.has(c))
          .sort((a, b) => size[b[0]] - size[a[0]] || (a < b ? -1 : 1));
        return `<details class="kr-pdx" open><summary>${esc(o.id)} · ${esc(o.name)} <span class="kr-src">${nf(all.length)} кодів</span></summary>` +
          rub.slice(0, 10).map(row).join('') +
          (rub.length > 10 ? `<details class="kr-pdx"><summary>Ще рубрик: ${nf(rub.length - 10)}</summary>${rub.slice(10).map(row).join('')}</details>` : '') +
          `<p class="kr-fine">${chip(o.id, o.id, o.name)} — усі коди цієї ОДК</p></details>`;
      }).join('') + '</section>';
  }

  let WORDS = null;          // словник слів назв НК 025, НК 026 і ДСГ — для виправлення опечаток
  function renderWords(p) {
    const blocks = [];
    let notes = [];
    // Довідник, де слова немає, виправляє його як опечатку на схоже слово своїх назв («кольпоскопія» у ДСГ →
    // «колоноскопія»). Якщо саме слово знайшлося хоч в одному довіднику, такі здогадки не показуємо.
    const guesses = [];
    let direct = 0, absentLiky = false;
    // певний збіг: знайшлися всі слова запиту (або їхні відповідники зі словника), без відкидання слів
    let sure = 0;
    const isSure = (note) => !/показано без /.test(note || '');
    const one = (title, list, map, toQ, getName, odks) => {
      const r = PMG_FIND.search(list, p.text);
      if (!r.items.length) return [];
      const guess = /^схоже написання/.test(r.note || '');
      if (!guess) direct++;
      if (!guess && isSure(r.note)) sure++;
      const into = guess ? [] : blocks;
      // частковий збіг стосується лише свого довідника: в інших усі слова могли знайтися
      if (r.note && !guess) notes.push(isSure(r.note) ? r.note : `${title}: ${r.note}`);
      r.items.sort((a, b) => b.score - a.score || (a.e.c < b.e.c ? -1 : 1));
      const CAP = 12;
      if (guess) guesses.push({ note: r.note, html: into });
      into.push(`<section class="kr-found"><h2>${esc(title)} <span class="kr-src">${nf(r.items.length)}</span></h2>` +
        r.items.slice(0, CAP).map((x) => `<button type="button" class="kr-hit" data-q="${esc(toQ(x.e))}">
          <span class="kr-c">${esc(x.e.c)}</span><span class="kr-t">${esc(getName(x.e))}${hitGroups(x.e.c, odks, r.items.length > 3, toQ(x.e))}</span></button>`).join('') +
        (r.items.length > CAP ? `<p class="kr-fine">Показано ${CAP} з ${nf(r.items.length)}. Уточніть запит або відкрийте довідник.</p>` : '') +
        '</section>');
      return guess ? [] : r.items.slice(0, CAP).map((x) => x.e.c);
    };
    // стани з критеріїв паліативних послуг: «апалічний синдром» → R40.3, якого немає в НК 025:2021
    const pal = PAL_STATES.length && !isText(p.text) ? PMG_FIND.search(PAL_STATES, p.text, { noDrop: true }) : { items: [] };
    if (pal.items.length) {
      direct++; sure++;
      blocks.push(`<section class="kr-found"><h2>Стан у критеріях паліативних послуг · ${esc(CORE.palliative.act)}</h2>` +
        pal.items.map((x) => `<button type="button" class="kr-hit" data-q="${esc(x.e.dx[0])}">
          <span class="kr-c">${esc(x.e.dx.join(', '))}</span><span class="kr-t">${esc(x.e.n)}
            <span class="kr-fine">· ${esc(x.e.svc.map(([pk, c]) => c + ' (пакет ' + pk + ')').join(', '))}</span></span></button>`).join('') + '</section>');
    }
    const dxFound = one('Діагнози · НК 025', NK025, N25, (e) => e.c, (e) => e.n);
    const ivFound = one('Втручання · НК 026', NK026.filter((e) => RE_ACHI.test(e.c)), N26, (e) => e.c, (e) => e.n,
      uniq([].concat(...dxFound.map(dxOdk))));
    // назва процедури («гастроскопія») у назвах діагнозів не трапляється: показуємо, з якими діагнозами її обліковують
    if (!dxFound.length && ivFound.length && !isText(p.text)) blocks.push(dxForProcedure(ivFound));
    one('Групи · ДСГ', CORE.groups.filter((g) => inGrid(g) && !g.sfx), GROUP, (g) => 'ДСГ ' + g.c, (g) => g.t);
    one('Послуги й посади · ЕСОЗ', ESOZ, ESOZM, (e) => (e.k === 'position' ? 'посада ' + e.c : e.c), (e) => e.n);
    // ліки за «Доступними ліками»: торговельна назва → МНН через словник; рядок — МНН і група
    if (!isText(p.text)) {
      need('reimb');
      const R = LAZY.reimb.data;
      const absent = PMG_FIND.groupsFor(p.text, 'liky').filter((g) => g.absent);
      if (R) {
        const r = PMG_FIND.search(R.list, p.text, { scope: 'liky', noDrop: true });
        if (r.items.length) {
          if (r.note) notes.push(r.note);
          direct++; sure++;
          r.items.sort((a, b) => b.score - a.score);
          const seen = new Set();
          const uniq = r.items.filter((x) => (seen.has(x.e.inn + '|' + x.e.group) ? false : seen.add(x.e.inn + '|' + x.e.group)));
          blocks.push(`<section class="kr-found"><h2>Ліки · «Доступні ліки» <span class="kr-src">${nf(uniq.length)}</span></h2>` +
            uniq.slice(0, 12).map((x) => `<button type="button" class="kr-hit" data-q="${esc('ліки ' + x.e.inn)}">
              <span class="kr-c">пп. ${esc(x.e.subpoint)}</span><span class="kr-t">${esc(x.e.inn)} <span class="kr-fine">· ${esc(x.e.group || x.e.form)}</span></span></button>`).join('') +
            (uniq.length > 12 ? `<p class="kr-fine">Показано 12 з ${nf(uniq.length)}.</p>` : '') + '</section>');
        }
      }
      if (absent.length) {
        absentLiky = true;
        blocks.push(`<section class="kr-found"><h2>Ліки · «Доступні ліки»</h2>` + absent.map((g) =>
          `<button type="button" class="kr-hit" data-q="${esc('ліки ' + g.q[0])}"><span class="kr-c">—</span>
            <span class="kr-t">${esc(g.to[0])}: у розділі III Порядку немає</span></button>`).join('') + '</section>');
      }
    }
    // LOINC: лише коди з документів НСЗУ; увесь довідник (109 тис.) — на власній сторінці
    need('loinc');
    const L = LAZY.loinc.data;
    const before = blocks.length;
    if (L) one('Лабораторні · LOINC у документах НСЗУ', L.list, null, (e) => e.c, (e) => e.n);
    // опечатка: виправляємо весь запит за назвами всіх довідників одразу й відповідаємо, як на правильно написаний
    if (!direct && !absentLiky && guesses.length && !p.fixed && !isText(p.text) && need('loinc', 'reimb')) {
      WORDS = WORDS || PMG_FIND.vocabulary([].concat(NK025.map((e) => e._t || PMG_SEARCH.text(e.n)),
        NK026.map((e) => e._t || PMG_SEARCH.text(e.n)), CORE.groups.map((g) => PMG_SEARCH.text(g.t))));
      const ch = PMG_FIND.rewrite(p.text, WORDS, { scopes: [''] }).changes;
      let text = PMG_SEARCH.text(p.text);
      for (const c of ch) text = text.replace(c.from, c.to);
      if (ch.length && text !== PMG_SEARCH.text(p.text)) {
        return `<p class="kr-fine">схоже написання: шукаю «${esc(text)}».</p>` + renderWords(Object.assign({}, p, { text, fixed: true }));
      }
    }
    if (!direct && !absentLiky) for (const x of guesses) { blocks.push(...x.html); notes.push(x.note); }
    // чекаємо, доки відповість решта довідників: назва ліків чи аналізу моделі не потребує
    const others = need('loinc') && (isText(p.text) || need('reimb'));
    const near = !sure && !absentLiky && others ? modelBlocks(p.text, true) : '';
    // певний збіг слів є, але питають про оплату чи правило: пункт постанови - першим
    const law = sure || absentLiky ? modelBlocks(p.text, false) : '';
    // довгий текст в адресу іншої сторінки не переносимо: у листах бувають персональні дані
    const allLoinc = isText(p.text) ? more('../classifiers/loinc.html', 'довідник LOINC')
      : more('../classifiers/loinc.html?q=' + encodeURIComponent(p.text),
        `шукати «${p.text}» в усьому LOINC${L ? ' — ' + nf(L.total) + ' кодів' : ''}`);
    if (blocks.length > before) blocks[blocks.length - 1] = blocks[blocks.length - 1].replace('</section>', allLoinc + '</section>');
    if (near && !blocks.length) return near + (isText(p.text) || RE_ASK.test(p.text) ? '' : allLoinc);
    if (!blocks.length && isText(p.text)) {
      return `<p class="kr-none">Кодів у цьому тексті Кодер не знайшов, і за його словами в довідниках нічого немає.
        Щоб знайти код за словами, залиште в полі два-три слова.</p>`;
    }
    if (!blocks.length) {
      return `<p class="kr-none">За словами «${esc(p.text)}» нічого не знайдено ні в НК 025, ні в НК 026, ні серед ДСГ,
        кодів ЕСОЗ і лабораторних кодів із документів НСЗУ.</p>${allLoinc}`;
    }
    notes = [...new Set(notes)];
    // знайдено лише частину слів («болить спина» → усе зі словом «спина»): підбір за змістом - перший, це - згорнуто
    if (near && direct) {
      return near + `<details class="kr-model-weak"><summary>Збіг лише частини слів</summary>
        <p class="kr-fine">${esc(notes.join(' · '))}</p>${blocks.join('')}</details>` + (blocks.length > before ? '' : `<p class="kr-fine">${allLoinc}</p>`);
    }
    if (near) blocks.push(near);
    return law + (notes.length ? `<p class="kr-fine">${esc(notes.join(' · '))}</p>` : '') + blocks.join('') +
      (blocks.length > before ? '' : `<p class="kr-fine">Шукаєте лабораторний показник? ${allLoinc}</p>`);
  }

  // ── теми кодування: «грип» → усі коди стану, групи ДСГ, пакети ───────────
  /* Тема — набір кодів, зібраний руками (data/coding_topics.json, збирач koduvannia/build_topics.py; кожен код
     звірено з класифікатором). Кодер тут нічого не додумує: групи, пакети й суми — з тих самих Таблиці
     співставлення й постанови, що й для одного коду. Тема спрацьовує лише на точну назву запиту (або ту саму
     назву, набрану не в тій розкладці чи латиницею); решта слів іде звичайним пошуком. */
  const tkey = (s) => PMG_SEARCH.text(s).replace(/\s+/g, ' ').trim();

  function indexTopics(d) {
    d.byQ = new Map();
    d.byId = new Map();
    for (const t of d.topics) {
      d.byId.set(t.id, t);
      for (const q of t.q.concat(t.title)) d.byQ.set(tkey(q), t);
    }
    return d;
  }

  function topicFor(raw) {
    const T = LAZY.topics.data;
    if (!T) return null;
    const keys = [tkey(raw)].concat(PMG_SEARCH.variants(raw).map((v) => tkey(v.text)));
    for (const k of keys) if (T.byQ.has(k)) return T.byQ.get(k);
    // кілька слів: інший порядок («зупинка кровотечі гастроскопія») чи опечатка («гастроскуопія …»); усі слова мають збігтися
    const bag = (x) => tkey(x).split(' ').filter((w) => w.length > 1).map(PMG_FIND.stem).sort().join(' ');
    const n = bag(raw).split(' ').length;
    if (n < 2 || n > 6) return null;
    if (!T.byBag) {
      T.byBag = new Map([...T.byQ].map(([q, t]) => [bag(q), t]));
      T.voc = PMG_FIND.vocabulary([...T.byQ.keys()]);
    }
    if (T.byBag.has(bag(raw))) return T.byBag.get(bag(raw));
    const fixed = bag(PMG_FIND.rewrite(raw, T.voc, { scopes: [] }).query);
    return fixed.split(' ').length === n ? T.byBag.get(fixed) || null : null;
  }

  const dxName = (c) => (N25.get(c) || {}).n || '';
  const codeChips = (codes) => codes.map((c) => chip(c, c, dxName(c) || (N26.get(c) || {}).n)).join(' ');
  const sumOf = (g) => { const r = calc(g); return r ? nf(r.total, 2) + ' грн' : ''; };

  function topicDx(t) {
    // у таблиці теми лише кінцеві коди; рубрика — заголовок групи, якщо кодів під нею кілька
    const rubs = new Map();
    for (const c of t.dx) pushTo(rubs, c.slice(0, 3), c);
    const row = (c) => `<div class="kr-row">${chip(c, c)}<span class="kr-t">${esc(dxName(c))}</span></div>`;
    return [...rubs].map(([r, list]) => {
      if (list.length === 1) return row(list[0]);
      return `<div class="kr-row"><span class="kr-c">${esc(r)}</span><span class="kr-t">${esc(dxName(r))}` +
        `<details class="kr-fold"><summary>${nf(list.length)} ${plural(list.length, ['код', 'коди', 'кодів'])} теми під рубрикою</summary>` +
        list.map((c) => `<div class="kr-sub">${chip(c, c)} ${esc(dxName(c))}</div>`).join('') + '</details></span></div>';
    }).join('');
  }

  function renderTopic(t, p) {
    const T = LAZY.topics.data;
    const src = 'бібліотека тем кодування';
    const checked = (t.checked || []).join('; ');
    let html = side(`Тема: ${t.title}`, src,
      `<p class="kr-fine">Коди НК 025, якими цей стан кодують основним діагнозом: ${nf(t.dx.length)}. Натисніть код — побачите
        його повний шлях до групи й суми.</p>` + topicDx(t) +
      (checked ? `<p class="kr-fine">Кожен код теми перевірено окремо: ${esc(checked)}. Кодів, яких немає в таблиці теми, картка не показує.</p>` : ''), true);

    // терапевтичні групи: куди ведуть коди теми без втручань
    const byRoot = new Map();
    for (const c of t.dx) {
      for (const g of roots(dxGroups(c))) {
        if (!byRoot.has(g.root)) byRoot.set(g.root, { g, codes: [] });
        byRoot.get(g.root).codes.push(c);
      }
    }
    const ther = [...byRoot.values()].sort((a, b) => b.codes.length - a.codes.length || (b.g.k[0] || 0) - (a.g.k[0] || 0));
    // коди теми з Додатка 3 до наказу № 377: сума групи для них - з × 0,6
    const ambTopic = (g, codes) => {
      const low = (codes || []).filter((c) => ambShort(g, c));
      return low.length ? ` <span class="kr-fine">· × 0,6 (наказ № 377, Додаток 3)${low.length === codes.length ? '' : ` для ${esc(low.slice(0, 8).join(', '))}${low.length > 8 ? ` і ще ${nf(low.length - 8)}` : ''}`}: <b>${nf(calc(g, { amb_assoc: true }).total, 2)} грн</b></span>` : '';
    };
    const grRow = (g, codes) => `<div class="kr-row">${chip(g.c, 'ДСГ ' + g.c)}<span class="kr-t">${esc(g.t)}
        ${tag('вага ' + kf((g.k || [])[0]))} <b class="kr-sum">${esc(sumOf(g))}</b>
        ${codes ? `<span class="kr-fine">· коди: ${esc(codes.slice(0, 8).join(', '))}${codes.length > 8 ? ` і ще ${nf(codes.length - 8)}` : ''}</span>` : ''}${ambTopic(g, codes)}</span></div>`;

    // хірургічні групи: втручання теми в межах ОДК її діагнозів
    const odks = uniq([].concat(...t.dx.map(dxOdk)));
    const surg = [];
    // позначений експертом як основний - перший, «не ендоскопія» й відкриті операції - наприкінці
    const ivRank = (r) => (/^основний код/i.test(r.why || '') ? 0 : /^(не ендоскоп|відкрита операція)/i.test(r.why || '') ? 2 : 1);
    for (const r of (t.iv || []).slice().sort((a, b) => ivRank(a) - ivRank(b))) {
      for (const c of r.codes) {
        const gs = roots(ivGroupsIn(c, odks));
        surg.push(`<div class="kr-row">${chip(c, c)}<span class="kr-t">${esc(ivName(c))}
          ${gs.length ? gs.map((g) => `<span class="kr-fine">→ ${chip(g.c, 'ДСГ ' + g.c, g.t)} вага ${esc(kf((g.k || [])[0]))} · ${esc(sumOf(g))}</span>`).join(' ')
            : tag(IV[c] ? 'у межах ОДК теми групи не дає' : 'у групуванні не бере участі')}
          ${r.why ? `<span class="kr-fine">· ${esc(r.why)}</span>` : ''}</span></div>`);
      }
    }
    html += side('Стаціонар: групи ДСГ і базова сума', 'постанова № 1808, додатки 1 і 2; п. 38',
      (ther.length ? `<p class="kr-fine">Без втручань (група за основним діагнозом):</p>` + fold(ther.map((x) => grRow(x.g, x.codes)), 6, 'груп')
        : '<p class="kr-none">Коди теми не ведуть до терапевтичних груп з вагою в постанові.</p>') +
      (surg.length ? `<p class="kr-fine">З типовим втручанням:</p>` + surg.join('') : '') +
      `<p class="kr-fine">Сума базова: ставка × вага × частка застосування, без умов випадку. Точна група залежить від
        супутніх діагнозів і втручань — натисніть код, щоб порахувати свій випадок.</p>`);

    // пакети: послуги Таблиці співставлення з кодами теми або з її групами
    const pk = new Map();
    const svcIds = new Set([].concat(...t.dx.map((c) => BY_ICD[c] || [])));
    const rootsAll = new Set(ther.map((x) => x.g.root));
    SVC.forEach((s, i) => { if (svcIds.has(i) || (s.c && rootsAll.has(s.c))) for (const n of s.p) pk.set(n, (pk.get(n) || 0) + 1); });
    if (pk.size) {
      html += side('Пакети', 'Таблиця співставлення, таблиця 1',
        `<div class="kr-chips">${[...pk].sort((a, b) => b[1] - a[1]).map(([n, k]) => chip('пакет ' + n, 'пакет ' + n, `послуг Таблиці: ${k}`)).join(' ')}</div>
        <p class="kr-fine">Пакети, у послугах Таблиці співставлення яких є коди теми або її групи ДСГ.</p>`);
    }

    if ((t.esoz || []).length) {
      html += side('Послуги ЕСОЗ', 'довідник ЕСОЗ із документів НСЗУ', t.esoz.map((r) => r.codes.map((c) =>
        `<div class="kr-row">${chip(c, c)}<span class="kr-t">${esc((ESOZM.get(c) || {}).n || '')} <span class="kr-fine">· ${esc(r.why)}</span></span></div>`).join('')).join(''));
    }

    const icpcSrc = esc(T.icpc2_source || 'Наказ МОЗ від 04.01.2018 № 13');
    html += side('Первинна ланка · ICPC-2', 'ICPC-2-E за таблицею співставлення з МКХ-10',
      ((t.icpc2 || []).length
        ? t.icpc2.map((r) => {
          const via = r.icd.slice(0, 6).join(', ') + (r.icd.length > 6 ? ` і ще ${r.icd.length - 6}` : '');
          return `<div class="kr-row"><span class="kr-c">${esc(r.c)}</span><span class="kr-t">${esc(r.n)}` +
            (r.wide ? ' ' + tag('ширший за тему', 'kr-warn') : '') +
            (r.why ? ` <span class="kr-fine">· ${esc(r.why)}</span>` : '') +
            (via ? ` <span class="kr-fine">· з кодів теми: ${esc(via)}</span>` : '') + '</span></div>';
        }).join('') +
          `<p class="kr-fine">Коди ICPC-2-E (${icpcSrc}); «з кодів теми» — коди МКХ-10, які Таблиця співставлення наказу ставить цьому коду у відповідність. «Ширший за тему» — під цим кодом ICPC-2 є й інші стани.</p>`
        : `<p class="kr-fine">Коду ICPC-2-E саме для цього стану в класифікації (${icpcSrc}) немає.</p>`) +
      '<p class="kr-fine">Первинну медичну допомогу (пакет 1) оплачують за капітаційною ставкою: окремої оплати за випадок немає.</p>');

    const extra = [];
    for (const r of t.also || []) extra.push(`<p class="kr-fine">${codeChips(r.codes)} — ${esc(r.why)}</p>`);
    if (extra.length) html += side('Поруч із темою', 'не основний діагноз теми', extra.join(''));
    if ((t.not || []).length) {
      html += side('Не плутати', '', t.not.map((r) => `<p class="kr-fine">${codeChips(r.codes)} — ${esc(r.why)}</p>`).join(''));
    }
    if ((t.see || []).length) {
      html += `<p class="kr-fine">Сусідні теми: ${t.see.map((id) => T.byId.get(id)).filter(Boolean)
        .map((s) => chip(s.title, s.q[0])).join(' ')}</p>`;
    }
    // звичайного пошуку під темою немає (слово власника 16.12.2026): збіг слів у назвах давав чужі коди,
    // а тема — це перевірена таблиця. Пошук за словами лишається для запитів, що не є назвою теми.
    return html;
  }

  function welcome() {
    return `<div class="kr-welcome">
      <p>Уведіть код — побачите весь його шлях: до якої ОДК належить, у які групи веде, якою послугою
        Таблиці співставлення закривається і скільки це в гривнях.</p>
      <p>Починати можна з будь-якого рівня: з діагнозу, втручання, групи, ОДК чи пакета. Не знаєте коду —
        пишіть словами, хоч і побутовими: «водянка живота», «дитина проковтнула батарейку». Якщо таких слів у назвах
        немає, Кодер підбере коди, найближчі за змістом.</p>
      <p>Питання про оплату чи правило — теж своїми словами: «скільки платять за пологи», «чи оплатять за паперовим
        направленням». Кодер покаже пункт Порядку, де про це написано.</p>
      <p>Код послуги чи посади ЕСОЗ і лабораторний код LOINC теж можна: Кодер покаже, як послугу обліковують
        у пакеті 9, якими кодами спостережень записують результат і де про це писала НСЗУ.</p>
      <p>Клас пакета 9 — «клас ендоскопія урологічна», «клас амбулаторна хірургія»: коефіцієнт класу, що специфікація
        вимагає саме для нього (організація, спеціалісти, обладнання) і які коди до нього входять.</p>
      <p>Назва стану — «грип», «застуда», «апендицит», «пологи»: Кодер покаже тему цілком — усі коди НК 025,
        якими стан кодують, куди вони ведуть у ДСГ і скільки це коштує, типові втручання і пакети.</p>
      <p>Назва ліків — МНН чи торговельна («ліки Депакін», «метформін»): Кодер скаже, чи реімбурсується засіб
        за програмою «Доступні ліки», у якій групі й формі, і відкриє пункт 194 Порядку.</p>
      <p>Можна вставити й абзац або цілий текст листа: Кодер знайде в ньому всі коди й покаже, яких немає
        в класифікаторах, які набрано кирилицею чи обірвано. Текст лишається у вашому браузері.</p>
    </div>`;
  }

  // ── примітки до рівня (накази, листи) ────────────────────────────────
  function fillNotes(codes, main) {
    const box = $('krNotes');
    if (!box) return;
    loadNotes().then((n) => {
      if ($('krNotes') !== box) return;
      const out = [];
      for (const c of codes) {
        const r = n.r182.get(c);
        if (r) {
          const w = n.wording[r.w];
          out.push(`${esc(c)} · наказ № 182 (реабілітація): ${esc((r.cats || []).join(', '))}` +
            (w ? `; основним — ${esc(String(w.text || w).toLowerCase())}` : '') +
            ` ${more('../algorithms/rehab.html', 'наказ 182')}`);
        }
        const a = n.a377.get(c);
        // Додаток 3: амбулаторно-асоційоване втручання — називаємо й коефіцієнт (п. 38 пп. 13 Порядку: ×0,6 до ваги ДСГ),
        // але не стверджуємо, що випадок оплачено з ним: це видно лише у звіті про оплату (слово власника 25.12.2026)
        const aiv = a && a.find((x) => x.intervention);
        if (aiv) out.push(`${esc(c)} · наказ № 377, Додаток 3: <b>амбулаторно-асоційоване втручання</b> ` +
          `(пакети ${esc((aiv.packages || []).join(', '))}). Для таких втручань у стаціонарі передбачено коефіцієнт 0,6 ` +
          `до ваги ДСГ (п. 38 пп. 13 Порядку № 1808); чи застосовано його, видно у звіті про оплату` +
          (aiv.note ? `. Виняток за наказом: ${esc(aiv.note.replace(/^Усі амбулаторно-асоційовані інтервенції /, '').replace(/[.\s]+$/, ''))}` : '') +
          `. ${more('../algorithms/index.html?code=' + encodeURIComponent(c), 'наказ 377')}`);
        else if (a && signedIn()) {
          const st = a.find((x) => x.source_id === 'appendix-3'), prof = c !== main && a.some((x) => x.source_id === 'appendix-4');
          const who = st && [st.children ? 'діти' : '', st.adults ? 'дорослі, крім кодів Y36 та Y96' : ''].filter(Boolean).join('; ');
          if (st || prof) out.push(`${esc(c)} · наказ № 377: ` + [
            st ? `<b>амбулаторно-асоційований стан</b> (${who}; ${st.pkg4_only ? 'лише пакет ' + esc(st.pkg4_only) : 'пакети ' + esc(st.packages.join(', '))}), у стаціонарі вага ДСГ × 0,6` : '',
            prof ? 'за сервісом «Консультування та лікування» пакета 9 обліковують лише в епізоді «Профілактика»' : '',
          ].filter(Boolean).join('; ') + `. ${more('../algorithms/index.html?code=' + encodeURIComponent(c), 'наказ 377')}`);
        }
        else if (a) out.push(`${esc(c)} · наказ № 377: ${esc([...new Set(a.map((x) => x.source_title))].join('; '))} ${more('../algorithms/index.html?code=' + encodeURIComponent(c), 'наказ 377')}`);
        const kind = RE_ACHI.test(c) ? 'achi' : 'icd';
        const docs = (n.roz[kind] || {})[c];
        if (docs && docs.length) out.push(`${esc(c)} · згадано в роз'ясненнях НСЗУ: ${nf(docs.length)} ${more('../rozjasnennya/index.html?doc=' + docs[0].d, 'відкрити перше')}`);
        // Стандарти ДЕЦ: категорія, у паспорті документа якої є цей код або його рубрика.
        // Ті самі правила збігу, що на сторінці ДЕЦ (dec/app.js): K50 охоплює K50.9, і навпаки.
        if (kind === 'icd') {
          // ключ категорії в dec_icd.json — латинський слаг, тож підписуємо документом, з якого
          // взято коди («Протокол ГС 2023-1742»), а ведемо на сторінку ДЕЦ за самим кодом
          const hit = n.dec.filter((d) => d.codes.some((x) => x === c || c.startsWith(x + '.') || x.startsWith(c + '.')));
          if (hit.length) {
            const docs = [...new Set(hit.map((d) => d.from).filter(Boolean))];
            out.push(`${esc(c)} · стандарти ДЕЦ МОЗ: ${nf(hit.length)} ${hit.length === 1 ? 'категорія' : 'категорій'}` +
              (docs.length ? ` (${esc(docs.slice(0, 3).join('; '))}${docs.length > 3 ? '…' : ''})` : '') +
              ` ${more('../dec/index.html?q=' + encodeURIComponent(c), 'відкрити в реєстрі ДЕЦ')}`);
          }
        }
      }
      box.innerHTML = out.length ? '<p class="kr-fine">Примітки до коду:</p><ul>' + out.map((x) => `<li>${x}</li>`).join('') + '</ul>' : '';
    });
  }

  // ── керування ────────────────────────────────────────────────────────
  /* Належність до пакета за алгоритмом НСЗУ — «за кодом» і «за пакетом» (у Кодері з 18.12.2026, етап 5 злиття):
     спільний модуль pkg-rules.js, до 18.12.2026 ним користувалась і шухляда «Кодування випадку». Таблиці pmg_rules і
     pmg_rule_dicts лежать під RLS, тому блок бачать лише ті, хто ввійшов; гість — рядок лише в картці пакета.
     Дані довантажуються після першої відповіді й перемальовують її, як need(). */
  const PKGR = new Map();     // ключ → { st: 'loading' | 'ready' | 'error', v, err }
  function pkgLoad(key, load) {
    const R = window.PMG_PKG_RULES;
    if (!PKGR.has(key)) {
      const rec = { st: 'loading' };
      PKGR.set(key, rec);
      Promise.all([R.loadSmall(), load(R)])
        .then(([, v]) => { rec.st = 'ready'; rec.v = v; },
          (e) => { rec.st = 'error'; rec.err = String((e && e.message) || e); })
        .then(() => run());
    }
    return PKGR.get(key);
  }
  const pkgCond = (r) => window.PMG_PKG_RULES.conds(r).map((c) => `<div class="kr-cond"><b>${esc(c.label)}</b>${c.known
      ? ` <span class="kr-src">${esc(c.key)}</span>` : ''}: ${c.dict
      ? `<button type="button" class="kr-dictbtn" data-pkgdict="${esc(c.dict.dict)}" data-pkgtab="${esc(c.dict.tab)}">показати перелік</button>`
      : esc(c.text)}</div>`).join('') || '<span class="kr-fine">додаткових умов немає</span>';
  const pkgRule = (r) => `<div class="kr-rule"><div>${r.service_code ? `<span class="kr-c">послуга ${esc(r.service_code)}</span> ` : ''}${esc(r.service_name || '')}${r.class ? ' ' + tag(window.PMG_PKG_RULES.valueUa(r.class)) : ''}</div>${pkgCond(r)}</div>`;
  const PKG_SRC = 'алгоритм належності до пакетів НСЗУ';

  /* kind 'code' — val: перелік кодів випадку (до трьох); kind 'pkg' — val: номер пакета. */
  function pkgRulesBlock(kind, val) {
    const R = window.PMG_PKG_RULES;
    if (!R) return '';
    if (!R.user() && !R.token()) {
      return kind === 'pkg' ? `<p class="kr-fine">За якими умовами ЕСОЗ відносить випадок до пакета (алгоритм
        належності НСЗУ), Кодер показує тим, хто ввійшов у портал.</p>` : '';
    }
    if (!R.token()) {
      return side('Належність до пакета', PKG_SRC, `<p class="kr-fine">Ви ввійшли, але сторінка не змогла прочитати ключ
        сесії зі сховища браузера. Вийдіть з порталу і зайдіть знову.</p>`);
    }
    const parts = (kind === 'pkg' ? [val] : val).map((v) => {
      const rec = pkgLoad(kind + '|' + v, kind === 'pkg' ? (M) => M.byPkg(v) : (M) => M.byCode(v));
      if (rec.st === 'loading') return `<p class="kr-fine">${kind === 'pkg' ? '' : esc(v) + ': '}читаю алгоритм належності…</p>`;
      if (rec.st === 'error') return `<p class="kr-fine">Алгоритм належності не завантажився: ${esc(rec.err)}.</p>`;
      if (kind === 'pkg') {
        return rec.v.length ? `<details class="kr-fold"><summary>Правил алгоритму для пакета ${esc(v)}: ${nf(rec.v.length)}</summary>
            ${rec.v.slice(0, 300).map(pkgRule).join('')}</details>`
          : `<p class="kr-none">Для пакета ${esc(v)} правил в алгоритмі немає.</p>`;
      }
      const x = rec.v;
      if (!x.found) {
        return `<p class="kr-fine"><b>${esc(v)}</b> — немає в жодному переліку алгоритму. Це не означає, що послуга не
          належить пакету: умову могло бути задано не переліком кодів, а іншим полем.</p>`;
      }
      return `<p><b>${esc(v)}</b> — пакети, чиї правила посилаються на цей код:
          ${x.pkgs.size ? [...x.pkgs.keys()].map((p) => chip('пакет ' + p, 'пакет ' + p)).join(' ') : '<span class="kr-fine">жодного</span>'}</p>
        ${[...x.pkgs.entries()].map(([p, rs]) => `<details class="kr-fold"><summary>Пакет ${esc(p)}: ${nf(rs.length)} ${rs.length === 1 ? 'правило' : rs.length < 5 ? 'правила' : 'правил'} алгоритму</summary>
          ${rs.map(pkgRule).join('')}</details>`).join('')}
        ${x.where.length ? `<p class="kr-fine">Стоїть у переліках: ${x.where.map((w) => esc(w.replace('|', ' · вкладка '))).join(', ')}.</p>` : ''}`;
    }).join('');
    return side('Належність до пакета', PKG_SRC, parts +
      '<p class="kr-fine">Умови алгоритму, за якими ЕСОЗ відносить медичну послугу до пакета; належність визначає вся сукупність умов правила, не один код.</p>');
  }

  function run() {
    if (!CORE) return;
    const raw = PMG_SEARCH.dash ? PMG_SEARCH.dash($('krQ').value) : $('krQ').value;
    const p = parse(raw);
    let html = '', status = '';
    const url = new URL(location.href);
    // Абзац чи лист в адресу сторінки не пишемо (у листах бувають персональні дані) —
    // лише короткі запити й переліки кодів.
    if (raw.trim() && (!isText(raw) || p.kind === 'case')) url.searchParams.set('q', raw.trim()); else url.searchParams.delete('q');
    url.searchParams.delete('code');
    history.replaceState(null, '', url);
    mode = p.kind;
    if (p.kind === 'text') lastText = null;
    document.body.classList.toggle('kr-textmode', p.kind === 'text');   // рівні ланцюжка тут ні до чого — ховаємо

    if (p.kind === 'empty') { html = welcome(); }
    else if (p.kind === 'unknown') { html = `<p class="kr-none">${esc(p.what)} — ${esc(p.why || 'такого коду немає')}.</p>`; }
    else if (p.kind === 'case') {
      const badDx = p.dx.filter((c) => !N25.has(c) && !DX[c]);
      const badIv = p.iv.filter((c) => !N26.has(c) && !IV[c]);
      if (badDx.length || badIv.length) {
        status = `<span class="kr-err">Немає в класифікаторах: ${esc(badDx.concat(badIv).join(', '))}. Перевірте код.</span>`;
      }
      const dx = p.dx.filter((c) => !badDx.includes(c)), iv = p.iv.filter((c) => !badIv.includes(c));
      if (dx.length || iv.length) {
        html = renderCase({ dx, iv, meta: p.meta || {} }) + pkgRulesBlock('code', dx.slice(0, 1).concat(iv).slice(0, 3));
        if (dx.length === 1 && !iv.length && GROUP.has(dx[0])) {
          status += ` ${esc(dx[0])} — це ще й код ДСГ «${esc(GROUP.get(dx[0]).t)}». ${chip('показати групу', 'ДСГ ' + dx[0])}`;
        }
        if (dx.length === 1 && !iv.length && ESOZM.has(dx[0])) {
          status += ` ${esc(dx[0])} — це ще й код посади ЕСОЗ «${esc(ESOZM.get(dx[0]).n)}». ${chip('показати посаду', 'посада ' + dx[0])}`;
        }
      }
    }
    else if (p.kind === 'drg') html = renderDrg(p);
    else if (p.kind === 'odk') html = renderOdk(p);
    else if (p.kind === 'package') html = renderPackage(p) + pkgRulesBlock('pkg', String(p.num));
    else if (p.kind === 'esoz') html = renderEsoz(p);
    else if (p.kind === 'loinc') html = renderLoinc(p);
    else if (p.kind === 'drug') html = renderDrug(p);
    else if (p.kind === 'class9') html = renderClass9(p);
    else if (p.kind === 'rule377') html = renderRule377(p);
    else if (p.kind === 'prev377') html = renderPrev377();
    else if (p.kind === 'text') {
      html = renderText(p);
      status = `Перевірено текст: кодів — ${nf(p.scan.items.length)}, з вадою — ${nf(p.scan.items.filter((x) => x.flags.length).length)}.`;
    }
    else {
      // тема кодування — лише для короткого запиту; поки теми вантажаться, показуємо звичайний пошук
      const t = !isText(p.text) && need('topics') ? topicFor(p.text) : null;
      html = t ? renderTopic(t, p) : renderWords(p);
      if (t) status = `Тема «${esc(t.title)}»: усі коди стану, групи ДСГ і пакети.`;
    }

    if (lastText != null && p.kind !== 'text') {
      status = '<button type="button" class="kr-back" data-back>← до перевірки тексту</button> ' + status;
    }
    $('krStatus').innerHTML = status;
    $('krOut').innerHTML = html;
    if (p.kind === 'case') fillNotes(p.dx.concat(p.iv).slice(0, 4), p.dx[0]);
  }

  function renderLevelChips() {
    $('krLevels').innerHTML = LEVELS.map(([k, t], i) =>
      `<button type="button" class="kr-lv" data-level="${k}" aria-pressed="${!hidden.has(k)}">${i + 1} ${esc(t)}</button>`).join('');
  }

  /* Поле багаторядкове (у нього вставляють і текст листа) і росте разом із вмістом;
     найбільшу висоту задає koder.css. */
  function fit() {
    const q = $('krQ');
    q.style.height = 'auto';
    q.style.height = (q.scrollHeight + (q.offsetHeight - q.clientHeight)) + 'px';
  }

  function bind() {
    let timer = 0;
    $('krQ').addEventListener('input', () => { lastText = null; fit(); clearTimeout(timer); timer = setTimeout(run, 220); });
    // Enter — показати відповідь, як і раніше; новий рядок — Shift+Enter
    $('krQ').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); clearTimeout(timer); run(); }
    });
    $('krClear').addEventListener('click', () => { $('krQ').value = ''; lastText = null; fit(); run(); $('krQ').focus(); });
    window.addEventListener('resize', fit);
    // «Умови випадку»: зміна перемикача перераховує суму; стан живе, доки відкрита сторінка
    document.addEventListener('change', (e) => {
      const c = e.target.closest && e.target.closest('[data-cond]');
      if (!c) return;
      const v = c.type === 'checkbox' ? c.checked : Number(c.value) || 0;
      if (v) COND[c.dataset.cond] = v; else delete COND[c.dataset.cond];
      condOpen = true;
      run();
    });
    document.addEventListener('toggle', (e) => { if (e.target && e.target.id === 'krCond') condOpen = e.target.open; }, true);
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-cond-reset]')) {
        Object.keys(COND).forEach((k) => delete COND[k]);
        run();
        return;
      }
      if (e.target.closest('[data-back]')) {
        if (lastText != null) $('krQ').value = lastText;
        fit();
        run();
        return;
      }
      const send = e.target.closest('[data-fb-send]');
      if (send) { sendFeedback(send); return; }
      const pd = e.target.closest('[data-pkgdict]');
      if (pd) {
        // перелік значень умови алгоритму належності (діагнози, втручання, посади) — за кнопкою, бо їх тисячі
        const box = pd.parentElement.querySelector('.kr-dictbox');
        if (box) { box.remove(); return; }
        const holder = document.createElement('div');
        holder.className = 'kr-dictbox';
        holder.textContent = 'читаю перелік…';
        pd.parentElement.appendChild(holder);
        window.PMG_PKG_RULES.dict(pd.dataset.pkgdict, pd.dataset.pkgtab).then((rows) => {
          holder.innerHTML = rows.length ? `<div class="kr-fine">${nf(rows.length)} значень${rows.length > 500 ? ', показано перші 500' : ''}</div>` +
            rows.slice(0, 500).map((x) => `<div><b>${esc(x.code || '')}</b> ${esc(x.name || '')}${x.min_bound || x.max_bound
              ? ` <span class="kr-src">${esc(x.min_bound || '')}–${esc(x.max_bound || '')}</span>` : ''}</div>`).join('')
            : '<span class="kr-fine">перелік порожній</span>';
        }, (err) => { holder.textContent = String((err && err.message) || err); });
        return;
      }
      const b = e.target.closest('[data-q]');
      if (b) {
        // з перевірки тексту — до картки коду: текст тримаємо в пам'яті сторінки, щоб повернутись
        if (mode === 'text') lastText = $('krQ').value;
        $('krQ').value = b.dataset.q.trim();
        fit();
        run();
        window.scrollTo({ top: $('krQ').getBoundingClientRect().top + window.scrollY - 90 });
        return;
      }
      const lv = e.target.closest('.kr-lv');
      if (lv) {
        const k = lv.dataset.level;
        if (hidden.has(k)) hidden.delete(k); else hidden.add(k);
        try { localStorage.setItem('koder-hidden', JSON.stringify([...hidden])); } catch (err) { /* без сховища */ }
        renderLevelChips();
        run();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
