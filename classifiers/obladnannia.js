/* ============================================================
   «Обладнання» — єдиний вхід ланцюжка обладнання (з 20.11.2026; до того —
   «Обладнання у вимогах ПМГ-2026»).
   Реєстр вимог до обладнання з 43 пакетів + кандидати з НК 024,
   НК 031 і табелів оснащення.
   Одне поле розуміє п'ять входів: слова (спільний пошук порталу, сфера словника
   «equipment»: «ШВЛ», «УЗД», «кювез»), код НК 024, код НК 031, «пакет 3» і
   «табель 951». Коди й табелі шукаються серед кандидатів у картках виробів.
   Vanilla JS. Дані: data/equipment/equipment_meta.json  — підсумки й зауваги
                     data/equipment/equipment_index.json — легкий список
                     data/equipment/equipment_cards.json — картки (ліниво)
   ============================================================ */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const nf = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const BACK_PAGE = "/classifiers/obladnannia.html";

  /** Хвіст для перехресних посилань: на чужій сторінці буде кнопка «Назад». */
  function backTail(id, label) {
    return "&back=" + encodeURIComponent(BACK_PAGE + "?id=" + encodeURIComponent(id)) +
      "&backLabel=" + encodeURIComponent("до виробу «" + trim(label, 40) + "»");
  }

  // Куди веде кандидат із кожного довідника.
  const REF_PAGE = {
    nk024: (c) => "nk024.html?code=" + encodeURIComponent(c),
    nk031: (c) => "nk031.html?code=" + encodeURIComponent(c),
  };
  const REF_LABEL = {
    nk024: "НК 024:2023 (GMDN)",
    nk031: "НК 031:2024 (EMDN)",
    tabel148: "Табель, наказ МОЗ № 148",
    tabel153: "Табель, наказ МОЗ № 153",
    tabel158: "Табель, наказ МОЗ № 158",
    tabel951: "Табель, наказ МОЗ № 951",
    tabel995: "Табель, наказ МОЗ № 995",
  };
  const BAND_HINT = {
    "точний": "назви збігаються дослівно або майже дослівно",
    "ймовірний": "назви близькі, але не тотожні — перевірте зміст позиції",
    "ширший": "довідник називає рід, специфікація — вид із уточненнями",
    "вручну": "специфікація називає функцію, а не виріб; коди прив'язано вручну з поясненням",
  };

  // Що саме ввели в поле. Код НК 024 (GMDN) — п'ять цифр; код НК 031 (EMDN) — латинська
  // літера і цифри (Z1203020408); решта — слова.
  const RE_PKG = /^пакет\s*№?\s*(\d{1,2})$/i;
  const RE_TABEL = /^(?:табель|наказ)\s*№?\s*(\d{2,4})$/i;
  const RE_NK024 = /^\d{5}$/;
  const RE_NK031 = /^[A-Z]\d{2}[A-Z0-9]*$/;
  // «697», «наказ 697», «перелік 697», «проєкт 697», «перелік обладнання» — сам Перелік
  const RE_697 = /^(?:(?:наказ|перелік|про(?:є|е)кт)\s*(?:моз\s*)?(?:№\s*)?)?697$|^перелік\s+(?:медичного\s+)?обладнання$/i;

  let META = null, INDEX = null, CARDS = null;
  // Перелік наказу МОЗ № 697 і проєкт його нової редакції (розділ draft) — 50 КБ,
  // довантажується одразу після реєстру; питання закладів — окремий ручний файл.
  let N697 = null, FAQ697 = [], list697Mode = "all";
  let cardsPromise = null, openedId = null, readerEmptyHTML = "";
  const byId = new Map();
  const el = {};

  // ══════════════════════════════════════════════════════════
  function boot() {
    [["search", "#eqSearch"], ["count", "#eqCount"], ["clear", "#eqClear"],
     ["results", "#eqResults"], ["reader", "#eqReader"], ["stats", "#eqStats"],
     ["selPkg", "#selPkg"], ["selBand", "#selBand"], ["onlyCrit", "#onlyCrit"],
     ["onlyMany", "#onlyMany"], ["onlyEsoz", "#onlyEsoz"], ["issues", "#eqIssues"], ["issuesBody", "#eqIssuesBody"],
     ["layout", ".nk-layout"]].forEach(([k, sel]) => (el[k] = $(sel)));

    readerEmptyHTML = el.reader.innerHTML;

    Promise.all([
      fetch("data/equipment/equipment_meta.json").then((r) => r.json()),
      fetch("data/equipment/equipment_index.json").then((r) => r.json()),
    ]).then(([meta, index]) => {
      META = meta;
      INDEX = index;
      const norm = (t) => (window.PMG_SEARCH ? PMG_SEARCH.text(t) : t.toLowerCase());
      INDEX.forEach((e) => { e._t = norm(e.name); byId.set(e.id, e); });
      onReady();
    }).catch(() => {
      el.count.textContent = "Не вдалося завантажити реєстр обладнання.";
    });
  }

  function loadCards() {
    if (CARDS) return Promise.resolve(CARDS);
    if (!cardsPromise) {
      cardsPromise = fetch("data/equipment/equipment_cards.json")
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((d) => (CARDS = d))
        .catch((err) => {
          // Без цього обриву панель просто лишалася б порожньою назавжди:
          // проміс відхилено, і жоден наступний клік уже нічого не малює.
          cardsPromise = null;
          throw err;
        });
    }
    return cardsPromise;
  }

  // НК 031 цілком (900 КБ) — лише коли в поле ввели код НК 031: щоб назвати код і тоді,
  // коли жодна вимога пакетів до нього не веде (P9099, слово користувача 24.12.2026).
  let NK031 = null, nk031Promise = null;
  function loadNk031() {
    if (!nk031Promise) {
      nk031Promise = fetch("data/nk031/nk031_index.json")
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((rows) => (NK031 = new Map(rows.map((x) => [x[0], { code: x[0], name: x[1], leaf: !!x[4] }]))))
        .catch(() => { nk031Promise = null; NK031 = new Map(); });   // без назв сторінка працює, як раніше
    }
    return nk031Promise;
  }

  // НК 024 цілком (4,5 МБ) — лише коли введеного коду немає серед кандидатів у вимогах.
  let NK024 = null, nk024Promise = null;
  function loadNk024() {
    if (!nk024Promise) {
      nk024Promise = fetch("data/nk024/nk024_index.json")
        .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((rows) => (NK024 = new Map(rows.map((x) => [x[0], { code: x[0], name: x[1], en: x[2] }]))))
        .catch(() => { nk024Promise = null; NK024 = new Map(); });
    }
    return nk024Promise;
  }

  let NEXT = null;
  function onReady() {
    renderStats();
    renderIssues();
    populatePkgs();
    wireUI();
    refilter();

    const q = new URLSearchParams(location.search);
    const id = q.get("id");
    const pkg = q.get("package");
    if (pkg) { el.selPkg.value = pkg; refilter(); }
    if (id && byId.has(id)) openCard(id);
    const text = q.get("q");
    if (text) { el.search.value = text; refilter(); }
    // словник скорочень довантажується окремо — з ним запит може дати більше
    if (window.PMG_FIND) PMG_FIND.ready().then(() => { if (el.search.value.trim()) refilter(); });
    if (window.PMG_NEXT) PMG_NEXT.load().then((data) => { NEXT = data; if (data && el.search.value.trim()) refilter(); });
    load697().then(() => {
      if (q.get("list") === "697") openList697();
      else if (el.search.value.trim()) refilter();
    });
  }

  function load697() {
    return Promise.all([
      fetch("data/equipment/nakaz697.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch("data/equipment/faq697.json").then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([n, f]) => {
      N697 = n;
      FAQ697 = (f && f.items) || [];
      if (N697) {
        N697._cur = new Map((N697.types || []).map((t) => [t.code, t]));
        N697._draft = new Map(((N697.draft && N697.draft.types) || []).map((t) => [t.code, t]));
      }
    });
  }

  // ══════════════════════════════════════════════════════════
  function renderStats() {
    const c = META.counts;
    el.stats.innerHTML = [
      [nf(c.mentions), "згадок обладнання у специфікаціях"],
      [nf(c.entries), "унікальних вимог"],
      [nf(c.packages), "пакетів ПМГ-2026"],
      [nf(c.exact + c.likely + c.broader + (c.manual || 0)), "вимог із кандидатом у довіднику"],
      [nf(c.esoz_items), "вимог, що реєструються в ЕСОЗ"],
    ].map(([n, l]) => `<div class="stat"><strong>${n}</strong><span>${esc(l)}</span></div>`).join("");
  }

  function renderIssues() {
    const c = META.counts;
    const notes = (META.notes || []).map((n) => `<li>${esc(n)}</li>`).join("");
    const top = (META.top_unmatched || []).slice(0, 12)
      .map((u) => `<li><b>${esc(u.name)}</b> — ${u.hits} ${plural(u.hits, "згадка", "згадки", "згадок")}
                   у ${u.pkgs} ${plural(u.pkgs, "пакеті", "пакетах", "пакетах")}</li>`).join("");
    el.issuesBody.innerHTML = `
      <p class="eq-note">Зв'язок вимоги з довідником обчислено за назвами: офіційного зіставнення
         специфікацій із НК 024, НК 031 чи табелями не існує. Тому це <b>кандидати</b>, а не коди
         вимоги. Точних збігів ${c.exact}, ймовірних ${c.likely}, ширших ${c.broader};
         без кандидатів лишилося ${c.unmatched} ${plural(c.unmatched, "вимога", "вимоги", "вимог")}.</p>
      <ul>${notes}</ul>
      ${top ? `<p class="eq-note"><b>Найчастіші вимоги, яким відповідника не знайшлося:</b></p>
      <ul class="eq-unmatched">${top}</ul>` : ""}`;
    el.issues.hidden = false;
  }

  function populatePkgs() {
    const seen = new Map();
    INDEX.forEach((e) => e.pkgs.forEach((p) => seen.set(p, (seen.get(p) || 0) + 1)));
    const nums = Array.from(seen.keys()).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    el.selPkg.innerHTML = '<option value="">— усі пакети —</option>' +
      nums.map((n) => `<option value="${escAttr(n)}">Пакет ${esc(n)} — ${seen.get(n)} ${
        plural(seen.get(n), "вимога", "вимоги", "вимог")}</option>`).join("");
  }

  function wireUI() {
    el.search.addEventListener("input", refilter);
    el.selPkg.addEventListener("change", refilter);
    el.selBand.addEventListener("change", refilter);
    el.onlyCrit.addEventListener("change", refilter);
    el.onlyMany.addEventListener("change", refilter);
    el.onlyEsoz.addEventListener("change", refilter);
    el.clear.addEventListener("click", () => {
      el.search.value = "";
      el.selPkg.value = "";
      el.selBand.value = "";
      el.onlyCrit.checked = el.onlyMany.checked = el.onlyEsoz.checked = false;
      refilter();
    });
    $$(".mobile-tab").forEach((b) =>
      b.addEventListener("click", () => setTab(b.dataset.tab)));
    document.addEventListener("click", (e) => {
      const ex = e.target && e.target.closest ? e.target.closest("[data-eqq]") : null;
      if (ex) { el.search.value = ex.dataset.eqq; refilter(); }
      const op = e.target && e.target.closest ? e.target.closest("[data-open697]") : null;
      if (op) { e.preventDefault(); list697Mode = op.dataset.open697; openList697(); }
      const md = e.target && e.target.closest ? e.target.closest("[data-l697mode]") : null;
      if (md) { list697Mode = md.dataset.l697mode; renderList697(); }
    });
    document.addEventListener("input", (e) => {
      if (e.target && e.target.id === "l697q") renderList697();
    });
  }

  /** Як розуміти введене: пакет, табель, код НК 024, код НК 031 чи слова. */
  function interpret(raw) {
    const text = raw.trim();
    let m;
    if ((m = text.match(RE_PKG))) return { kind: "pkg", pkg: m[1] };
    if (RE_697.test(text)) return { kind: "list697" };
    if ((m = text.match(RE_TABEL))) return { kind: "tabel", doc: m[1] };
    const code = window.PMG_SEARCH ? PMG_SEARCH.code(text) : text.toUpperCase();
    if (RE_NK024.test(code)) return { kind: "nk024", code };
    if (RE_NK031.test(code)) return { kind: "nk031", code };
    return { kind: "text", text };
  }

  /** Вимоги, серед кандидатів яких є цей код чи цей табель. Потрібні картки. */
  function byRef(test) {
    return INDEX.filter((e) => {
      const c = CARDS[e.id];
      return c && ((c.refs || []).some(test) || (c.esoz || []).some((t) => test({ src: "nk031", code: t.code })));
    });
  }

  function how(html) {
    const box = $("#eqHow");
    if (!box) return;
    box.hidden = !html;
    box.innerHTML = html || "";
  }

  // ══════════════════════════════════════════════════════════
  function refilter() {
    const raw = el.search.value.trim();
    const ask = raw ? interpret(raw) : { kind: "none" };
    let base = INDEX, note = "", card = "";
    let pkg = el.selPkg.value;

    if (ask.kind === "pkg") {
      pkg = ask.pkg;
      const n = INDEX.filter((e) => e.pkgs.includes(pkg)).length;
      note = n ? `Пакет ${esc(pkg)}: обладнання за специфікацією. <a href="../pakety/index.html?package=${
          encodeURIComponent(pkg)}&section=equipment">блок обладнання у специфікації →</a>`
        : `У специфікації пакета ${esc(pkg)} вимог до обладнання немає або такого пакета не існує.`;
      // вимоги наступного року — рядок спільного модуля pmg-next-year.js
      if (window.PMG_NEXT) note += PMG_NEXT.line(NEXT, pkg, "equipment");
    } else if (ask.kind === "nk024" || ask.kind === "nk031" || ask.kind === "tabel") {
      if (!CARDS) {
        how("Шукаю серед кандидатів у картках виробів…");
        loadCards().then(refilter).catch(() => how("Не вдалося завантажити картки виробів — пошук за кодом зараз недоступний."));
        return;
      }
      if (ask.kind === "nk031" && !NK031) {
        how("Шукаю код у НК 031…");
        loadNk031().then(refilter);
        return;
      }
      if (ask.kind === "tabel") {
        base = byRef((r) => r.src === "tabel" + ask.doc);
        note = (base.length
          ? `Табель, наказ МОЗ № ${esc(ask.doc)}: вимоги пакетів, які мають у ньому відповідник.`
          : `Жодна вимога пакетів не має відповідника в табелі за наказом № ${esc(ask.doc)} — або такого табеля на порталі немає.`) +
          ` <a href="tabel.html?doc=${encodeURIComponent(ask.doc)}">відкрити табель →</a>`;
      } else {
        const src = ask.kind, label = src === "nk024" ? "НК 024" : "НК 031";
        // НК 031 — ієрархічний: код категорії охоплює всі вкладені позиції
        base = byRef((r) => r.src === src && (src === "nk031" ? r.code.startsWith(ask.code) : r.code === ask.code));
        if (src === "nk024" && !base.length && !NK024) {
          how("Шукаю код у НК 024…");
          loadNk024().then(refilter);
          return;
        }
        note = (base.length
          ? `Код ${label} ${esc(ask.code)}: вимоги пакетів, для яких він серед кандидатів. Зіставлення обчислене за назвами.`
          : `Жодна вимога пакетів не веде до коду ${label} ${esc(ask.code)}.`) +
          ` <a href="${src}.html?code=${encodeURIComponent(ask.code)}">відкрити код у ${label} →</a>`;
        if (src === "nk031") {
          note += line697(ask.code);
          if (!base.length && NK031.size) { card = nk031Card(ask.code); note = ""; }
        } else if (!base.length && NK024.size) { card = nk024Card(ask.code); note = ""; }
      }
    } else if (ask.kind === "list697") {
      base = INDEX.filter((e) => e.esoz);
      note = `Перелік медичного обладнання за наказом МОЗ № 697 і проєкт його нової редакції — праворуч.
        Ліворуч — вимоги пакетів, що реєструються в ЕСОЗ за чинним Переліком.`;
      if (openedId !== "#697") openList697();
    } else if (ask.kind === "text") {
      // спершу збіг за підрядком (як було), далі — спільний пошук порталу:
      // слова в іншому відмінку чи порядку і скорочення зі словника
      const q = raw.toLowerCase();
      const direct = INDEX.filter((e) => e.name.toLowerCase().includes(q));
      base = direct;
      if (window.PMG_FIND) {
        const r = PMG_FIND.search(INDEX, raw, { scope: "equipment" });
        const have = new Set(direct);
        const extra = r.items.filter((x) => !have.has(x.e)).sort((a, b) => b.score - a.score || b.e.hits - a.e.hits).map((x) => x.e);
        if (extra.length) { base = direct.concat(extra); note = esc(r.note || ""); }
      }
      if (!base.length) {
        note = `За словами «${esc(raw)}» серед вимог пакетів нічого немає. Шукати в довідниках:
          <a href="nk024.html?q=${encodeURIComponent(raw)}">НК 024</a> ·
          <a href="nk031.html?q=${encodeURIComponent(raw)}">НК 031</a> ·
          <a href="tabel.html?q=${encodeURIComponent(raw)}">табелі оснащення</a>`;
      }
    }
    how(note);

    const band = el.selBand.value;
    const list = base.filter((e) => {
      if (pkg && !e.pkgs.includes(pkg)) return false;
      if (band && (e.band || "—") !== band) return false;
      if (el.onlyCrit.checked && !e.critical) return false;
      if (el.onlyMany.checked && e.pkgs.length < 5) return false;
      if (el.onlyEsoz.checked && !e.esoz) return false;
      return true;
    });
    showResults(list, card);
  }

  /** Код є в НК 031, але у вимогах пакетів його немає: показати сам код, а не «Нічого не знайдено». */
  function nk031Card(code) {
    const it = NK031.get(code);
    const inside = [...NK031.values()].filter((x) => x.code !== code && x.code.startsWith(code));
    const path = [...NK031.values()].filter((x) => x.code !== code && code.startsWith(x.code))
      .sort((a, b) => a.code.length - b.code.length);
    const list = inside.length ? `<p class="eq-nk-sub">${it ? "Усередині" : "Починаються з " + esc(code)}: ${
        nf(inside.length)} ${plural(inside.length, "позиція", "позиції", "позицій")}</p>
      <ul>${inside.slice(0, 12).map((x) => `<li><button type="button" class="eq-nk-code" data-eqq="${escAttr(x.code)}">${
        esc(x.code)}</button> ${esc(x.name)}</li>`).join("")}</ul>${
        inside.length > 12 ? '<p class="eq-nk-sub">Показано перші 12.</p>' : ""}` : "";
    if (!it) {
      return `<div class="eq-nk"><p class="eq-nk-name">Коду ${esc(code)} в НК 031:2024 немає</p>${list ||
        `<p>Перевірте запис або <a href="nk031.html">пошукайте в НК 031 за назвою →</a></p>`}</div>`;
    }
    return `<div class="eq-nk">
      <p class="eq-nk-sub">НК 031:2024${path.length ? " · " + path.map((x) => esc(x.code)).join(" › ") : ""}</p>
      <p class="eq-nk-name"><b>${esc(code)}</b> ${esc(it.name)}</p>
      <p>Код є в НК 031, але у вимогах пакетів до обладнання його немає.${line697(code)}</p>
      <p><a href="nk031.html?code=${encodeURIComponent(code)}">Відкрити ${esc(code)} у НК 031 →</a></p>
      ${list}</div>`;
  }

  /** Те саме для НК 024: коди там без ієрархії, тож лише назва (українська й GMDN). */
  function nk024Card(code) {
    const it = NK024.get(code);
    if (!it) {
      return `<div class="eq-nk"><p class="eq-nk-name">Коду ${esc(code)} в НК 024:2023 немає</p>
        <p>Перевірте запис або <a href="nk024.html">пошукайте в НК 024 за назвою →</a></p></div>`;
    }
    return `<div class="eq-nk">
      <p class="eq-nk-sub">НК 024:2023 (GMDN)</p>
      <p class="eq-nk-name"><b>${esc(code)}</b> ${esc(it.name)}</p>
      ${it.en ? `<p class="eq-nk-sub" lang="en">${esc(it.en)}</p>` : ""}
      <p>Код є в НК 024, але серед відповідників до вимог пакетів його немає.</p>
      <p><a href="nk024.html?code=${encodeURIComponent(code)}">Відкрити ${esc(code)} у НК 024 →</a></p></div>`;
  }

  function showResults(list, card) {
    if (card) {
      el.count.textContent = "У вимогах пакетів — 0";
      el.results.hidden = false;
      el.results.innerHTML = card;
      return;
    }
    el.count.textContent = list.length
      ? `${nf(list.length)} ${plural(list.length, "вимога", "вимоги", "вимог")}`
      : "Нічого не знайдено";
    el.results.hidden = !list.length;
    el.results.innerHTML = list.slice(0, 400).map(rowHTML).join("") +
      (list.length > 400 ? `<p class="eq-more">Показано перші 400 із ${nf(list.length)} —
        уточніть пошук.</p>` : "");
    wireRows();
  }

  function rowHTML(e) {
    const band = e.band || "—";
    const meta = [
      `${e.pkgs.length} ${plural(e.pkgs.length, "пакет", "пакети", "пакетів")}`,
      `${e.hits} ${plural(e.hits, "згадка", "згадки", "згадок")}`,
    ];
    if (e.kind === "умова") meta.push("умова, не виріб");
    if (e.esoz) meta.push("реєструється в ЕСОЗ");
    return `
      <button class="rrow" type="button" data-id="${escAttr(e.id)}">
        <span class="rmain">
          <span class="tname">${esc(e.name)}</span>
          <span class="rmeta">${esc(meta.join(" · "))}</span>
        </span>
        ${e.critical ? '<span class="eq-tag crit">критична</span>' : ""}
        <span class="eq-tag band-${bandClass(band)}">${
          esc(band === "—" ? "без довідника" : band)}</span>
      </button>`;
  }

  /** Чим підписати кандидата: кодом чи підрозділом.
   *
   * У НК 024 і НК 031 «46201» та «Z120305» — справжні коди, ними кодують
   * виріб. А «951-1154» — лише наскрізний номер рядка, який портал вигадав,
   * щоб позиції табеля мали унікальний ідентифікатор: у підтаблицях наказу
   * нумерація починається заново. Показувати його в такій самій рамці, як
   * код НК 024, — вводити в оману, тож для табелів підписуємо підрозділом.
   */
  function refIdHTML(r) {
    if (!r.src.startsWith("tabel")) return `<code>${esc(r.code)}</code>`;
    const w = r.where || [];
    if (!w.length) return '<span class="eq-where">позиція табеля</span>';
    if (w.length === 1) return `<span class="eq-where">${esc(w[0])}</span>`;
    // Роздільник крапкою з комою, а не « · »: самі назви розділів табеля
    // містять « · частина 4», і два різні підрозділи злилися б в один.
    return `<span class="eq-where" title="${escAttr(w.join("; "))}">${w.length}
      ${plural(w.length, "підрозділ", "підрозділи", "підрозділів")}:
      ${esc(trim(w[0], 34))} та інші</span>`;
  }

  function bandClass(b) {
    return b === "точний" || b === "вручну" ? "exact" : b === "ймовірний" ? "likely"
      : b === "ширший" ? "broad" : "none";
  }

  function wireRows() {
    $$(".rrow[data-id]", el.results).forEach((r) =>
      r.addEventListener("click", () => { markActive(r); openCard(r.dataset.id); }));
  }

  function markActive(row) {
    $$(".rrow", el.results).forEach((r) => r.classList.remove("active"));
    if (row) row.classList.add("active");
  }

  // ══════════════════════════════════════════════════════════
  function openCard(id) {
    openedId = id;
    setTab("reader");
    el.reader.classList.remove("reader-empty");
    el.reader.innerHTML = '<p class="eq-note">Завантажуємо картку…</p>';
    loadCards().then((cards) => {
      if (openedId !== id) return;
      const card = cards[id];
      if (!card) { el.reader.innerHTML = readerEmptyHTML; return; }
      renderCard(card);
      const u = new URL(location.href);
      u.searchParams.set("id", id);
      history.replaceState(null, "", u);
    }).catch(() => {
      el.reader.innerHTML = `<p class="eq-note">Не вдалося завантажити картки виробів.
        Перевірте зв'язок і спробуйте ще раз — перелік ліворуч працює й без них.</p>`;
    });
  }

  function renderCard(card) {
    el.reader.classList.remove("reader-empty");
    el.reader.innerHTML = `
      <div class="reader-crumbs">
        <span class="crumb">${card.kind === "умова"
          ? "Умова закупівлі — не медичний виріб" : "Вимога до обладнання"}</span>
        ${card.critical ? '<span class="crumb"><b>критична вимога</b></span>' : ""}
      </div>
      <h2 class="reader-name">${esc(card.name)}</h2>
      ${aliasHTML(card)}
      ${esozHTML(card)}
      ${refsHTML(card)}
      ${pkgHTML(card)}`;
  }

  function aliasHTML(card) {
    if (!card.aliases || !card.aliases.length) return "";
    return `<details class="eq-aliases"><summary>Інші написання тієї самої вимоги —
      ${card.aliases.length}</summary><ul>${
      card.aliases.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
      <p class="eq-note">Специфікації різних пакетів пишуть той самий виріб по-різному; тут вони
         зведені в одну позицію.</p></details>`;
  }

  /** Обов'язок реєстрації в Реєстрі СГ в ЕСОЗ (наказ МОЗ № 697).
   *
   * Це не підказка й не кандидат, як усе решта в картці, а норма: якщо виріб
   * є в Переліку — заклад ВНОСИТЬ його до Реєстру, назву й код типу вказує
   * за Переліком. Тому блок стоїть вище за кандидатів із довідників.
   */
  /** Як код виглядає в проєкті нової редакції Переліку (рядок під типом у картці). */
  function draftMark(code) {
    const d = N697 && N697._draft && N697._draft.get(code);
    if (!N697 || !N697.draft) return "";
    return d
      ? `<span class="esoz-draft">Проєкт нової редакції: позиція ${d.n} — «${esc(d.name)}»</span>`
      : `<span class="esoz-draft esoz-draft-out">У проєкті нової редакції цього коду немає</span>`;
  }

  /** Вимога без типу в чинному Переліку, але її точний код НК 031 є серед нових позицій проєкту. */
  function draftHintHTML(card) {
    if (!N697 || !N697.draft || (card.esoz || []).length || card.kind === "умова") return "";
    const hits = (card.refs || []).filter((r) => r.src === "nk031" &&
      (r.band === "точний" || r.band === "вручну") && N697._draft.has(r.code) && !N697._cur.has(r.code));
    if (!hits.length) return "";
    const rows = hits.map((r) => { const d = N697._draft.get(r.code); return `
      <a class="esoz-type esoz-type-draft" href="nk031.html?code=${encodeURIComponent(r.code)}${backTail(card.id, card.name)}">
        <span class="esoz-type-name">${esc(d.name)}</span>
        <span class="esoz-type-foot"><code>${esc(d.code)}</code><span class="esoz-type-nk">${esc(d.en)}</span></span>
        <span class="esoz-draft">Нова позиція ${d.n} у проєкті нової редакції Переліку</span></a>`; }).join("");
    return `<section class="reader-block esoz-block esoz-block-draft">
      <h3>Проєкт нової редакції Переліку № 697 <span class="muted">— не чинний</span></h3>
      <p class="eq-note">У чинному Переліку цього виробу немає. Код НК 031, з яким назву вимоги
         зіставлено точно, є серед нових позицій проєкту, який МОЗ надіслав НСЗУ на погодження.
         Обов'язку вносити виріб до Реєстру за ним поки немає — він виникне, якщо наказ ухвалять
         у такій редакції.</p>
      <div class="esoz-types">${rows}</div>
      <p class="eq-note"><a href="#" data-open697="new">усі нові позиції проєкту →</a></p></section>`;
  }

  /** Рядок під полем для коду НК 031: чи є він у Переліку зараз і в проєкті. */
  function line697(code) {
    if (!N697) return "";
    const cur = N697._cur.get(code), d = N697._draft.get(code);
    const inCat = [...N697._draft.values()].filter((t) => t.code !== code && t.code.startsWith(code));
    const parts = [];
    parts.push(cur ? `чинний Перелік № 697 — тип «${esc(cur.name)}»` : "у чинному Переліку № 697 цього коду немає");
    if (N697.draft) {
      if (d) parts.push(`проєкт нової редакції — позиція ${d.n}${d.in_force ? "" : ", <b>нова</b>"}`);
      else if (inCat.length) parts.push(`у проєкті нової редакції — ${inCat.length} ${plural(inCat.length, "позиція", "позиції", "позицій")} усередині цієї категорії`);
      else parts.push("у проєкті нової редакції немає");
    }
    return `<br>ЕСОЗ: ${parts.join("; ")}. <a href="#" data-open697="all">Перелік і проєкт →</a>`;
  }

  // ── Перелік № 697: чинний і проєкт нової редакції ─────────────────────
  function openList697() {
    if (!N697) { load697().then(() => N697 && openList697()); return; }
    openedId = "#697";
    setTab("reader");
    renderList697();
    const u = new URL(location.href);
    u.searchParams.delete("id");
    u.searchParams.set("list", "697");
    history.replaceState(null, "", u);
  }

  function renderList697() {
    const o = N697.order || {}, d = N697.draft;
    const cur = N697.types || [];
    const all = d ? d.types : cur.map((t) => Object.assign({ in_force: true }, t));
    const mode = list697Mode;
    const fq = (($("#l697q") || {}).value || "").trim().toLowerCase();
    const shown = all.filter((t) => (mode === "all" || (mode === "cur" ? t.in_force : !t.in_force)) &&
      (!fq || [t.code, t.name, t.en, (N697._cur.get(t.code) || {}).name].join(" ").toLowerCase().includes(fq)));
    const btn = (m, label, n) => `<button type="button" class="l697-mode${mode === m ? " active" : ""}" data-l697mode="${m}">${label} <b>${n}</b></button>`;
    const rows = shown.map((t) => {
      const c = N697._cur.get(t.code);
      return `<li class="l697-row${t.in_force ? "" : " l697-new"}">
        <span class="l697-n">${t.n}</span>
        <span class="l697-body">
          <a class="l697-name" href="nk031.html?code=${encodeURIComponent(t.code)}">${esc(t.name || (c && c.name) || "")}</a>
          ${c && d ? `<span class="l697-cur">у чинному Переліку: «${esc(c.name)}»</span>` : ""}
          ${t.en ? `<span class="l697-en">${esc(t.en)}</span>` : ""}
        </span>
        <span class="l697-side"><code>${esc(t.code)}</code>
          <span class="eq-tag ${t.in_force ? "" : "l697-tag-new"}">${t.in_force ? "чинний" : "новий у проєкті"}</span></span>
      </li>`;
    }).join("");
    const faq = FAQ697.length ? `<section class="reader-block l697-faq"><h3>Питання закладів</h3>
      ${FAQ697.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p>
        ${(f.basis || []).length ? `<p class="eq-note">Підстава: ${f.basis.map(esc).join("; ")}</p>` : ""}
        ${f.draft ? '<p class="eq-note">Відповідь спирається на проєкт — він не чинний.</p>' : ""}</details>`).join("")}
      </section>` : "";
    el.reader.classList.remove("reader-empty");
    el.reader.innerHTML = `
      <div class="reader-crumbs"><span class="crumb">Реєстрація обладнання в ЕСОЗ</span></div>
      <h2 class="reader-name">Перелік медичного обладнання (наказ МОЗ № 697)</h2>
      <div class="l697-facts">
        <div class="l697-fact"><b>Чинний — ${cur.length} ${plural(cur.length, "тип", "типи", "типів")}</b>
          <span>${esc(o.act || "")}, ${esc(o.registered || "")}; ${esc(o.amended || "")}.</span>
          <span>Назви — мовою специфікацій пакетів, коди — НК 031. ${o.url ? `<a href="${escAttr(o.url)}" target="_blank" rel="noopener">текст на zakon.rada →</a>` : ""}</span></div>
        ${d ? `<div class="l697-fact l697-fact-draft"><b>Проєкт нової редакції — ${d.types.length} ${plural(d.types.length, "позиція", "позиції", "позицій")}</b>
          <span>${esc(d.act)}; ${esc(d.status)}, ${esc(d.received)}.</span>
          <span>Усі ${cur.length} чинні коди лишаються, нових — ${d.added}${d.removed.length ? `, вилучаються: ${d.removed.map(esc).join(", ")}` : ", вилучень немає"}.
            Назви — за НК 031:2024, англійською — за EMDN.</span>
          <span class="l697-warn">${esc(d.effective)}.</span></div>` : ""}
      </div>
      <p class="eq-note eq-duty">${esc(o.purpose || "")}</p>
      ${faq}
      <section class="reader-block">
        <h3>Позиції</h3>
        <div class="l697-tools">
          ${d ? btn("all", "усі", d.types.length) + btn("cur", "чинні", cur.length) + btn("new", "нові в проєкті", d.added) : ""}
          <input id="l697q" type="search" placeholder="код або слово" value="${escAttr(fq)}" autocomplete="off">
        </div>
        <ol class="l697-list">${rows || '<li class="eq-note">Нічого не знайдено.</li>'}</ol>
      </section>
      <details class="eq-aliases"><summary>Що вносять у запис про обладнання</summary>
        <ul>${(N697.attributes || []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        <p class="eq-note">Зміни до Порядку ведення Реєстру, затвердженого наказом МОЗ від 18.10.2021 № 2243.</p></details>`;
    const inp = $("#l697q");
    if (inp && fq) { inp.focus(); inp.setSelectionRange(fq.length, fq.length); }
  }

  function esozHTML(card) {
    const list = card.esoz || [];
    if (!list.length) return draftHintHTML(card);
    const rows = list.map((t) => `
      <a class="esoz-type" href="nk031.html?code=${encodeURIComponent(t.code)}${
        backTail(card.id, card.name)}">
        <span class="esoz-type-name">${esc(t.name)}</span>
        <span class="esoz-type-foot"><code>${esc(t.code)}</code>
          ${t.nk031 ? `<span class="esoz-type-nk">НК 031: ${esc(t.nk031)}</span>` : ""}</span>
        ${t.why ? `<span class="eq-ref-why">${esc(t.why)}</span>` : ""}
        ${draftMark(t.code)}
      </a>`).join("");
    const many = list.length > 1;
    return `<section class="reader-block esoz-block">
      <h3>Реєстрація в ЕСОЗ <span class="muted">— обов'язкова за наказом МОЗ № 697</span></h3>
      <p class="eq-note eq-duty">Цей виріб є в Переліку медичного обладнання, затвердженому
         наказом МОЗ від 22.04.2025 № 697. Заклад, який його має, <b>вносить його до Реєстру
         суб'єктів господарювання</b> в електронній системі охорони здоров'я — назву та код
         типу вказує за Переліком.</p>
      <div class="esoz-types">${rows}</div>
      ${many ? `<p class="eq-note">Перелік розписує цей виріб на ${list.length}
         ${plural(list.length, "тип", "типи", "типів")} за технічними параметрами —
         конкретний обирає заклад при реєстрації.</p>` : ""}
      <details class="eq-aliases"><summary>Що ще вносять у запис про обладнання</summary>
        <ul>${(META.esoz_attributes || []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        <p class="eq-note">Зміни до Порядку ведення Реєстру, затвердженого наказом МОЗ
           від 18.10.2021 № 2243.</p></details>
      </section>`;
  }

  function refsHTML(card) {
    if (card.kind === "умова") {
      return `<section class="reader-block"><h3>Довідники</h3>
        <p class="eq-note">Ця вимога описує умову роботи закладу, а не медичний виріб, тож у
           класифікаторах виробів їй нічого не відповідає.</p></section>`;
    }
    if (!card.refs || !card.refs.length) {
      return `<section class="reader-block"><h3>Кандидати з довідників</h3>
        <p class="eq-note">Жодна позиція НК 024, НК 031 чи табелів оснащення не зійшлася з цією
           назвою. Найчастіша причина — специфікація описує виріб функціонально
           («система моніторингу фізіологічних показників одного пацієнта»), а довідник називає
           його інакше. Шукайте вручну:
           <a href="nk024.html?q=${encodeURIComponent(card.name)}">у НК 024</a>,
           <a href="nk031.html?q=${encodeURIComponent(card.name)}">у НК 031</a>,
           <a href="tabel.html?q=${encodeURIComponent(card.name)}">у табелях</a>.</p></section>`;
    }
    const rows = card.refs.map((r) => {
      const href = REF_PAGE[r.src]
        ? REF_PAGE[r.src](r.code) + backTail(card.id, card.name)
        : "tabel.html?doc=" + encodeURIComponent(r.src.replace("tabel", "")) +
          "&item=" + encodeURIComponent(r.code) + backTail(card.id, card.name);
      return `<a class="eq-ref band-${bandClass(r.band)}" href="${escAttr(href)}">
        <span class="eq-ref-src">${esc(REF_LABEL[r.src] || r.src)}</span>
        <span class="eq-ref-name">${esc(r.name)}</span>
        <span class="eq-ref-foot">${refIdHTML(r)}
          <span class="eq-tag band-${bandClass(r.band)}" title="${escAttr(BAND_HINT[r.band] || "")}">${
            esc(r.band)}${r.band === "ширший" || r.band === "вручну" ? "" : " · " + r.score}</span></span>
        ${r.why ? `<span class="eq-ref-why">${esc(r.why)}</span>` : ""}</a>`;
    }).join("");
    const manual = card.manual ? `<p class="eq-note">${esc(card.manual)} Коди з позначкою
       «вручну» добрано за змістом вимоги; решта — обчислені за назвами.</p>` : "";
    return `<section class="reader-block"><h3>Кандидати з довідників</h3>
      ${manual}<div class="eq-refs">${rows}</div>
      <p class="eq-note">Зіставлення обчислене за назвами — офіційного зв'язку специфікацій із
         класифікаторами не існує. Перевіряйте зміст позиції, перш ніж посилатися на код.</p>
      </section>`;
  }

  function pkgHTML(card) {
    const byPkg = new Map();
    card.rows.forEach((r) => {
      if (!byPkg.has(r.pkg)) byPkg.set(r.pkg, { title: r.title, rows: [] });
      byPkg.get(r.pkg).rows.push(r);
    });
    const nums = Array.from(byPkg.keys()).sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const crit = card.rows.filter((r) => r.critical).length;
    const body = nums.map((n) => {
      const g = byPkg.get(n);
      const lines = g.rows.map((r) => `<div class="eq-req">
        ${r.scope ? `<span class="eq-scope">${esc(r.scope)}</span>` : ""}
        ${r.qty ? `<span class="eq-qty">${esc(r.qty)}</span>` : ""}
        ${r.critical ? '<span class="eq-tag crit">критична</span>' : ""}
      </div>`).join("");
      return `<div class="eq-pkg">
        <a class="eq-pkg-head" href="../passport/index.html?package=${encodeURIComponent(n)}">
          <b>Пакет ${esc(n)}</b> ${esc(trim(g.title || "", 70))}</a>
        ${lines}
        <a class="eq-pkg-spec" href="../pakety/index.html?package=${encodeURIComponent(n)}&section=equipment">
          відкрити блок обладнання у специфікації →</a>
      </div>`;
    }).join("");
    // Вимог більше, ніж пакетів: той самий виріб пакет вимагає окремо в
    // операційній, в палаті інтенсивної терапії і «у ЗОЗ».
    return `<section class="reader-block"><h3>Де це вимагають —
      ${nums.length} ${plural(nums.length, "пакет", "пакети", "пакетів")},
      ${card.rows.length} ${plural(card.rows.length, "вимога", "вимоги", "вимог")}${
        crit ? `, з них критичних ${crit}` : ""}</h3>
      <div class="eq-pkgs">${body}</div></section>`;
  }

  // ══════════════════════════════════════════════════════════
  function setTab(tab) {
    el.layout.dataset.active = tab;
    $$(".mobile-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  }

  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    return b === 1 ? one : many;
  }

  function trim(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function escAttr(s) { return esc(s).replace(/"/g, "&quot;"); }

  document.addEventListener("DOMContentLoaded", boot);
})();
