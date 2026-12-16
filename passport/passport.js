/**
 * Паспорт пакета ПМГ 2026 — Controller Logic
 * Aggregates specification requirements, tariffs, clarifications, contracted facilities, and clinical standards.
 */

// Global State
const passportState = {
  packages: [],
  selectedPackage: null,
  contractsData: null, // contains count, total_sum, unique_providers, unique_packages, package_metadata, contracts
  decDocuments: [],
  decLinks: {},
  explanations: [],
  clarifications: [],
  resolution: null,
  
  // Hospital Table State
  hospitalSearch: "",
  hospitalOblast: "",
  hospitalSortField: "sum",
  hospitalSortDesc: true,
  hospitalCurrentPage: 1,
  hospitalPageSize: 15,

  // Перетин мереж: до трьох пакетів у порівнянні + фільтр переліку ЗОЗ за комбінацією
  overlapPicked: [],
  overlapSearch: "",
  overlapShowAll: false,
  hospitalCombo: null,   // { req: [...], excl: [...], label }
  _provIdx: null,        // індекс «надавач → пакети», рахується один раз

  // Що показує карта: zoz — кількість закладів з договором (базовий режим,
  // працює завжди), vol — фактичний обсяг наданих послуг, rate — той самий
  // обсяг на населення цільової групи. Два останні живуть на вивантажці
  // обсягів; якщо її немає, перемикач не показується взагалі.
  mapMode: "zoz",
  hasVolumes: false,

  // Місто/село — лише пакет 1 (ПМД). Файл вантажиться ліниво, при першому
  // відкритті пакета: для решти 45 пакетів він не потрібен узагалі.
  // Типова позиція — «село»: перемикач з'явився заради сільського розрізу,
  // а протилежна колонка все одно показується поряд кожним рядком.
  pmdCv: null,
  pmdCvLoading: null,
  pmdCvBucket: "selo",

  // Фактичні обсяги в розрізі надавачів (Supabase, лише для авторизованих).
  // null — ще не вантажили або даних немає; тоді колонка «Послуг» показує
  // прочерки, а решта таблиці працює як раніше.
  zozVolumes: null
};

/* Скільки послуг за поточним пакетом надав цей заклад.
   Ключ для юросіб — ЄДРПОУ, для ФОП — ПІБ: у вивантажці ЕСОЗ у ФОП замість
   коду стоїть літерал «ФОП», а в реєстрі договорів — справжній РНОКПП. */
function providerServices(c) {
  const zv = passportState.zozVolumes;
  if (!zv || !window.ZozVolumes) return null;
  const rec = zv.map.get(window.ZozVolumes.providerKey(c));
  return rec ? rec.s : 0;
}

const el = (id) => document.getElementById(id);

// Роз'яснення пакета — правило відбору спільне з навігатором пакетів (pmg-rozjasnennya.js)
function packageClarifications(pkg) {
  const r = window.PMG_CLAR
    ? PMG_CLAR.forPackage(pkg, passportState.clarifications, passportState.explanations)
    : { fresh: [], legacy: [] };
  return { ...r, count: r.fresh.length + r.legacy.length };
}


// Formatting helpers
function formatCurrency(val) {
  if (val === undefined || val === null) return "0,00 ₴";
  return new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH' }).format(val);
}

function escapeHtml(val) {
  return String(val ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function formatDate(val) {
  if (!val) return "";
  const parts = val.split("-");
  if (parts.length === 3) {
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }
  return val;
}

// Helper to normalize dec links for a package (supports both legacy array and new object format)
function getLinkedCategoriesForPackage(pkgNum) {
  const pkgLinks = passportState.decLinks[pkgNum] || [];
  if (Array.isArray(pkgLinks)) {
    return pkgLinks;
  }
  return Object.keys(pkgLinks);
}

// ── Data Initialization ──────────────────────────────────────
async function init() {
  try {
    // Concurrent fetch of all resources
    const [
      packagesRes,
      contractsRes,
      decDocsRes,
      decLinksRes,
      docsRes,
      resolutionRes,
      _specLinks,
      uaMapRes,
      hasVolumes,
      anatomyRes,
      volReqRes,
    ] = await Promise.all([
      PMG_YEAR.url("packages").then(fetch).then(r => r.json()),
      // Полегшена версія договорів (4.5 МБ замість 19); якщо її немає — повна
      fetch("../data/contracts_slim.json")
        .then(r => { if (!r.ok) throw new Error("no slim"); return r.json(); })
        .catch(() => fetch("../data/contracts.json").then(r => r.json())),
      fetch("../data/dec_documents.json").then(r => r.json()).catch(() => ({ documents: [] })),
      fetch("../dec/data/package_dec_links.json").then(r => r.json()).catch(() => ({})),
      // Індекс без search_text (0,7 МБ замість 2,7); excerpt у ньому лишився —
      // паспорт показує фрагмент документа
      fetch("../data/documents_index.json")
        .then(r => { if (!r.ok) throw new Error("no index"); return r.json(); })
        .catch(() => fetch("../data/documents.json").then(r => r.json())),
      PMG_YEAR.url("resolution").then(fetch).then(r => r.json()).catch(() => null),
      // Карта посад для лінкування вимог до спеціалістів. Вантажимо разом з
      // рештою, щоб посилання були вже на першому малюванні вкладки «Вимоги»;
      // load() не кидає — без карти сторінка просто покаже чистий текст.
      window.SpecLinks ? window.SpecLinks.load() : Promise.resolve(null),
      // Контури областей для карти покриття — UN OCHA COD-AB-UKR (HDX,
      // CC BY-IGO 3.0), той самий шар, що й у панелі. Natural Earth лишився
      // в assets/ для інших розділів, але тут не годиться: на ньому громади
      // наступного щабля лягають повз свої області (20 % на узбережжі).
      // Проєкція і viewBox у файлів однакові, тож розмітка не змінюється.
      // Немає файлу — карта тихо падає назад на список плиток.
      fetch("../panel/data/geo/oblast.json")
        .then(r => r.json())
        .then(g => ({
          meta: {
            // Реальні межі шару HDX по Y — від −32,7 до 716,1: він детальніший
            // за Natural Earth і в старе вікно 0 0 1000 673,3 не влазить.
            // Зі старим viewBox зрізало північ Чернігівської та Сумської
            // і південь Криму разом із Севастополем.
            viewBox: "0 -33 1000 750",
            source: "UN OCHA COD-AB-UKR (HDX), CC BY-IGO 3.0",
          },
          oblasts: g.units,
        }))
        .catch(() => null),
      // Фактичні обсяги наданих послуг + демографічний знаменник. Конвеєр
      // 23_обсяги_демографія; boot() ніколи не кидає — без цих даних просто
      // не буде блоку «Фактично надано» і двох режимів карти.
      window.Volumes ? window.Volumes.boot() : Promise.resolve(false),
      // Анатомія пакета: сирі ознаки «форми» (конвеєр 24_анатомія_пакетів).
      // Немає файлу — блок просто не показується, решта сторінки жива.
      fetch("data/anatomy.json").then(r => r.json()).catch(() => null),
      // Індикатори обсягу для укладення договору (6 пакетів із 46). Немає
      // файлу — картка просто не показується, решта сторінки жива.
      fetch("data/volume_requirements.json").then(r => r.json()).catch(() => null)
    ]);

    // Populate State
    passportState.packages = packagesRes.packages || [];
    passportState.packagesGenerated = packagesRes.generated || "";
    passportState.contractsData = contractsRes;
    passportState.decDocuments = decDocsRes.documents || [];
    passportState.decLinks = decLinksRes || {};
    passportState.uaMap = uaMapRes;
    passportState.hasVolumes = Boolean(hasVolumes);
    passportState.anatomy = anatomyRes && anatomyRes.pkgs ? anatomyRes : null;
    passportState.volReq = volReqRes && volReqRes.packages ? volReqRes : null;
    passportState.explanations = docsRes.documents || [];
    // Роз'яснення пакета — за спільним правилом з навігатором пакетів (pmg-rozjasnennya.js).
    // Окремим запитом після основних: паралельні запити тестовий сервер рве.
    passportState.clarifications = window.PMG_CLAR ? await PMG_CLAR.load("../") : [];
    passportState.resolution = resolutionRes;

    // Дата вивантажки договорів — у шапці термометра. З серпня 2026 вивантажка
    // складу мережі йде без сум, тому суми беруться зі старішої вивантажки і
    // мають власну дату (sums_date) — показуємо обидві, щоб не брехати.
    const zozFreshEl = el("zozFreshness");
    if (zozFreshEl && contractsRes.source_date) {
      const sumsPart = contractsRes.sums_date && contractsRes.sums_date !== contractsRes.source_date
        ? ` · суми — ${contractsRes.sums_date}` : "";
      zozFreshEl.textContent = `мережа станом на ${contractsRes.source_date}${sumsPart}`;
      zozFreshEl.title = contractsRes.sums_source
        ? `Склад мережі — вивантажка від ${contractsRes.source_date} (без сум); суми договорів — з вивантажки від ${contractsRes.sums_date}`
        : (contractsRes.built_at
            ? `Вивантажка договорів від ${contractsRes.source_date}, перезібрано ${contractsRes.built_at}`
            : `Вивантажка договорів від ${contractsRes.source_date}`);
      zozFreshEl.hidden = false;
    }

    // Populate hospital oblast filter select
    populateOblastFilter();

    // Render left sidebar
    renderSidebar();

    // Setup Event Listeners
    setupListeners();
    wireOverlap();

    // Select initial package
    selectInitialPackage();

  } catch (err) {
    console.error("Помилка завантаження даних для паспорта:", err);
    el("sidebarPackageList").innerHTML = `<div class="sidebar-empty" style="color: #c0392b;">Помилка завантаження даних</div>`;
  }
}

// Populate Oblast Dropdown from Contracts
function populateOblastFilter() {
  const oblasts = new Set();
  if (passportState.contractsData && passportState.contractsData.contracts) {
    passportState.contractsData.contracts.forEach(c => {
      if (c.oblast) oblasts.add(c.oblast);
    });
  }
  const select = el("hospitalOblastFilter");
  select.innerHTML = '<option value="">Усі області</option>';
  [...oblasts].sort((a, b) => a.localeCompare(b, "uk")).forEach(ob => {
    const opt = document.createElement("option");
    opt.value = ob;
    opt.textContent = ob;
    select.appendChild(opt);
  });
}

// Left Sidebar Rendering
function renderSidebar(query = "") {
  const container = el("sidebarPackageList");
  container.innerHTML = "";

  const filtered = passportState.packages.filter(pkg => {
    if (!query) return true;
    const q = query.toLowerCase().trim();
    return pkg.number.includes(q) || pkg.title.toLowerCase().includes(q);
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="sidebar-empty">Нічого не знайдено</div>`;
    return;
  }

  filtered.forEach(pkg => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "sidebar-pkg-card";
    if (passportState.selectedPackage && passportState.selectedPackage.number === pkg.number) {
      card.classList.add("active");
    }

    const metadata = passportState.contractsData.package_metadata[pkg.number] || {};
    const direction = metadata.direction || "Без напряму";

    card.innerHTML = `
      <div class="sidebar-pkg-num">${pkg.number}</div>
      <div class="sidebar-pkg-info">
        <strong class="sidebar-pkg-name" title="${escapeHtml(pkg.title)}">${escapeHtml(pkg.title)}</strong>
        <span class="sidebar-pkg-desc" title="${escapeHtml(direction)}">${escapeHtml(direction)}</span>
      </div>
    `;

    card.addEventListener("click", () => {
      selectPackage(pkg.number);
    });

    container.appendChild(card);
    // Лампочки приладової панелі (signals.js): скільки сигналів горить у пакеті
    if (window.PkgSignals) window.PkgSignals.decorate(card, pkg.number);
  });
}

// Select Package Logic
function selectPackage(pkgNum) {
  const pkg = passportState.packages.find(p => p.number === pkgNum);
  if (!pkg) return;

  passportState.selectedPackage = pkg;

  // Update sidebar active classes
  document.querySelectorAll(".sidebar-pkg-card").forEach(card => {
    const num = card.querySelector(".sidebar-pkg-num").textContent;
    card.classList.toggle("active", num === pkgNum);
  });

  // Switch display from welcome state
  el("passportWelcome").style.display = "none";
  el("passportContent").style.display = "block";

  // Reset hospital table state
  passportState.hospitalSearch = "";
  passportState.hospitalOblast = "";
  passportState.hospitalSortField = "sum";
  passportState.hospitalSortDesc = true;
  passportState.hospitalCurrentPage = 1;
  el("hospitalSearchInput").value = "";
  el("hospitalOblastFilter").value = "";
  // Перелік ЗОЗ схлопнутий за замовчуванням — розгортається кнопкою або
  // кліком по регіону в теплокарті
  const hospitalsBox = el("hospitalsCollapse");
  if (hospitalsBox) hospitalsBox.open = false;

  // Перетин мереж рахується від поточного пакета — при зміні пакета скидаємо
  passportState.overlapPicked = [];
  passportState.overlapSearch = "";
  passportState.overlapShowAll = false;
  passportState.hospitalCombo = null;
  const overlapSearchEl = el("overlapSearch");
  if (overlapSearchEl) overlapSearchEl.value = "";
  renderComboFilterChip();

  // Render passport sections
  renderHeaderAndMetrics();
  renderAnalytics();
  // Панель «Як працює пакет» (analytics-panel.js) — верхній рівень вкладки;
  // її дані (panel.json, ставки постанови) вантажаться асинхронно
  if (window.AnalyticsPanel) window.AnalyticsPanel.render(pkgNum);
  // Звіт НСЗУ щодо стану реалізації ПМГ (regional.js) — картка в тій самій панелі
  if (window.PkgRegional) window.PkgRegional.render(pkgNum);
  // Потреба за даними канцер-реєстру (ncru.js) — лише онкологічні пакети
  if (window.PkgNcru) window.PkgNcru.render(pkgNum);
  // Приладова панель у шапці: горить лише відхилення (signals.js, alerts.json)
  if (window.PkgSignals) window.PkgSignals.render(pkgNum);
  renderAnatomy();
  renderPmdCv();
  wirePmdCv();
  renderVolumeReq();
  // Фактичні обсяги вантажаться окремим файлом на пакет, тому асинхронно:
  // карта до їх приходу стоїть у базовому режимі «заклади», а щойно дані є —
  // перемальовуємо її, щоб не загубився вибраний режим при зміні пакета.
  if (window.Volumes && passportState.hasVolumes) {
    window.Volumes.render(pkgNum).then(() => {
      wireVolumeControls();
      drawRegionMap();
      updateRateKpi();
      if (window.AnalyticsPanel) window.AnalyticsPanel.onVolumes(pkgNum);
    });
  }
  // Обсяги по кожному ЗОЗ — з Supabase, тому окремо й асинхронно. До їх
  // приходу колонка «Послуг» стоїть у прочерках; скидаємо попередній пакет,
  // щоб на новому не блимнули чужі числа.
  passportState.zozVolumes = null;
  if (window.ZozVolumes) {
    window.ZozVolumes.load(pkgNum).then(res => {
      if (passportState.selectedPackage &&
          passportState.selectedPackage.number === pkgNum) {
        passportState.zozVolumes = res;
        renderHospitalsTable();
        if (window.AnalyticsPanel) window.AnalyticsPanel.onProviderVolumes(pkgNum, res);
      }
    });
  }
  renderOverlap();
  renderHospitalsTable();
  renderRequirements();
  renderTariffs();
  renderExplanations();
  renderDecDocuments();

  // Sync URL parameters
  const params = new URLSearchParams(window.location.search);
  params.set("package", pkgNum);
  window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
}

// Номери пілотних напрямів — це внутрішня нумерація НСЗУ/ЕСОЗ, у постанові 1808
// таких пакетів немає. Раніше ?package=66 мовчки відкривав пакет 1 і людина
// читала «Первинну медичну допомогу» замість зубопротезування ветеранів.
const PILOT_PACKAGES = {
  "66": "Зубопротезування окремих категорій осіб, які захищають/захищали незалежність України",
  "67": "Стоматологічна допомога окремій категорії осіб, які захищають/захищали незалежність України",
  "71": "Забір, кріоконсервація та зберігання репродуктивних клітин",
  "73": "Розширені послуги з первинної медичної допомоги",
  "84": "Довготривалий медсестринський догляд внутрішньо переміщених осіб",
  "87": "Довготривалий медичний догляд окремим категоріям осіб",
};

function selectInitialPackage() {
  const params = new URLSearchParams(window.location.search);
  const pkgNum = params.get("package");
  if (pkgNum && passportState.packages.some(p => p.number === pkgNum)) {
    selectPackage(pkgNum);
    return;
  }
  if (pkgNum && PILOT_PACKAGES[pkgNum]) {
    showPilotNotice(pkgNum);
    return;
  }
  if (pkgNum) {
    showUnknownPackageNotice(pkgNum);
    return;
  }
  if (passportState.packages.length > 0) {
    selectPackage(passportState.packages[0].number);
  }
}

/** Запитаний номер — пілотний напрям: ведемо туди, де він насправді описаний. */
function showPilotNotice(pkgNum) {
  const welcome = el("passportWelcome");
  if (!welcome) return;
  welcome.style.display = "";
  el("passportContent").style.display = "none";
  welcome.innerHTML = `
    <div class="welcome-box">
      <div class="welcome-icon">🧪</div>
      <h2>№ ${escapeHtml(pkgNum)} — це пілотний проєкт, а не пакет ПМГ</h2>
      <p>«${escapeHtml(PILOT_PACKAGES[pkgNum])}» закуповується окремою постановою Кабінету Міністрів,
         поза постановою № 1808, тому паспорта пакета в нього немає.</p>
      <p><a class="passport-btn btn-excel" href="../pilots/index.html?p=${encodeURIComponent(pkgNum)}">
        Відкрити напрям у розділі «Пілотні проєкти»</a></p>
    </div>`;
}

/** Номер, якого немає ні серед пакетів, ні серед пілотів. */
function showUnknownPackageNotice(pkgNum) {
  const welcome = el("passportWelcome");
  if (!welcome) return;
  welcome.style.display = "";
  el("passportContent").style.display = "none";
  welcome.innerHTML = `
    <div class="welcome-box">
      <div class="welcome-icon">❓</div>
      <h2>Пакета № ${escapeHtml(pkgNum)} немає у ПМГ-2026</h2>
      <p>У постанові № 1808 такого номера немає. Оберіть пакет зі списку ліворуч.</p>
    </div>`;
}

// ── Header & Key Metrics ──────────────────────────────────────
function renderHeaderAndMetrics() {
  const pkg = passportState.selectedPackage;
  const meta = passportState.contractsData.package_metadata[pkg.number] || {};
  
  // Headers
  el("passportTitle").textContent = `Пакет ${pkg.number}: ${pkg.title}`;
  el("passportDirection").textContent = meta.direction || "Не визначено";
  el("passportHelpType").textContent = meta.help_type || "Не визначено";
  el("passportProgram").textContent = meta.financing_program || "ПМГ";

  // Лічильники в закладках. Бюджет пакета і кількість ЗОЗ звідси прибрані:
  // ті самі числа стоять на плитках «Термометра» просто нижче.
  const linkedCount = packageClarifications(pkg).count;
  const linkedCategories = getLinkedCategoriesForPackage(pkg.number);
  const decDocs = passportState.decDocuments.filter(doc => (doc.categories || [doc.category]).some((c) => linkedCategories.includes(c)));
  el("tabCountExplanations").textContent = linkedCount;
  el("tabCountDec").textContent = decDocs.length;
}

/** Смуга «Джерела та межі даних» під плитками термометра: дати джерел і
 *  покриття сум саме цього пакета. Клік відкриває розгортку з подробицями. */
function renderSourcesStrip(nContracts, withSum) {
  const box = el("thermoSources");
  if (!box) return;
  const cd = passportState.contractsData || {};
  const gap = nContracts - withSum;
  // «з 21 договору», але «з 22 договорів» — рід. відмінок після числівника
  const dogGen = (n) => (Math.abs(n) % 10 === 1 && Math.abs(n) % 100 !== 11) ? "договору" : "договорів";
  const cover = !nContracts ? ""
    : gap === 0
      ? (nContracts === 1
          ? "сума є за єдиним договором пакета"
          : `суми є за всіма ${nContracts.toLocaleString("uk-UA")} договорами пакета`)
      : `суми є за ${withSum.toLocaleString("uk-UA")} з ${nContracts.toLocaleString("uk-UA")} ` +
        `${dogGen(nContracts)} пакета (${pctUk(nContracts ? withSum / nContracts * 100 : 0)})`;
  box.innerHTML =
    `<span class="ts-i" aria-hidden="true">🔎</span>` +
    `<span class="ts-txt">мережа — від ${escapeHtml(cd.source_date || "?")}` +
    (cd.sums_date && cd.sums_date !== cd.source_date ? ` · суми — від ${escapeHtml(cd.sums_date)}` : "") +
    (cover ? ` · ${escapeHtml(cover)}` : "") +
    `</span><span class="ts-more">джерела та межі даних →</span>`;
  box.hidden = false;
}

// ── Tab 1: Analytics — «Термометр масштабу» ───────────────────
// Перейменовано 07.09.2026: індекс складається з покриття регіонів, мережі
// й грошей — фактичних обсягів у ньому немає. «Термометр роботи» обіцяв
// більше, ніж міряє: він міряє МАСШТАБ.
// Зведення по ВСІХ пакетах для перцентилів термометра. Рахується один раз
// після завантаження договорів і кешується.
function getPkgBenchmarks() {
  if (passportState._bench) return passportState._bench;
  const perPkg = new Map();
  const oblasts = new Set();
  passportState.contractsData.contracts.forEach(c => {
    if (c.oblast) oblasts.add(c.oblast);
    c.packages.forEach(p => {
      if (!p.package_num) return;
      let s = perPkg.get(p.package_num);
      if (!s) { s = { n: 0, sum: 0, obl: new Set() }; perPkg.set(p.package_num, s); }
      s.n++;
      s.sum += p.sum;
      if (c.oblast) s.obl.add(c.oblast);
    });
  });
  // У чергу порівняння беремо лише пакети постанови 1808 (ті, що мають
  // паспорт). У вивантажці є ще реімбурсація й пілотні проєкти — там
  // «закладами» є тисячі аптек, і вони нечесно виштовхують лікарняні пакети
  // вниз черги (хірургія була «місце 25 із 70», а серед своїх — 8 із 46).
  // Поділ решти рахуємо з метадати вивантажки — для чесної примітки внизу.
  const valid = new Set(passportState.packages.map(p => p.number));
  const meta = passportState.contractsData.package_metadata || {};
  let nReimb = 0, nOther = 0;
  const totalDirections = perPkg.size;
  [...perPkg.keys()].forEach(num => {
    if (valid.has(num)) return;
    const m = meta[num] || {};
    if (/реімбурс/i.test(`${m.help_type || ""}${m.direction || ""}`)) nReimb++; else nOther++;
    perPkg.delete(num);
  });
  const counts = [...perPkg.values()].map(s => s.n).sort((a, b) => a - b);
  const sums = [...perPkg.values()].map(s => s.sum).filter(v => v > 0).sort((a, b) => a - b);
  const totalPMG = sums.reduce((a, b) => a + b, 0);
  // Лідер за кількістю закладів — для живого прикладу в підказці
  let maxPkg = { num: "", n: 0 };
  perPkg.forEach((s, num) => { if (s.n > maxPkg.n) maxPkg = { num, n: s.n }; });
  passportState._bench = {
    perPkg,
    counts,
    sums,
    totalPMG,
    maxPkg,
    nReimb,
    nOther,
    totalDirections,
    pkgCount: perPkg.size,
    allOblasts: [...oblasts].sort((a, b) => a.localeCompare(b, "uk")),
  };
  return passportState._bench;
}

// Частка значень вибірки, що не перевищують v (перцентиль, 0–100)
function percentileOf(sortedArr, v) {
  if (!sortedArr.length) return 0;
  let i = 0;
  while (i < sortedArr.length && sortedArr[i] <= v) i++;
  return (i / sortedArr.length) * 100;
}

// Медіана числового масиву; вхідний масив не мутується
function medianOf(arr) {
  if (!arr || !arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function formatMoneyShort(v) {
  if (!v) return "—";
  const fmt = (x, d) => x.toLocaleString("uk-UA", { minimumFractionDigits: 0, maximumFractionDigits: d });
  if (v >= 1e9) return `${fmt(v / 1e9, 2)} млрд ₴`;
  if (v >= 1e6) return `${fmt(v / 1e6, 1)} млн ₴`;
  if (v >= 1e3) return `${fmt(v / 1e3, 0)} тис ₴`;
  return formatCurrency(v);
}

// «ІВАНО-ФРАНКІВСЬКА» → «Івано-Франківська», «М.КИЇВ» → «м. Київ»
function oblastDisplay(o) {
  if (o === "М.КИЇВ") return "м. Київ";
  return o.toLowerCase().replace(/(^|[-\s])(\S)/gu, (m, p, ch) => p + ch.toUpperCase());
}

// Плавний «набіг» числа в лічильнику. На прихованій вкладці rAF не тікає,
// тому там одразу ставимо фінальне значення — інакше лишається «0».
function animateCount(node, target, formatter) {
  const dur = 900;
  const t0 = performance.now();
  const fmt = formatter || (v => Math.round(v).toLocaleString("uk-UA"));
  if (document.hidden) { node.textContent = fmt(target); return; }
  function step(t) {
    const k = Math.min(1, (t - t0) / dur);
    const eased = 1 - Math.pow(1 - k, 3);
    node.textContent = fmt(target * eased);
    if (k < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

// Відсоток у нашій типографіці: десяткова кома, один знак після неї
function pctUk(v) {
  return v.toFixed(1).replace(".", ",") + " %";
}


const DONUT_PALETTE = ["#4a8fc7", "#54ad84", "#f0a03c", "#e0532f", "#8b6cc7", "#c75c8f", "#64748b"];
const NETWORK_COLORS = {
  "Надкластерний": "#8b6cc7",
  "Кластерний": "#4a8fc7",
  "Загальний": "#54ad84",
  "Не входить в спроможну мережу": "#94a3b8",
};

function renderDonut(container, entries) {
  const total = entries.reduce((s, e) => s + e.value, 0);
  if (!total) {
    container.innerHTML = `<div class="no-results">Немає даних</div>`;
    return;
  }
  let acc = 0;
  const stops = entries.map(e => {
    const from = (acc / total) * 360;
    acc += e.value;
    return `${e.color} ${from}deg ${(acc / total) * 360}deg`;
  }).join(", ");
  container.innerHTML = `
    <div class="donut" style="background: conic-gradient(${stops})">
      <div class="donut-hole"><strong>${total.toLocaleString("uk-UA")}</strong><span>ЗОЗ</span></div>
    </div>
    <div class="donut-legend">
      ${entries.map(e => `
        <div class="dl-row">
          <span class="dl-chip" style="background:${e.color}"></span>
          <span class="dl-label" title="${escapeHtml(e.label)}">${escapeHtml(e.label)}</span>
          <span class="dl-val">${e.value.toLocaleString("uk-UA")} · ${pctUk(e.value / total * 100)}</span>
        </div>`).join("")}
    </div>`;
}

/* ══════════════════ КАРТА ПОКРИТТЯ РЕГІОНІВ ══════════════════
   Контури областей — panel/data/geo/oblast.json: UN OCHA COD-AB-UKR (HDX,
   CC BY-IGO 3.0, атрибуція обовʼязкова), проєкція Ламберта 46°/51°, меридіан
   31°, viewBox 1000×673,3 — той самий шар і та сама проєкція, що в панелі.
   Крим і Севастополь є на карті у складі України, хоча договорів за ними немає.
   Якщо файл контурів не завантажився, малюємо старий список плиток.
   ─────────────────────────────────────────────────────────── */

// Області, де назва не влазить у контур (виміряно по bw при кеглі 13; на HDX
// виходять ті самі чотири, що й на Natural Earth): підпис виноситься назовні,
// до області веде поводок. Координати — в одиницях viewBox карти (0 −33 1000 750).
const MAP_CALLOUTS = {
  "М.КИЇВ":            { line: [470, 164, 430, 124], cx: 398, cy: 112 },
  "ТЕРНОПІЛЬСЬКА":     { line: [197, 220, 178, 172], cx: 170, cy: 155 },
  "ІВАНО-ФРАНКІВСЬКА": { line: [141, 318, 150, 388], cx: 150, cy: 402 },
  "М.СЕВАСТОПОЛЬ":     { line: [645, 695, 600, 690], cx: 572, cy: 686 },
};
// Області, яким назву малюємо всередині попри тісний контур: Хмельницька
// ширша за назву лише на кілька пікселів, з ореолом це виглядає нормально
const MAP_FORCE_INNER = { "ХМЕЛЬНИЦЬКА": true };
// Ручні зсуви внутрішніх підписів, щоб сусідні написи не злипалися
// (Київська — щоб звільнити місце під виноску м. Києва)
const MAP_LABEL_NUDGE = {
  // Одеська і Сумська: геометричний центр контуру HDX лежить ПОЗА самим
  // контуром (обидві сильно витягнуті), підпис без зсуву висів у порожнечі
  "ОДЕСЬКА": [16, 0],
  "СУМСЬКА": [-2, 1],
  "КИЇВСЬКА": [25, 18],
  "ЖИТОМИРСЬКА": [-5, 24],
  "ВОЛИНСЬКА": [-14, -6],
  "РІВНЕНСЬКА": [12, 10],
  "ЛЬВІВСЬКА": [0, 10],
  "ХМЕЛЬНИЦЬКА": [-16, 44],  // у південну частину області, вище Чернівецької
};
const MAP_NAME_FONT = 16.5; // кегль назви; з ним звірено, кому потрібна виноска

/* metric — необовʼязковий показник з Volumes.mapMetric(): { val, txt, tip }.
   Без нього карта працює як і раніше, на кількості закладів з договором.
   Заливку рахуємо від максимуму того самого показника, який підписуємо, —
   інакше колір і число казали б різне. */
function regionMapSvg(oblMap, maxObl, metric) {
  const map = passportState.uaMap;
  if (!map || !map.oblasts) return "";

  const vb = (map.meta && map.meta.viewBox) || "0 0 1000 673";
  const shapes = [];
  const labels = [];
  const maxV = metric
    ? Math.max(1, ...Object.keys(map.oblasts).map(n => metric.val(n)))
    : maxObl;

  Object.entries(map.oblasts).forEach(([name, geo]) => {
    const d = oblMap[name];
    const value = metric ? metric.val(name) : (d ? d.count : 0);
    const count = value > 0 ? value : 0;
    const ratio = maxV ? value / maxV : 0;
    const hot = ratio > 0.55;
    const numText = metric ? metric.txt(name) : String(d ? d.count : 0);
    const tip = metric
      ? `${oblastDisplay(name)} — ${metric.tip(name)}`
      : (count
        ? `${oblastDisplay(name)} — ${count} ЗОЗ${d.sum > 0 ? ` · ${formatMoneyShort(d.sum)}` : ""}`
        : `${geo.label} — договорів немає`);

    shapes.push(
      `<path class="ua-obl${count ? "" : " no-data"}" style="--heat:${ratio.toFixed(3)}"
         d="${geo.d}" data-oblast="${escapeHtml(name)}"
         ${count ? 'tabindex="0" role="button"' : ""}
         aria-label="${escapeHtml(tip)}"><title>${escapeHtml(tip)}</title></path>`);

    const co = MAP_CALLOUTS[name];
    const nameFits = !co && (MAP_FORCE_INNER[name] ||
      geo.label.length * MAP_NAME_FONT * 0.58 <= (geo.bw || 0) + 8);

    if (!count) {
      // Регіон без договорів: тиха назва, щоб карта читалась як карта
      if (nameFits) {
        labels.push(`<text class="ua-name muted" x="${geo.cx}" y="${geo.cy + 4}"
           text-anchor="middle" pointer-events="none">${escapeHtml(geo.label)}</text>`);
      }
      return;
    }

    if (co) {
      // Виноска: поводок + такий самий підпис, як у всіх (назва + число),
      // лише винесений за межі контуру. Без heat-high — текст лежить не на
      // своїй заливці, тож завжди в базовому кольорі.
      labels.push(`<line class="ua-leader" x1="${co.line[0]}" y1="${co.line[1]}" x2="${co.line[2]}" y2="${co.line[3]}"/>`);
      labels.push(
        `<text class="ua-name" x="${co.cx}" y="${co.cy - 12}"
           text-anchor="middle" pointer-events="none">${escapeHtml(geo.label)}</text>`);
      labels.push(
        `<text class="ua-num" x="${co.cx}" y="${co.cy + 15}"
           text-anchor="middle" pointer-events="none">${escapeHtml(numText)}</text>`);
      return;
    }

    const nd = MAP_LABEL_NUDGE[name] || [0, 0];
    const tx = geo.cx + nd[0];
    const ty = geo.cy + nd[1];
    if (nameFits) {
      labels.push(
        `<text class="ua-name${hot ? " heat-high" : ""}" x="${tx}" y="${ty - 12}"
           text-anchor="middle" pointer-events="none">${escapeHtml(geo.label)}</text>`);
      labels.push(
        `<text class="ua-num${hot ? " heat-high" : ""}" x="${tx}" y="${ty + 15}"
           text-anchor="middle" pointer-events="none">${escapeHtml(numText)}</text>`);
    } else {
      labels.push(
        `<text class="ua-num${hot ? " heat-high" : ""}" x="${tx}" y="${ty}"
           text-anchor="middle" pointer-events="none">${escapeHtml(numText)}</text>`);
    }
  });

  // Порожні шари під щаблі (map-drill.js): громади, їхні підписи й точки
  // закладів. Порядок груп = порядок малювання, тому точки лежать над
  // громадами, а назви областей — найвище і ховаються при зумі.
  return `<svg class="ua-map" viewBox="${vb}" role="img"
        aria-label="Карта покриття регіонів закладами з договором за цим пакетом">
       <g class="ua-zoom">
         <g class="ua-shapes">${shapes.join("")}</g>
         <g class="ua-hroms"></g>
         <g class="ua-hlabels"></g>
         <g class="ua-dots"></g>
         <g class="ua-labels">${labels.join("")}</g>
       </g>
     </svg>`;
}

/* Малювання карти в поточному режимі (passportState.mapMode). Викликається
   і з renderAnalytics при зміні пакета, і з перемикача режимів — тому нічого
   не рахує наново, а бере готове зі стану. */
function drawRegionMap() {
  const oblMap = passportState._oblMap || {};
  const maxObl = passportState._maxObl || 1;
  const pickOblast = passportState._pickOblast || (() => {});
  const bench = getPkgBenchmarks();
  const heat = el("regionHeatmap");
  if (!heat) return;

  const mode = passportState.mapMode;
  // Режим «на заклад» будується тут, а не у volumes.js: йому потрібні договори,
  // про які модуль обсягів навмисно нічого не знає
  const metric = (mode === "zoz" || !window.Volumes || !window.Volumes.hasData())
    ? null
    : (mode === "load"
      ? loadMapMetric(String((passportState.selectedPackage || {}).number))
      : window.Volumes.mapMetric(mode));
  // Режим просили, а даних немає (пакет без обсягів) — тихо падаємо на заклади
  const effMode = metric ? mode : "zoz";

  const maxV = metric
    ? Math.max(1, ...bench.allOblasts.map(o => metric.val(o)))
    : maxObl;

  const svg = regionMapSvg(oblMap, maxObl, metric);
  const drawn = Boolean(svg);
  const tiles = bench.allOblasts.map(o => {
    const d = oblMap[o];
    const value = metric ? metric.val(o) : (d ? d.count : 0);
    const ratio = maxV ? value / maxV : 0;
    const txt = metric ? (metric.txt(o) || "—") : String(d ? d.count : 0);
    const tip = metric
      ? `${oblastDisplay(o)} — ${metric.tip(o)}`
      : (d
        ? `${oblastDisplay(o)} — ${d.count} ЗОЗ${d.sum > 0 ? ` · ${formatMoneyShort(d.sum)}` : ""}`
        : `${oblastDisplay(o)} — закладів немає`);
    const empty = !value;
    return `
      <button type="button" class="region-tile${empty ? " empty" : ""}${ratio > 0.55 ? " heat-high" : ""}"
              style="--heat:${ratio.toFixed(3)}" data-oblast="${escapeHtml(o)}" title="${escapeHtml(tip)}" ${empty ? "disabled" : ""}>
        <span class="rt-name">${escapeHtml(oblastDisplay(o))}</span>
        <span class="rt-count">${escapeHtml(txt)}</span>
      </button>`;
  }).join("");

  heat.innerHTML = svg + `<div class="region-tiles">${tiles}</div>`;
  heat.classList.toggle("as-map", drawn);

  heat.querySelectorAll(".region-tile:not(.empty)").forEach(tile => {
    tile.addEventListener("click", () => pickOblast(tile.dataset.oblast));
  });
  heat.querySelectorAll(".ua-obl:not(.no-data)").forEach(node => {
    const go = () => pickOblast(node.dataset.oblast);
    node.addEventListener("click", go);
    node.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); }
    });
  });

  // Перемикач режимів показуємо лише тоді, коли для пакета є обсяги
  const modes = el("mapModes");
  if (modes) {
    const on = passportState.hasVolumes && window.Volumes && window.Volumes.hasData();
    modes.hidden = !on;
    modes.querySelectorAll(".mm-btn").forEach(b =>
      b.classList.toggle("active", b.dataset.mode === effMode));
    const unitSel = el("mapUnit");
    if (unitSel) unitSel.hidden = effMode !== "rate";
    if (!modes.dataset.wired) {
      modes.dataset.wired = "1";
      modes.querySelectorAll(".mm-btn").forEach(b => {
        b.addEventListener("click", () => {
          passportState.mapMode = b.dataset.mode;
          drawRegionMap();
        });
      });
      if (unitSel) {
        unitSel.addEventListener("change", () => {
          if (window.Volumes) window.Volumes.setUnit(unitSel.value);
          drawRegionMap();
        });
      }
    }
  }

  // Щаблі карти (громади, точки, віяло) — надбудова з map-drill.js.
  // Її дані вантажаться ліниво, на першому зумі; без модуля карта лишається
  // плоскою і робочою.
  if (drawn && window.MapDrill) {
    window.MapDrill.attach(heat.querySelector(".ua-map"), {
      pkg: (passportState.selectedPackage || {}).number,
      // габарити областей — щоб щаблі не міряли карту через getBBox()
      oblGeo: (passportState.uaMap || {}).oblasts,
      // щабель карти → сходи панелі «Як працює пакет»
      onScope: (s) => { if (window.AnalyticsPanel) window.AnalyticsPanel.onMapScope(s); },
      // клік по закладу на карті = паспорт закладу (панель); без панелі —
      // як раніше, показати заклад у переліку ЗОЗ нижче
      pickProvider: (edrpou, pi) => {
        if (window.AnalyticsPanel && pi != null && !Number.isNaN(pi)) {
          window.AnalyticsPanel.openZoz(pi);
          return;
        }
        const inp = el("hospitalSearchInput");
        if (!inp) return;
        inp.value = edrpou;
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        const box = el("hospitalsCollapse");
        if (box) box.open = true;
      },
    });
  }

  const legend = el("mapLegend");
  if (legend) {
    legend.hidden = !drawn;
    if (drawn) {
      const lo = metric ? (metric.txt(bestOblast(bench, metric, false)) || "мало") : "1 ЗОЗ";
      const hi = metric ? (metric.txt(bestOblast(bench, metric, true)) || "багато") : `${maxObl} ЗОЗ`;
      const missing = bench.allOblasts.filter(o =>
        metric ? !metric.val(o) : !oblMap[o]).length;
      const note = metric ? metric.legend
        : "Число в області — скільки закладів мають договір за цим пакетом. ";
      legend.innerHTML =
        `<span class="ml-scale"><i class="ml-swatch ml-lo"></i>${escapeHtml(lo)}` +
        `<i class="ml-ramp"></i>${escapeHtml(hi)}<i class="ml-swatch ml-hi"></i></span>` +
        `<span class="ml-note">${escapeHtml(note)} ` +
        (missing ? `У ${missing} ${plural(missing, "регіоні", "регіонах", "регіонах")} даних немає. ` : "") +
        `<span class="ml-map-only">АР Крим і м. Севастополь показані у складі України; ` +
        `даних за ними у вивантажці немає. Межі — UN OCHA COD-AB-UKR (HDX), ` +
        `CC BY-IGO 3.0.</span></span>`;
    }
  }
}

/* ── Плитка «Інтенсивність» — шоста в сітці показників термометра ──
   Свідомо ОКРЕМА від температури: градусник міряє масштаб (покриття, мережа,
   гроші), а це — скільки послуг припадає на населення цільової групи. В одну
   формулу їх зводити не можна: вузький пакет із кількома центрами на країну
   буває найінтенсивнішим і зробив би градусник гарячим при мінімальному
   масштабі. Одиниця фіксована («на 10 тис.») — шкала існує для порівняння
   пакетів між собою.

   Універсальної «норми ВООЗ» для цього показника НЕ існує: міжнародні цілі
   (ВООЗ, ЄС) здебільшого задані як відсоток ОХОПЛЕННЯ цільової групи, а наша
   вивантажка рахує послуги без унікальних пацієнтів — одиниці незіставні.
   Тому пояснення чесно каже, чим показник є і чим не є, а точкові орієнтири
   додаються лише з верифікованих першоджерел (INTENS_HINTS): краще жодного
   орієнтира, ніж вигаданий. */
const INTENS_WHY =
  "Скільки послуг за пакетом припадає на 10 тис. населення розрахункової групи для порівняння за повні місяці вивантажки. Групу виведено з даних використання послуг, а не з норми права на допомогу. " +
  "Це окрема величина, а не складова масштабу: масштаб міряє обсяг роботи, а не її насиченість. " +
  "Це послуги, а не пацієнти, тому це НЕ відсоток охоплення. Міжнародні норми ВООЗ і ЄС " +
  "здебільшого сформульовані саме як відсоток охоплення цільової групи — для порівняння з ними " +
  "потрібен лічильник унікальних пацієнтів, якого у вивантажці немає. " +
  "Порівнювати за цією шкалою коректно лише однорідні пакети між собою.";

const INTENS_HINTS = {
  "10": {
    short: "ВООЗ: скринінгова мамографія — жінки 50–69",
    full: "Факт-шит ВООЗ «Breast cancer» (ред. 03.07.2026): скринінг — це застосування " +
      "мамографії у практично здоровій популяції, зазвичай жінкам 50–69 років. Наша " +
      "розрахункова група ширша (жінки 40+ — так пакет фактично працює), а показник рахує " +
      "дослідження, а не жінок, тому пряме порівняння з нормами охоплення стане можливим " +
      "лише після появи лічильника унікальних пацієнтів у вивантажці ЕСОЗ.",
  },
};

function intensTileHtml() {
  return `
    <div class="kpi-tile intens" id="intensBlock" title="${escapeHtml(INTENS_WHY)}">
      <div class="in-gauge" id="intensGauge"></div>
      <div class="in-side">
        <div class="kpi-head"><span class="kpi-icon"></span><span class="kpi-label">Інтенсивність</span></div>
        <div class="kpi-value" id="intensRank">—</div>
        <div class="kpi-sub" id="intensVal">фактичні обсяги вантажаться…</div>
        <div class="kpi-sub in-split" id="intensSplitLine" hidden></div>
        <div class="kpi-sub in-hint" id="intensHint" hidden></div>
        <span class="kpi-more" id="intensMore" hidden>детально &rarr;</span>
      </div>
    </div>`;
}

function updateRateKpi() {
  const box = el("intensBlock");
  if (!box) return;
  const it = window.Volumes && window.Volumes.intensity
    ? window.Volumes.intensity(10000) : null;
  const hintBox = el("intensHint");
  if (!it) {
    el("intensGauge").innerHTML = "";
    el("intensRank").textContent = "—";
    el("intensVal").textContent = "у вивантажці обсягів за цим пакетом немає";
    if (hintBox) hintBox.hidden = true;
    return;
  }
  const f = window.Volumes.fmt;
  const shown = it.rate < 10 ? f.dec(it.rate, 1) : f.num(Math.round(it.rate));
  el("intensRank").innerHTML = `${escapeHtml(shown)} <small>на 10 тис.</small>`;
  el("intensVal").textContent =
    `${it.rank}-е місце з ${it.total} · ${it.target}, ${f.shortNum(it.den)} осіб`;
  el("intensGauge").innerHTML = gaugeSvg(it.pct, shown,
    `Стрілка — місце серед ${it.total} пакетів ПМГ, за якими у вивантажці є обсяги: ` +
    `найінтенсивніший — пакет ${it.top.p} (${f.num(Math.round(it.top.r.rate))} на 10 тис.), ` +
    `найрідший — пакет ${it.bottom.p}. Шкала за місцем, а не за значенням: показники ` +
    `розтягнуті на пʼять порядків, і на лінійній шкалі майже всі лежали б на нулі.`);
  // Розклад «навантаження × щільність»: сама інтенсивність не розрізняє
  // «мало закладів» і «мало роботи в наявних», а це різні висновки
  const splitBox = el("intensSplitLine");
  const sp = intensityBreakdown(String((passportState.selectedPackage || {}).number));
  // Плитка стає клікабельною лише коли є що показувати в розгортці
  // Розгортка живе на порівнянні областей — на трьох точках порівнювати нічого,
  // і плитка, яка клікається без наслідків, гірша за неклікабельну
  const canDrill = Boolean(sp && sp.rows.length >= 3);
  const moreBox = el("intensMore");
  if (moreBox) moreBox.hidden = !canDrill;
  if (canDrill) {
    box.classList.add("kpi-drillable");
    box.setAttribute("data-drill", "intensity");
    box.setAttribute("role", "button");
    box.setAttribute("tabindex", "0");
  } else {
    box.classList.remove("kpi-drillable");
    box.removeAttribute("data-drill");
  }
  if (splitBox) {
    splitBox.hidden = !sp;
    if (sp) {
      const ld = sp.load < 10 ? f.dec(sp.load, 1) : f.num(Math.round(sp.load));
      splitBox.innerHTML = `= <b>${escapeHtml(ld)}</b> на заклад × <b>${escapeHtml(f.dec(sp.dens, sp.dens < 1 ? 3 : 2))}</b> закладу на 10 тис.`;
      splitBox.title = `Інтенсивність розкладається надвоє: ${f.num(sp.s)} послуг за ${sp.months} міс. у ` +
        `${uaPlural(sp.net, "закладі", "закладах", "закладах")} — це ${ld} на заклад; ` +
        `а самих закладів ${f.dec(sp.dens, sp.dens < 1 ? 3 : 2)} на 10 тис. розрахункової групи. ` +
        "Добуток цих двох чисел і є показник на плитці.";
    }
  }

  const hint = INTENS_HINTS[String((passportState.selectedPackage || {}).number)];
  if (hintBox) {
    hintBox.hidden = !hint;
    if (hint) { hintBox.textContent = hint.short; hintBox.title = hint.full; }
  }
}

/* ═══════ РОЗКЛАД ІНТЕНСИВНОСТІ ═══════

   Тотожність, на якій усе тримається:

       послуг / населення  =  (послуг / заклад) × (закладів / населення)

   Тобто інтенсивність = навантаження на заклад × щільність мережі. Сама по
   собі інтенсивність не відрізняє «мало послуг, бо мало закладів» від «мало
   послуг, бо кожен заклад робить мало» — а це два різні висновки: перший про
   контрактування, другий про завантаження й маршрут пацієнта.

   Приклад із мамографії: у Херсонській найнижча інтенсивність у країні (52),
   але навантаження там середнє (909) — заклад просто один. У Луганській
   щільність вища за київську, а навантаження найнижче: мережа є, роботи нема.

   Навантаження порівнюване МІЖ ОБЛАСТЯМИ одного пакета і між однорідними
   пакетами; між різними пакетами — ні, бо одиниця послуги різна (пакет 9
   рахує кожен аналіз, пакет 3 — кожну операцію). */

function intensityBreakdown(pkgNum) {
  const V = window.Volumes;
  if (!V || !V.hasData || !V.hasData()) return null;
  const it = V.intensity(10000);
  const d = V.data();
  const t = V.target();
  if (!it || !d || !t || !it.den) return null;
  const { byPackage } = getProviderIndex();
  const net = (byPackage.get(pkgNum) || new Set()).size;
  if (!net) return null;

  const netO = {};
  passportState.contractsData.contracts.forEach(c => {
    if (c.packages.some(p => p.package_num === pkgNum)) {
      netO[c.oblast] = (netO[c.oblast] || 0) + 1;
    }
  });

  const rows = Object.keys(d.o || {}).map(o => {
    const den = t.denOf(o) || 0;
    const n = netO[o] || 0;
    const s = d.o[o][0];
    if (!den || !n) return null;
    return { o, s, n, den, rate: s / den * 10000, load: s / n, dens: n / den * 10000 };
  }).filter(Boolean).sort((a, b) => b.rate - a.rate);

  const partial = new Set(d.partial || []);
  return {
    rate: it.rate, den: it.den, target: it.target, rank: it.rank, total: it.total,
    s: d.tot[0], net, load: d.tot[0] / net, dens: net / it.den * 10000,
    months: (d.months || []).filter(m => !partial.has(m)).length,
    medLoad: medianOf(rows.map(r => r.load)),
    medDens: medianOf(rows.map(r => r.dens)),
    rows,
  };
}

/** Метрика карти «навантаження на заклад». Живе тут, а не у volumes.js:
    їй потрібні договори, а модуль обсягів навмисно про них не знає. */
function loadMapMetric(pkgNum) {
  const sp = intensityBreakdown(pkgNum);
  if (!sp || !sp.rows.length) return null;
  const f = window.Volumes.fmt;
  const by = {};
  sp.rows.forEach(r => { by[r.o] = r; });
  const show = (v) => (v < 10 ? f.dec(v, 1) : f.num(Math.round(v)));
  return {
    val: (o) => (by[o] ? by[o].load : 0),
    txt: (o) => (by[o] ? show(by[o].load) : ""),
    tip: (o) => (by[o]
      ? `${show(by[o].load)} послуг на заклад за ${sp.months} міс. — ` +
        `${f.num(by[o].s)} послуг у ${uaPlural(by[o].n, "закладі", "закладах", "закладах")}`
      : "закладів з договором або обсягів немає"),
    legend: `Число в області — скільки послуг за ${sp.months} міс. припадає на ОДИН заклад із договором. ` +
      "Разом із режимом «на населення» це розкладає інтенсивність надвоє: мало послуг буває тому, " +
      "що закладів мало, і тому, що кожен робить мало. Порівнювати з іншими пакетами не можна — " +
      "одиниця послуги в них різна.",
  };
}

/* Окремий файл «звіт по аналізу пакета» — ті самі аркуші «Фактичні обсяги» і
   «Коди послуг», що входять у повний Excel-паспорт, лише без решти шести:
   щоб звіт не доводилося шукати серед восьми аркушів. */
function exportVolumeAnalysis() {
  const pkg = passportState.selectedPackage;
  if (!pkg || !window.Volumes || !window.Volumes.data || !window.Volumes.data()) return;
  const wb = XLSX.utils.book_new();
  appendVolumeSheets(wb, pkg);
  if (!wb.SheetNames.length) return;
  XLSX.writeFile(wb, `analiz_paketa_${pkg.number}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

/* Манометр для шкали інтенсивності.
   Круглий циферблат на 270°, стрілка показує МІСЦЕ пакета серед інших, а не
   абсолютне значення: інтенсивності розтягнуті на пʼять порядків (20 445 у
   пакеті 9 проти одиниць у трансплантації), і на лінійній шкалі стрілка в
   майже всіх пакетів лежала б на нулі. Саме число — у віконці циферблата. */
const GA = { cx: 62, cy: 62, r: 44, start: 135, sweep: 270 };

function gaugePoint(deg, rad) {
  const a = (deg * Math.PI) / 180;
  return [GA.cx + rad * Math.cos(a), GA.cy + rad * Math.sin(a)];
}

function gaugeArc(fromDeg, toDeg, rad) {
  const [x1, y1] = gaugePoint(fromDeg, rad);
  const [x2, y2] = gaugePoint(toDeg, rad);
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${rad} ${rad} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function gaugeSvg(pct, valueText, tip) {
  const p = Math.min(Math.max(pct, 0), 100);
  const end = GA.start + (GA.sweep * p) / 100;
  const ticks = [0, 25, 50, 75, 100].map(t => {
    const d = GA.start + (GA.sweep * t) / 100;
    const [x1, y1] = gaugePoint(d, GA.r - 7);
    const [x2, y2] = gaugePoint(d, GA.r - 1);
    return `<line class="mg-tick" x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`;
  }).join("");
  const [nx, ny] = gaugePoint(end, GA.r - 13);
  return `
    <svg class="mg" viewBox="0 0 124 96" width="124" height="96" role="img"
         aria-label="Інтенсивність: ${escapeHtml(valueText)} послуг на 10 тис.">
      <title>${escapeHtml(tip)}</title>
      <path class="mg-track" d="${gaugeArc(GA.start, GA.start + GA.sweep, GA.r)}"/>
      ${p > 0.5 ? `<path class="mg-fill" d="${gaugeArc(GA.start, end, GA.r)}"/>` : ""}
      ${ticks}
      <line class="mg-needle" x1="${GA.cx}" y1="${GA.cy}" x2="${nx.toFixed(2)}" y2="${ny.toFixed(2)}"/>
      <circle class="mg-hub" cx="${GA.cx}" cy="${GA.cy}" r="4.5"/>
    </svg>`;
}

/** Кнопка «показати ще» в переліку послуг пакета — вішається один раз. */
function wireVolumeControls() {
  const more = el("volServicesMore");
  if (more && !more.dataset.wired) {
    more.dataset.wired = "1";
    more.addEventListener("click", () => window.Volumes.moreServices());
  }
  const exp = el("volExportBtn");
  if (exp && !exp.dataset.wired) {
    exp.dataset.wired = "1";
    exp.addEventListener("click", exportVolumeAnalysis);
  }
}

/** Область з найбільшим (max=true) або найменшим ненульовим значенням показника. */
function bestOblast(bench, metric, max) {
  const withVal = bench.allOblasts.filter(o => metric.val(o) > 0);
  if (!withVal.length) return bench.allOblasts[0];
  return withVal.reduce((a, b) =>
    (max ? metric.val(b) > metric.val(a) : metric.val(b) < metric.val(a)) ? b : a);
}

/* ══════════════════ НАДАВАЧІ ЗА ФІНАНСУВАННЯМ ══════════════════
   Перелік згортається цілком (кнопка в шапці картки) і розгортається вглиб
   по 10 позицій аж до повного списку. Дані готує renderAnalytics і кладе в
   passportState.topRows, щоб «показати ще» перемальовував без перерахунку.
   ────────────────────────────────────────────────────────────── */
const TOP_STEP = 10;
// Сходинки розгортання: у великих пакетах тисячі закладів, тому крок росте,
// інакше до кінця переліку довелося б клікати сотні разів
const TOP_STEPS = [10, 50, 200, Infinity];

function topNextLimit(current, total) {
  const next = TOP_STEPS.find(s => s > current);
  return next === undefined ? total : Math.min(next, total);
}

function renderTopProviders() {
  const box = el("topProviders");
  const more = el("topProvidersMore");
  const rows = passportState.topRows || [];
  const total = passportState.topTotal || 0;
  const limit = Math.min(passportState.topLimit || TOP_STEP, rows.length);
  const shown = rows.slice(0, limit);
  const maxSum = rows.length ? rows[0].sum : 1;
  const medals = ["🥇", "🥈", "🥉"];

  box.innerHTML = shown.map((r, i) => `
        <div class="top-provider-row">
          <span class="tp-rank">${medals[i] || (i + 1)}</span>
          <div class="tp-body">
            <div class="bar-labels">
              <span class="bar-name" title="${escapeHtml(r.full)}">${escapeHtml(r.name)}
                <small class="tp-place">📍 ${escapeHtml(r.settlement)}</small></span>
              <span class="bar-val">${formatCurrency(r.sum)} · ${pctUk(total ? r.sum / total * 100 : 0)}</span>
            </div>
            <div class="bar-track"><div class="bar-fill tp-fill" style="width:${(r.sum / maxSum * 100).toFixed(1)}%"></div></div>
          </div>
        </div>`).join("") || `<div class="no-results">Немає даних</div>`;

  // Довгий перелік ховаємо у власну прокрутку, щоб сторінка не розтягувалась
  box.classList.toggle("scrollable", limit > 50);

  if (more) {
    const rest = rows.length - limit;
    more.hidden = rows.length <= TOP_STEP;
    if (rest > 0) {
      const next = topNextLimit(limit, rows.length);
      more.textContent = next >= rows.length
        ? `Показати всі ${rows.length.toLocaleString("uk-UA")}`
        : `Показати ще ${(next - limit).toLocaleString("uk-UA")}`;
      more.dataset.mode = "more";
    } else {
      more.textContent = `Згорнути до ${TOP_STEP}`;
      more.dataset.mode = "less";
    }
  }
  const head = el("topProvidersHead");
  if (head) {
    head.textContent = rows.length > limit
      ? `${limit} з ${rows.length.toLocaleString("uk-UA")} закладів`
      : `усі ${rows.length.toLocaleString("uk-UA")} закладів`;
  }
}

function wireTopProviders() {
  const more = el("topProvidersMore");
  if (more && !more.dataset.wired) {
    more.dataset.wired = "1";
    more.addEventListener("click", () => {
      const rows = passportState.topRows || [];
      const collapsing = more.dataset.mode === "less";
      passportState.topLimit = collapsing
        ? TOP_STEP
        : topNextLimit(passportState.topLimit || TOP_STEP, rows.length);
      renderTopProviders();
      if (collapsing) el("topProvidersCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }
  const toggle = el("topProvidersToggle");
  if (toggle && !toggle.dataset.wired) {
    toggle.dataset.wired = "1";
    toggle.addEventListener("click", () => {
      const card = el("topProvidersCard");
      const open = !card.classList.toggle("collapsed");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.title = open ? "Згорнути перелік" : "Розгорнути перелік";
    });
  }
  // Той самий механізм — для «Перетину мереж»
  const ovToggle = el("overlapToggle");
  if (ovToggle && !ovToggle.dataset.wired) {
    ovToggle.dataset.wired = "1";
    ovToggle.addEventListener("click", () => {
      const card = el("overlapCard");
      const open = !card.classList.toggle("collapsed");
      ovToggle.setAttribute("aria-expanded", String(open));
      ovToggle.title = open ? "Згорнути" : "Розгорнути";
    });
  }
}

/* Плитка термометра. drill — ключ розгортки в kpi-drill.js: якщо він є,
   плитка стає клікабельною і відкриває пояснювальну сторінку показника. */
function kpiTileHtml(icon, label, valueHtml, sub, id = "", drill = "") {
  const dr = drill && window.KpiDrill && window.KpiDrill.has(drill);
  return `
    <div class="kpi-tile${dr ? " kpi-drillable" : ""}"${dr ? ` data-drill="${drill}" role="button" tabindex="0" aria-label="${escapeHtml(label)} — розгорнути пояснення"` : ""}>
      <div class="kpi-head"><span class="kpi-icon">${icon}</span><span class="kpi-label">${escapeHtml(label)}</span></div>
      <div class="kpi-value"${id ? ` id="${id}"` : ""}>${valueHtml}</div>
      <div class="kpi-sub">${escapeHtml(sub)}</div>
      ${dr ? `<span class="kpi-more">детально &rarr;</span>` : ""}
    </div>`;
}

/** Один сталий акцент замість кольору температури. */
const ACCENT = "#1f6f6b";

/** «Пакет серед 46» — три осі, які рахуються з даних, замість синтетичного
 *  індексу 0-100 (прибраний 07.09.2026: ваги 40/35/25 і межі смуг були
 *  довільні, а бал стирав головне - розбіжність рангів пакета за мережею,
 *  грошима й обсягом; пакет 1 перший за мережею, третій за грошима і другий
 *  за обсягом, і саме це його характеризує).
 *
 *  Хмару крапок на логарифмічній шкалі прибрано 11.09.2026. Вона показувала
 *  сорок шість безіменних точок, з яких читалася рівно одна - своя, а решта
 *  була тлом; до того ж логарифм доводилося пояснювати підписом, і підпис
 *  говорив про шкалу, а не про пакет. Лишилися три числа, ранг і смужка.
 *
 *  Чим заповнена смужка - рангом, а НЕ часткою від максимуму. На цих даних
 *  частка порожня майже для всіх: за обсягом послуг пакет із рангом 3 має
 *  3,9 % від лідера, з рангом 17 - 0,3 %; за грошима ранг 17 дає 6,6 %.
 *  Один пакет-гігант притискає решту до нуля, і смужка перестає розрізняти
 *  середину черги від хвоста - тобто рівно те, заради чого вона малюється.
 *  Тому смужка міряє, скільки пакетів лишилося позаду серед тих, у яких ця
 *  вісь взагалі є. Вона узгоджена з числом праворуч («3-є з 46») і не
 *  потребує жодної шкали під собою. Риска посередині - половина черги.
 *
 *  Верстка навмисно не SVG: тут нема чого малювати, крім прямокутника, а
 *  текст у HTML сам переноситься й масштабується під ширину екрана. */
function renderPkgAxes(pkgNum, bench, myNet, myMoney, sharePMG) {
  const box = el("pkgAxes");
  if (!box) return;

  const nets = [], moneys = [];
  bench.perPkg.forEach(s => {
    nets.push(s.n);
    if (s.sum > 0) moneys.push(s.sum);
  });

  // Обсяги - з індексу вивантажки ЕСОЗ; є не для всіх пакетів
  let vols = [], myVol = null;
  const vmeta = window.Volumes && window.Volumes.meta ? window.Volumes.meta() : null;
  if (vmeta && Array.isArray(vmeta.packages)) {
    const valid = new Set(passportState.packages.map(p => p.number));
    vmeta.packages.forEach(e => {
      if (!e || !e.s || !valid.has(String(e.p))) return;
      vols.push(e.s);
      if (String(e.p) === String(pkgNum)) myVol = e.s;
    });
  }

  const rankOf = (arr, v) => 1 + arr.filter(x => x > v).length;
  const uk = v => Number(v).toLocaleString("uk-UA");
  const dec = (v, d) => v.toFixed(d).replace(".", ",");

  const rows = [
    {
      label: "Мережа закладів", vals: nets, me: myNet,
      val: uk(myNet), unit: "закладів",
    },
    myMoney > 0 ? {
      label: "Бюджет пакета", vals: moneys, me: myMoney,
      val: dec(myMoney / 1e9, 2),
      unit: "млрд ₴" + (sharePMG != null ? " · " + (sharePMG < 0.1 ? "<0,1" : dec(sharePMG, 1)) + " % ПМГ" : ""),
    } : null,
    (myVol && vols.length) ? {
      label: "Надано послуг", vals: vols, me: myVol,
      val: myVol >= 1e6 ? dec(myVol / 1e6, 1) : uk(myVol),
      unit: myVol >= 1e6 ? "млн послуг" : "послуг",
    } : null,
  ].filter(Boolean);

  const html = rows.map(r => {
    const n = r.vals.length;
    const rk = rankOf(r.vals, r.me);
    const behind = Math.max(0, n - rk);                 // скільки пакетів позаду
    // Смужка - місце в черзі, а не частка від максимуму (чому саме так -
    // у коментарі до функції). Єдиний пакет у черзі означає смужку повну.
    const fill = n > 1 ? Math.min(100, (behind / (n - 1)) * 100) : 100;
    const ord = `${rk}${rk % 10 === 3 ? "-є" : "-е"} з ${n}`;
    const tip = `Смужка — місце в черзі: позаду ${behind} з ${n - 1} інших пакетів, ` +
                `у яких ця вісь є. Риска посередині — половина черги.`;
    return `<div class="pax-row">
      <div class="pax-name">${escapeHtml(r.label)}</div>
      <div class="pax-line">
        <span class="pax-val"><span class="pax-num">${escapeHtml(r.val)}</span><span class="pax-unit"> ${escapeHtml(r.unit)}</span></span>
        <span class="pax-rank">${escapeHtml(ord)}</span>
      </div>
      <div class="pax-track" role="img" title="${escapeHtml(tip)}"
           aria-label="${escapeHtml(r.label)}: ${escapeHtml(r.val)} ${escapeHtml(r.unit)}, ${escapeHtml(ord)}. ${escapeHtml(tip)}">
        <i class="pax-fill" style="width:${fill.toFixed(1)}%"></i>
      </div>
    </div>`;
  }).join("");

  // Якщо осі бракує — сказати чому. Мовчазна відсутність третього рядка
  // читається як збій, а не як межа даних.
  let note = "";
  if (!myMoney) {
    note = "Осі сум договорів немає: у вивантажці договорів суми за цим пакетом відсутні.";
  } else if (!myVol) {
    note = "Осі обсягу немає: у вивантажці ЕСОЗ послуг за цим пакетом немає \u2014 " +
           "пакет оплачується за готовність або капітацією, а не за кількістю послуг.";
  }
  box.innerHTML = html + (note ? `<p class="pax-note">${escapeHtml(note)}</p>` : "");
}

function renderAnalytics() {
  const pkg = passportState.selectedPackage;
  const bench = getPkgBenchmarks();
  const pContracts = passportState.contractsData.contracts.filter(c =>
    c.packages.some(p => p.package_num === pkg.number)
  );

  const getPkgSum = (c) => {
    const pInfo = c.packages.find(p => p.package_num === pkg.number);
    return pInfo ? pInfo.sum : 0;
  };

  const totalSum = pContracts.reduce((sum, c) => sum + getPkgSum(c), 0);
  const noSums = totalSum === 0;

  // Скільки договорів пакета мають суму у вивантажці. Глобальний
  // sums_matched_pct (34,7 %) для пакета не каже нічого: він низький через
  // реімбурсацію, де сум немає за задумом, а всередині пакетів постанови
  // № 1808 покриття 85–100 %. Тому на смузі стоїть число саме цього пакета,
  // а глобальне пояснюється в розгортці «Джерела та межі даних».
  const withSum = pContracts.filter(c => getPkgSum(c) > 0).length;

  // ── Складові температури ──
  const oblMap = {};
  pContracts.forEach(c => {
    const o = c.oblast || "";
    if (!oblMap[o]) oblMap[o] = { count: 0, sum: 0, sums: [] };
    oblMap[o].count++;
    const oblSum = getPkgSum(c);
    oblMap[o].sum += oblSum;
    if (oblSum > 0) oblMap[o].sums.push(oblSum);   // база медіани області
  });
  const oblCovered = Object.keys(oblMap).filter(Boolean).length;
  const oblTotal = bench.allOblasts.length;

  const rank = 1 + [...bench.perPkg.values()].filter(s => s.n > pContracts.length).length;
  const sharePMG = bench.totalPMG > 0 ? (totalSum / bench.totalPMG) * 100 : 0;

  // Колір вкладки більше не походить від температури (індекс прибрано), але
  // блік на картках на нього спирається — тримаємо один сталий акцент.
  const hero = el("thermoHero");
  hero.style.setProperty("--thermo-color", ACCENT);
  const pane = el("tab-analytics");
  if (pane) pane.style.setProperty("--thermo-color", ACCENT);

  renderPkgAxes(pkg.number, bench, pContracts.length, totalSum, sharePMG);

  // ── KPI-плитки ──
  const sums = pContracts.map(getPkgSum).filter(v => v > 0).sort((a, b) => a - b);
  const median = medianOf(sums);
  const top5 = sums.slice(-5).reduce((a, b) => a + b, 0);
  const top5Share = totalSum > 0 ? (top5 / totalSum) * 100 : 0;

  // Ядро мережі: скільки найбільших закладів забирають 80 % бюджету пакета.
  // Рахуємо від найбільшого вниз, поки накопичена сума не перетне 4/5 усієї.
  // Це чесніша характеристика пакета, ніж «топ-5»: у великому пакеті пʼятірка
  // нічого не вирішує, а тут одразу видно, тримається пакет на кількох центрах
  // чи на широкій мережі.
  const descSums = [...sums].reverse();
  let acc80 = 0, core80 = 0;
  for (const s of descSums) {
    acc80 += s;
    core80++;
    if (acc80 >= totalSum * 0.8) break;
  }
  const core80Share = sums.length ? (core80 / sums.length) * 100 : 0;

  // «ЗОЗ у мережі» і «Бюджет пакета» з плиток прибрані 07.09.2026: ті самі
  // числа стоять на осях вище, разом із місцем пакета серед 46. Дублювати
  // головні числа на одному екрані — найдешевший спосіб здешевити екран.
  el("thermoKpis").innerHTML =
    kpiTileHtml("", "Покриття регіонів", `${oblCovered} <small>з ${oblTotal}</small>`,
      oblCovered === oblTotal ? "заклади в усіх регіонах" : `немає закладів у ${oblTotal - oblCovered} регіонах`) +
    kpiTileHtml("", "Медіанний договір", escapeHtml(formatMoneyShort(median)),
      noSums ? "у вивантажці суми за пакетом відсутні" : "типова сума на один заклад") +
    kpiTileHtml("", "Ядро: 80 % суми договорів", noSums ? "—" : `${core80} <small>ЗОЗ</small>`,
      noSums ? "у вивантажці суми за пакетом відсутні"
             : `на ${pctUk(core80Share)} мережі припадає 4/5 суми договорів пакета · топ-5 ЗОЗ — ${Math.round(top5Share)} %`,
      "", noSums ? "" : "core80") +
    (passportState.hasVolumes ? intensTileHtml() : "");
  // Обсяги могли вже лежати в кеші (перемальовування теми чи розміру) — тоді
  // плитку інтенсивності заповнюємо одразу, без миготіння «вантажиться…».
  // Guard відсікає дані попереднього пакета: свіжі прийдуть через .then
  // після Volumes.render
  if (window.Volumes && window.Volumes.data && window.Volumes.data() &&
      String(window.Volumes.data().p) === String(pkg.number)) {
    updateRateKpi();
  }

  renderSourcesStrip(pContracts.length, withSum);

  // ── Примітка про формулу ──
  el("thermoFootnote").textContent =
    `Осі показують масштаб роботи пакета, а не його якість, і навмисно не зводяться в один бал: ` +
    `пакет може бути першим за мережею і третім за грошима, і саме ця розбіжність його характеризує. ` +
    `Смужка під числом — не частка від максимуму, а місце в черзі: скільки пакетів лишилося позаду. ` +
    `Частка була б порожньою майже в кожного, бо один пакет-гігант забирає більшу частину і мережі, і грошей, і обсягу. ` +
    `Усього у вивантажці договорів ${bench.totalDirections} напрямів контрактування: ${bench.pkgCount} пакетів ПМГ за постановою № 1808, ` +
    `${bench.nReimb} — реімбурсація «Доступні ліки» (договори з аптеками) і ${bench.nOther} — пілотні проєкти за окремими постановами; ` +
    `у порівнянні бере участь лише перша група, бо порівнювати мережу лікарень із мережею аптек некоректно. ` +
    `Плитка «Інтенсивність» до осей масштабу НЕ належить: осі міряють обсяг роботи, а інтенсивність — інша величина, і вузький пакет буває найінтенсивнішим у своїй групі. Місце на ній — серед пакетів ПМГ, за якими у вивантажці є обсяги; порівнювати змістовно можна лише однорідні пакети (скринінг зі скринінгом), а не мамографію з первинкою.` +
    (noSums ? " Для цього пакета вивантажка не передає сум (реімбурсація або новий пакет), тому осі грошей немає." : "");

  // ── Карта покриття регіонів ──
  const maxObl = Math.max(1, ...Object.values(oblMap).map(v => v.count));
  const heat = el("regionHeatmap");

  // Клік по регіону — фільтр переліку ЗОЗ; поведінка однакова і для карти,
  // і для запасного списку плиток
  const pickOblast = (o) => {
    // З панеллю «Як працює пакет» клік по області — крок сходами вниз: панель
    // сама зумить карту й фільтрує перелік, без стрибка сторінки до переліку
    if (window.AnalyticsPanel) {
      window.AnalyticsPanel.setScope({ obl: o });
      return;
    }
    passportState.hospitalOblast = o;
    passportState.hospitalCurrentPage = 1;
    el("hospitalOblastFilter").value = o;
    const box = el("hospitalsCollapse");
    box.open = true;
    renderHospitalsTable();
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Карта перемальовується ще й з перемикача режимів, тому все, що їй
  // потрібно, кладемо в стан, а саме малювання винесене в drawRegionMap()
  passportState._oblMap = oblMap;
  passportState._maxObl = maxObl;
  passportState._pickOblast = pickOblast;
  drawRegionMap();

  // ── Донати: власність і спроможна мережа ──
  const ownMap = {};
  pContracts.forEach(c => {
    const own = c.ownership || "Інші форми";
    ownMap[own] = (ownMap[own] || 0) + 1;
  });
  renderDonut(el("ownershipDonut"),
    Object.keys(ownMap).sort((a, b) => ownMap[b] - ownMap[a])
      .map((own, i) => ({ label: own, value: ownMap[own], color: DONUT_PALETTE[i % DONUT_PALETTE.length] })));

  const netMap = {};
  pContracts.forEach(c => {
    const net = c.network_type || "Не входить в спроможну мережу";
    netMap[net] = (netMap[net] || 0) + 1;
  });
  const netOrder = ["Надкластерний", "Кластерний", "Загальний", "Не входить в спроможну мережу"];
  renderDonut(el("networkDonut"),
    netOrder.filter(net => netMap[net])
      .map(net => ({
        label: net === "Не входить в спроможну мережу" ? "Поза спроможною мережею" : net,
        value: netMap[net],
        color: NETWORK_COLORS[net] || "#64748b",
      })));

  // ── Медіанний договір по областях ──
  renderScaleCard(oblMap, median, pickOblast);

  // ── Надавачі за фінансуванням ──
  const topCard = el("topProvidersCard");
  if (noSums) {
    topCard.style.display = "none";
  } else {
    topCard.style.display = "";
    passportState.topRows = pContracts
      .map(c => ({
        name: c.provider_name,
        full: c.provider_name_full || c.provider_name,
        settlement: c.settlement,
        sum: getPkgSum(c),
      }))
      .filter(r => r.sum > 0)
      .sort((a, b) => b.sum - a.sum);
    passportState.topTotal = totalSum;
    passportState.topLimit = TOP_STEP;   // при зміні пакета перелік згортається назад
    renderTopProviders();
  }

  // Лічильник у схлопнутому переліку ЗОЗ
  const cnt = el("hospitalsCount");
  if (cnt) cnt.textContent = pContracts.length.toLocaleString("uk-UA");
}

/* ═══════════════ АНАТОМІЯ ПАКЕТА ═══════════════
   Термометр міряє МАСШТАБ (скільки роботи по країні). Тут — БУДОВА: як ця
   робота влаштована всередині. Осі свідомо не зводяться в один бал: вони
   незалежні, і сума сховала б рівно те, заради чого блок існує. Пакет 64
   (трансплантація) вузький клінічно, прохолодний за масштабом — і при цьому
   найважчий у ПМГ на вході; пакет 34 (стоматологія) монопрофільний і масовий.

   Перед осями стоїть шлюз «що купує пакет»: для капітації і готовності
   клінічна ширина невимірювана — у платіжних даних ПМД три коди на 48 млн
   послуг, і будь-яка цифра ширини там буде брехнею.

   Сирі ознаки — passport/data/anatomy.json (конвеєр 24_анатомія_пакетів);
   межі смуг живуть тут, щоб їх можна було перебирати без перезбірки даних. */

const ANAT_WIDTH = ["монопрофільний", "вузькопрофільний", "багатопрофільний", "універсальний"];
const ANAT_TEAM = ["кадрових вимог немає", "кілька фахівців", "бригада", "мультидисциплінарна команда"];
// Смуги осі — про ДОВЖИНУ переліку вимог, а не про складність входу: це
// кількість рядків у тексті специфікації, вона не міряє вартість обладнання,
// кадрову складність чи відповідність надавача (P1-03).
const ANAT_GATE = ["короткий", "середній", "довгий", "дуже довгий"];
const ANAT_ROLE = ["самостійний надавач", "у невеликому закладі",
                   "у багатопрофільному закладі", "у великій багатопрофільній лікарні"];

const ANAT_BUYS = {
  "послуга": { icon: "", text: "оплата за послугу або пролікований випадок" },
  "капітація": { icon: "", text: "оплата за приписане населення, а не за випадок" },
  "готовність": { icon: "", text: "оплата за готовність надавати допомогу, а не за випадок" },
  "кадри": { icon: "", text: "оплата за кадровий потенціал, а не за медичну послугу" },
};

/** Клінічна ширина. Рахується з таблиці співставлення: ОДК — це великі
    діагностичні блоки, МКХ-10 — фактичний діапазон хвороб пакета. Кадри сюди
    НЕ входять навмисно: паліатив потребує 47 посад при 36 діагнозах, і за
    кадрами він виглядав би багатопрофільним, яким не є. */
function anatWidth(a) {
  if (a.odk >= 13) return { band: 3, note: `${a.odk} ОДК і ${a.icd.toLocaleString("uk-UA")} діагнозів МКХ-10 у межах пакета` };
  if (a.odk >= 3) return { band: 2, note: `${a.odk} ОДК і ${a.icd.toLocaleString("uk-UA")} діагнозів МКХ-10` };
  if (a.icd == null) {
    return { band: null, note: "пакета немає в таблиці співставлення, тому діапазон хвороб не порахований" };
  }
  if (a.icd >= 5000) return { band: 3, note: `${a.icd.toLocaleString("uk-UA")} діагнозів МКХ-10 у межах пакета` };
  if (a.icd >= 400) return { band: 2, note: `${a.icd.toLocaleString("uk-UA")} діагнозів МКХ-10` };
  if (a.icd >= 20) return { band: 1, note: `${a.icd.toLocaleString("uk-UA")} діагнозів МКХ-10` };
  if (a.icd > 0) return { band: 0, note: `${a.icd} ${a.icd === 1 ? "діагноз" : a.icd < 5 ? "діагнози" : "діагнозів"} МКХ-10 — пакет про один стан` };
  return { band: 0, note: "прив'язки до діагнозів немає: пакет про одну процедуру" };
}

function anatTeam(a) {
  const n = a.posts;
  const band = n >= 30 ? 3 : n >= 8 ? 2 : n >= 2 ? 1 : 0;
  const note = n
    ? `${uaPlural(n, "різна посада", "різні посади", "різних посад")} у вимогах пакета`
    : "кадрових вимог у специфікації немає";
  return { band, note };
}

/** Обсяг вимог — скільки рядків вимог містить специфікація: обладнання +
    організаційні умови + кадри. Смуга — за місцем серед 46 пакетів, бо
    абсолютне число нічого не каже. Це НЕ оцінка складності чи вартості входу. */
function anatGate(a, bench) {
  const v = a.eq + a.org + a.kadr;
  const rank = bench.filter(x => x < v).length;
  const pct = bench.length ? (rank / bench.length) * 100 : 0;
  const band = pct >= 80 ? 3 : pct >= 55 ? 2 : pct >= 25 ? 1 : 0;
  return {
    band, value: v,
    note: `${uaPlural(v, "рядок вимог", "рядки вимог", "рядків вимог")}: ${a.eq} обладнання, ${a.org} організаційних, ${a.kadr} кадрових`,
    tip: `Місце ${bench.length - rank} із ${bench.length} за кількістю вимог серед пакетів постанови № 1808.`,
  };
}

/** Роль у закладі — єдина вісь, що рахується не з файлу, а з договорів:
    вона має оновлюватися разом з мережею. Питання просте: заклад із цим
    пакетом займається лише ним чи це один рядок у великій лікарні. */
function anatRole(pkgNum) {
  const { byProvider } = getProviderIndex();
  // Рахуємо лише пакети постанови № 1808: у вивантажці є ще реімбурсація
  // й пілоти, і з ними «має ще один пакет» означало б різні речі
  const valid = new Set(passportState.packages.map(p => p.number));
  const sizes = [];
  byProvider.forEach(set => {
    if (!set.has(pkgNum)) return;
    let k = 0;
    set.forEach(n => { if (valid.has(n)) k++; });
    sizes.push(k);
  });
  if (!sizes.length) return null;
  const solo = sizes.filter(n => n === 1).length / sizes.length * 100;
  const med = medianOf(sizes) - 1;
  // Межі взяті з фактичного розподілу: медіани йдуть від 0 до 23, і майже вся
  // мережа сидить у багатопакетних закладах. Рівні кроки тут зібрали б
  // 37 пакетів з 46 в одну смугу й нічого не розрізняли б.
  const band = solo >= 25 ? 0 : med <= 10 ? 1 : med <= 17 ? 2 : 3;
  const rest = uaPlural(Math.round(med), "пакет", "пакети", "пакетів");
  return {
    band, solo, med,
    note: band === 0
      ? `${pctUk(solo)} надавачів не мають жодного іншого пакета ПМГ — це їхня єдина робота за договором з НСЗУ`
      : solo >= 1
        ? `у медіанного надавача ще ${rest} ПМГ; лише цим пакетом живуть ${pctUk(solo)}`
        : `у медіанного надавача ще ${rest} ПМГ; самостійних надавачів у пакеті практично немає`,
  };
}

// «1 пакет / 2 пакети / 5 пакетів» — та сама морфологія, що в розгортці
function uaPlural(n, one, few, many) {
  const a = Math.abs(n) % 10, b = Math.abs(n) % 100;
  if (a === 1 && b !== 11) return `${n} ${one}`;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** Черга всіх пакетів за кількістю вимог — для смуги «поріг входу». */
function anatBench() {
  if (passportState._anatBench) return passportState._anatBench;
  const p = passportState.anatomy.pkgs;
  passportState._anatBench = Object.keys(p).map(k => p[k].eq + p[k].org + p[k].kadr).sort((x, y) => x - y);
  return passportState._anatBench;
}

function anatAxisHtml(icon, label, steps, res, tip) {
  const n = steps.length;
  const off = res && res.band === null;
  const val = off ? "не міряється" : steps[res.band];
  const ladder = Array.from({ length: n }, (_, i) =>
    `<i class="${!off && i <= res.band ? "on" : ""}"></i>`).join("");
  return `
    <div class="anat-axis${off ? " off" : ""}"${tip ? ` title="${escapeHtml(tip)}"` : ""}>
      <div class="aa-head">
        <span class="aa-icon">${icon}</span>
        <span class="aa-label">${escapeHtml(label)}</span>
        <span class="aa-val">${escapeHtml(val)}</span>
      </div>
      <div class="aa-ladder" style="--steps:${n}">${ladder}</div>
      <div class="aa-note">${escapeHtml(res ? res.note : "")}</div>
    </div>`;
}

/* ── Місто і село (лише пакет 1) ──────────────────────────────────────────
 *  Дані — data/pmd_city_village.json, конвеєр tools/build_pmd_city_village.py.
 *  Чотири категорії вивантажки ЕСОЗ (місто / смт / селище / село) згорнуто у
 *  дві за ч. 6 ст. 1 Закону № 3285-IX.
 *
 *  ⚠ Головне, чого тут не можна зламати: групи рахуються за РІЗНИМИ
 *  класифікаціями і на різних рівнях прив'язки. Тому кожна група друкує свій
 *  підпис, а числа з різних груп не додаються і не діляться одне на одне.
 *  Спокуса «порахувати оплату на декларацію» через decl_total з першої групи
 *  і pay_pmd_2026 з останньої дає неправильний результат: знаменники різні. */

const PMD_CV_BUCKETS = { misto: "місто", selo: "село", vsjogo: "разом" };

function pmdCvFmt(m, v) {
  if (v === null || v === undefined) return "—";
  const unit = m.unit || "";
  const dec = m.decimals == null ? 0 : m.decimals;
  const num = d => Number(v).toLocaleString("uk-UA",
    { minimumFractionDigits: d, maximumFractionDigits: d });
  // Гроші пакета — мільярди. 17 811 922 297 грн у рядку не читається взагалі.
  if (unit === "грн" && Math.abs(v) >= 1e8) {
    const b = Math.abs(v) >= 1e9;
    return (v / (b ? 1e9 : 1e6)).toLocaleString("uk-UA",
      { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (b ? " млрд ₴" : " млн ₴");
  }
  if (m.fmt === "pct") return num(dec) + " %";
  return num(m.fmt === "int" ? 0 : dec);
}

/** Одиниця поряд із числом. Порожня там, де formatter уже її вставив: для
 *  fmt="pct" unit теж "%", а для великих гривень число вже стало «млрд ₴» —
 *  інакше в рядку з'являється «21,9 % %» і «17,81 млрд ₴ грн». */
function pmdCvUnit(m, v) {
  const u = m.unit || "";
  if (m.fmt === "pct" && u === "%") return "";
  // «грн» ховаємо лише там, де formatter сам зробив «млрд ₴»; 566,6 грн на
  // декларацію без одиниці читалося б як безрозмірне число.
  if (u === "грн" && Math.abs(v) >= 1e8) return "";
  return u;
}

/** Спарклайн за наявними періодами індикатора. Без осей і підписів: він тут
 *  каже лише «росте / стоїть / падає», точні числа є в самому рядку. */
function pmdCvSpark(periods) {
  const keys = Object.keys(periods || {});
  if (keys.length < 3) return "";
  keys.sort();
  const vals = keys.map(k => periods[k]).filter(x => typeof x === "number");
  if (vals.length < 3) return "";
  const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  const span = (hi - lo) || 1, W = 54, H = 16;
  const pts = vals.map((v, i) =>
    `${(i / (vals.length - 1) * W).toFixed(1)},${(H - (v - lo) / span * H).toFixed(1)}`);
  return `<svg class="pmd-spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"
    aria-hidden="true"><polyline points="${pts.join(" ")}"/></svg>`;
}

function renderPmdCv() {
  const box = el("pmdCvSection");
  const pkg = passportState.selectedPackage;
  if (!box) return;
  if (!pkg || pkg.number !== "1") { box.hidden = true; return; }

  const data = passportState.pmdCv;
  if (!data) {
    // Ще вантажиться (або файла немає) — секцію не показуємо. Порожня рамка
    // з написом «завантаження» на статичному сайті блимає більше, ніж дає.
    box.hidden = true;
    if (!passportState.pmdCvLoading) {
      passportState.pmdCvLoading = fetch("data/pmd_city_village.json")
        .then(r => r.ok ? r.json() : null)
        .catch(() => null)
        .then(res => {
          passportState.pmdCv = res;
          if (passportState.selectedPackage &&
              passportState.selectedPackage.number === "1") renderPmdCv();
        });
    }
    return;
  }
  box.hidden = false;

  const b = passportState.pmdCvBucket;
  const other = b === "misto" ? "selo" : b === "selo" ? "misto" : null;

  el("pmdCvSwitch").querySelectorAll("button").forEach(btn => {
    const on = btn.dataset.b === b;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });

  const meta = data.meta || {};
  el("pmdCvSub").innerHTML =
    `Той самий пакет у розрізі типу населеного пункту. Чотири категорії вивантажки ` +
    `(місто, смт, селище, село) згорнуто у дві: <strong>місто = місто + смт</strong>, ` +
    `<strong>село = село + селище</strong> — за частиною 6 статті 1 Закону № 3285-IX, ` +
    `яка відносить і селища, і села до сільських населених пунктів. ` +
    `Кожна група рахована за своєю класифікацією — вона підписана під заголовком, ` +
    `і <strong>числа з різних груп не додаються між собою</strong>.`;

  const cls = data.classifications || {};
  el("pmdCvGroups").innerHTML = (data.groups || []).map(g => {
    const c = cls[g.classification] || {};
    const rows = (g.metrics || []).map(id => {
      const m = (data.metrics || {})[id];
      if (!m) return "";
      const cur = (data[b] || {})[id];
      if (!cur || cur.v === null || cur.v === undefined) return "";
      const oth = other ? (data[other] || {})[id] : null;

      let cmp = "";
      if (oth && typeof oth.v === "number" && typeof cur.v === "number") {
        // Для відсоткових показників різниця — у відсоткових пунктах; ділити
        // відсоток на відсоток і звати це «на 23 % більше» — класична підміна.
        const pp = m.fmt === "pct";
        const d = cur.v - oth.v;
        const rel = pp ? null : (oth.v ? d / oth.v * 100 : null);
        const sign = d > 0 ? "+" : d < 0 ? "−" : "";
        const dTxt = pp
          ? sign + Math.abs(d).toLocaleString("uk-UA",
              { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " в. п."
          : rel === null ? ""
            : sign + Math.abs(rel).toLocaleString("uk-UA",
                { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %";
        cmp = `<span class="pmd-cmp">${escapeHtml(PMD_CV_BUCKETS[other])} ` +
              `${escapeHtml(pmdCvFmt(m, oth.v))}` +
              (dTxt ? ` · <b>${escapeHtml(dTxt)}</b>` : "") + `</span>`;
      }

      const title = [m.note, cur.num != null && cur.den != null
        ? `${Number(cur.num).toLocaleString("uk-UA")} з ${Number(cur.den).toLocaleString("uk-UA")}`
        : ""].filter(Boolean).join(" · ");

      return `<div class="pmd-row"${title ? ` title="${escapeHtml(title)}"` : ""}>
          <span class="pmd-lbl">${escapeHtml(m.label)}</span>
          <span class="pmd-right">${pmdCvSpark(cur.periods)}<span class="pmd-val">${
            escapeHtml(pmdCvFmt(m, cur.v))}<i>${escapeHtml(pmdCvUnit(m, cur.v))}</i></span></span>
          ${cmp}
        </div>`;
    }).join("");
    if (!rows) return "";
    // Підпис класифікації — не прикраса: без нього два сусідні блоки читаються
    // як один показник, порахований двічі.
    const warn = c.semantics_unresolved
      ? `<span class="pmd-cls-warn" title="${escapeHtml(c.semantics_unresolved)}">?</span>` : "";
    return `<div class="pmd-group">
        <h4>${escapeHtml(g.title)}</h4>
        <div class="pmd-cls">${escapeHtml(c.label || g.classification)}${warn}</div>
        ${rows}
      </div>`;
  }).join("");

  el("pmdCvWarn").textContent = [meta.warning, meta.built ? "Зібрано " + meta.built : ""]
    .filter(Boolean).join(" · ");
}

function wirePmdCv() {
  const sw = el("pmdCvSwitch");
  if (!sw || sw.dataset.wired) return;
  sw.dataset.wired = "1";
  sw.addEventListener("click", e => {
    const btn = e.target.closest("button[data-b]");
    if (!btn) return;
    passportState.pmdCvBucket = btn.dataset.b;
    renderPmdCv();
  });
}

/** Картка «Поріг входу за обсягом»: індикатори обсягу, за відповідності яким
 *  укладався договір на 2026 рік. Показується лише для пакетів, де така умова
 *  є (їх шість із 46). Свідомо БЕЗ звірки з фактом: індикатор міряється за
 *  2025 роком, а обсяги в паспорті — за 2026, і «майже звірку» потім
 *  цитували б як звірку. Дані — data/volume_requirements.json. */
function renderVolumeReq() {
  const box = el("volReqSection");
  const pkg = passportState.selectedPackage;
  if (!box || !pkg || !passportState.volReq) { if (box) box.hidden = true; return; }
  const v = passportState.volReq.packages[pkg.number];
  if (!v || !(v.rules || []).length) { box.hidden = true; return; }
  box.hidden = false;

  el("volReqSrc").textContent = v.source;

  const nUk = (x) => Number(x).toLocaleString("uk-UA");
  el("volReqRules").innerHTML = v.rules.map(r => {
    const share = r.kind === "share";
    const dir = r.direction || "не менше";
    const val = share ? `${nUk(r.value)} %` : nUk(r.value);
    return `
      <div class="vreq-rule${share ? " share" : ""}">
        <span class="vr-i" aria-hidden="true">${share ? "⚖️" : "📐"}</span>
        <div class="vr-body">
          <div class="vr-val"><b>${escapeHtml(dir)} ${escapeHtml(val)}</b>
            <span>${escapeHtml(share ? r.unit.replace(/^%\s*/, "") : r.unit)}</span></div>
          <div class="vr-per">${escapeHtml(r.period === "—" ? "період не встановлено" : "за період " + r.period)}${
            r.extra ? " · " + escapeHtml(r.extra) : ""}${
            r.applies_to ? " · лише: " + escapeHtml(r.applies_to) : ""}</div>
          <details class="vr-why"><summary>дослівно з норми</summary><p>${escapeHtml(r.text)}</p></details>
        </div>
      </div>`;
  }).join("");

  const list = (title, arr) => !arr || !arr.length ? "" : `
    <details class="vreq-list"><summary>${escapeHtml(title)} <b>${arr.length}</b></summary>
      <ul>${arr.map(x => `<li>${escapeHtml(x)}</li>`).join("")}</ul></details>`;
  el("volReqExtra").innerHTML =
    list("Індикатор не застосовується до:", v.exceptions) +
    list("Якщо пропозицій кілька, черговість:", v.order);

  el("volReqWarn").textContent =
    "Це норма, а не звірка. Перевірити виконання індикатора за даними порталу не можна: " +
    "він міряється за 2025 роком, а фактичні обсяги нижче — за 2026 рік.";
}

function renderAnatomy() {
  const box = el("anatomyHero");
  const pkg = passportState.selectedPackage;
  if (!box || !pkg || !passportState.anatomy) { if (box) box.hidden = true; return; }
  const a = passportState.anatomy.pkgs[pkg.number];
  if (!a) { box.hidden = true; return; }
  box.hidden = false;

  const buys = ANAT_BUYS[a.buys] || ANAT_BUYS["послуга"];
  el("anatGate").innerHTML =
    `<span class="ag-i">${buys.icon}</span><b>${escapeHtml(a.buys)}</b><i>${escapeHtml(buys.text)}</i>`;

  const service = a.buys === "послуга";
  const width = service ? anatWidth(a) : {
    band: null,
    note: a.buys === "капітація"
      ? "капітаційний пакет: у платіжних даних три коди на всю первинку, тому діапазон хвороб з них не виводиться"
      : "пакет купує не медичну послугу, тому діапазону хвороб у нього немає",
  };
  const team = anatTeam(a);
  const gate = anatGate(a, anatBench());
  const role = anatRole(pkg.number);

  el("anatAxes").innerHTML =
    anatAxisHtml("🧬", "Клінічна ширина", ANAT_WIDTH, width,
      "Скільки різних хвороб і напрямів покриває пакет. Рахується за ОДК і діапазоном МКХ-10 з таблиці співставлення; кадри сюди не входять — це інша величина.") +
    anatAxisHtml("👥", "Команда", ANAT_TEAM, team,
      "Скільки РІЗНИХ фахівців треба зібрати, щоб виконувати пакет. Це не те саме, що клінічна ширина: паліативна допомога вузька за діагнозами, але потребує мультидисциплінарної команди.") +
    anatAxisHtml("🧗", "Обсяг вимог", ANAT_GATE, gate, gate.tip) +
    (role ? anatAxisHtml("🧩", "Роль у закладі", ANAT_ROLE, role,
      "Заклад із цим пакетом займається переважно ним — чи це один рядок у великій лікарні. Рахується за договорами: скільки ще пакетів ПМГ має той самий надавач.") : "");

  el("anatFootnote").textContent =
    "Осі навмисно не зводяться в один бал: вони незалежні одна від одної й від масштабу. " +
    "Вузький пакет буває найдовшим за переліком вимог (неонатальний скринінг — один напрям і 132 рядки вимог), " +
    "а великий за мережею — найкоротшим. Клінічна ширина й обсяг вимог беруться з тексту специфікації " +
    "та таблиці співставлення, роль у закладі — з чинних договорів.";
}

/* ═══════ МЕДІАННИЙ ДОГОВІР ПО ОБЛАСТЯХ ═══════
   Питання, заради якого блок існує: у цій області гроші пакета розсипані
   тонким шаром по багатьох закладах — чи зібрані в кількох центрах.
   Відповідь — медіанний договір області, поділений на медіанний по країні
   (той самий, що на плитці «Медіанний договір»).

   Чому медіана, а не «сума ÷ кількість»: одна обласна лікарня поряд із
   двадцятьма дрібними дає таке саме середнє, як двадцять один середній
   заклад, — тобто саме те, що ми хочемо розрізнити, середнє й ховає.
   Чому не «ЗОЗ на гривню»: у знаменнику бувають нулі (договір є, оплат
   немає), і показник вибухає.

   Шкала логарифмічна: ×2 і ×0,5 однаково далеко від центру, край смуги —
   ×4. Читати як масштаб типового надавача, а не як якість: дрібний договір
   буває і від розмазаної мережі, і від того, що область тільки почала
   працювати за пакетом.
   ────────────────────────────── */
const SCALE_EDGE = 2;      // log2-межа смуги: 2 → край дорівнює ×4 і ×0,25
const SCALE_THIN = 3;      // менше стількох закладів з оплатами — медіана умовна

function fmtScaleIndex(idx) {
  // ×0,05 не можна округляти до ×0,1 — це вже інший порядок величини
  const digits = idx >= 10 ? 0 : (idx < 0.1 ? 2 : 1);
  return "×" + idx.toFixed(digits).replace(".", ",");
}

function renderScaleCard(oblMap, nationalMedian, pick) {
  const card = el("scaleCard");
  if (!card) return;

  const rows = Object.entries(oblMap)
    .filter(([o, d]) => o && d.sums.length)
    .map(([o, d]) => ({ obl: o, n: d.count, paid: d.sums.length, med: medianOf(d.sums) }))
    .sort((a, b) => a.med - b.med);

  // Немає сум у вивантажці або порівнювати нема з чим — картки просто немає
  if (!nationalMedian || rows.length < 2) { card.style.display = "none"; return; }
  card.style.display = "";

  let thin = 0;
  const list = rows.map(r => {
    const idx = r.med / nationalMedian;
    const t = Math.max(-1, Math.min(1, Math.log2(idx) / SCALE_EDGE));
    const isThin = r.paid < SCALE_THIN;
    if (isThin) thin++;
    const tip = `${oblastDisplay(r.obl)} — ${r.n} ЗОЗ, медіанний договір ` +
      `${formatMoneyShort(r.med)}, ${fmtScaleIndex(idx)} від медіани країни` +
      (isThin ? `. Закладів з оплатами лише ${r.paid} — медіана умовна` : "");
    return `
      <button type="button" class="sc-row${isThin ? " thin" : ""}" data-oblast="${escapeHtml(r.obl)}"
              title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">
        <span class="sc-name">${escapeHtml(oblastDisplay(r.obl))}</span>
        <span class="sc-track"><i class="sc-bar sc-${t < 0 ? "lo" : "hi"}"
              style="width:${(Math.abs(t) * 50).toFixed(1)}%"></i></span>
        <span class="sc-val">${fmtScaleIndex(idx)}</span>
      </button>`;
  }).join("");

  const body = el("scaleBody");
  body.innerHTML =
    `<div class="sc-head">Медіана країни — <b>${escapeHtml(formatMoneyShort(nationalMedian))}</b> на заклад</div>` +
    `<div class="sc-legend"><span class="sc-legend-track">` +
      `<i>← дрібніші</i><i>медіана</i><i>більші →</i></span></div>` +
    `<div class="sc-list">${list}</div>` +
    (thin ? `<div class="sc-foot">Сірим — області, де закладів з оплатами менше трьох: медіана там умовна.</div>` : "");

  // Смуга прокрутки з'їдає ширину рядків, а легенда лежить поза переліком:
  // без цієї поправки підписи осі стоять на 15 px правіше за самі смуги
  const listEl = body.querySelector(".sc-list");
  body.style.setProperty("--sc-sbw", (listEl.offsetWidth - listEl.clientWidth) + "px");

  body.querySelectorAll(".sc-row").forEach(row => {
    row.addEventListener("click", () => pick(row.dataset.oblast));
  });
}

// Hospitals List Filters & Sort
/* ══════════════════ ПЕРЕТИН МЕРЕЖ ══════════════════
   Питання, заради якого блок існує: скільки закладів пакета А мають ще й
   пакет Б. Рахується на рівні НАДАВАЧА (ЄДРПОУ), а не договору: у вивантажці
   один надавач може мати кілька договорів, і його пакети треба обʼєднати,
   інакше «має пакет 9» загубиться, якщо 9-й лежить в іншому договорі.
   ─────────────────────────────────────────────────── */

/** ЄДРПОУ → Set пакетів надавача; номер пакета → Set ЄДРПОУ; і пакетний склад
 *  кожного ДОГОВОРУ окремо. Рахується раз.
 *
 *  Дворівневість принципова: пакет 1 (ПМД) завжди йде окремим договором, тому
 *  перетин «35 і 1» на рівні юрособи = 205, а в межах одного договору = 0.
 *  Показувати перше число без розбивки — вводити в оману тих, хто звик
 *  рахувати договорами (виміряно 24.08.2026). */
function getProviderIndex() {
  if (passportState._provIdx) return passportState._provIdx;
  const byProvider = new Map();
  const byPackage = new Map();
  const contractRows = [];   // { e, set } — пакети одного договору
  passportState.contractsData.contracts.forEach(c => {
    const pk = c.pkey || c.edrpou;   // у ФОП edrpou — літерал «ФОП», ключ у pkey
    let set = byProvider.get(pk);
    if (!set) byProvider.set(pk, (set = new Set()));
    const own = new Set();
    c.packages.forEach(p => {
      set.add(p.package_num);
      own.add(p.package_num);
      let list = byPackage.get(p.package_num);
      if (!list) byPackage.set(p.package_num, (list = new Set()));
      list.add(pk);
    });
    contractRows.push({ e: pk, set: own });
  });
  passportState._provIdx = { byProvider, byPackage, contractRows };
  return passportState._provIdx;
}

/** Назва пакета: спершу з паспортів, потім з метадати вивантажки. */
function pkgTitle(num) {
  const p = passportState.packages.find(x => x.number === num);
  if (p) return p.title;
  const m = passportState.contractsData.package_metadata[num];
  return (m && m.package_name) || "Напрям без назви";
}

/** Пакет із постанови 1808 має паспорт; решта — реімбурсація або пілот. */
function pkgKind(num) {
  if (passportState.packages.some(x => x.number === num)) return null;
  const m = passportState.contractsData.package_metadata[num] || {};
  return /реімбурс/i.test(`${m.help_type || ""}${m.direction || ""}`) ? "реімб." : "пілот";
}

const OVERLAP_COLORS = ["#4a8fc7", "#54ad84", "#f0a03c", "#8b6cc7", "#c75c8f", "#e0532f", "#2f6b9e"];
const OVERLAP_TOP = 12;

/** Українське узгодження числівника: 1 заклад, 2 заклади, 5 закладів. */
function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  if (a >= 11 && a <= 14) return many;
  const b = a % 10;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
const zakladiv = (n) => plural(n, "заклад", "заклади", "закладів");

/** Перетини поточного пакета з усіма іншими, від найбільшого. */
function getOverlaps() {
  const pkg = passportState.selectedPackage;
  const { byPackage, contractRows } = getProviderIndex();
  const mine = byPackage.get(pkg.number) || new Set();

  // скільки ЄДРПОУ мають наш пакет і пакет num В ОДНОМУ договорі
  const sameByPkg = new Map();
  contractRows.forEach(r => {
    if (!r.set.has(pkg.number)) return;
    r.set.forEach(num => {
      if (num === pkg.number) return;
      let s = sameByPkg.get(num);
      if (!s) sameByPkg.set(num, (s = new Set()));
      s.add(r.e);
    });
  });

  const rows = [];
  byPackage.forEach((set, num) => {
    if (num === pkg.number) return;
    let n = 0;
    // йдемо меншою множиною — на 6 287 надавачах це помітно дешевше
    const [small, big] = mine.size <= set.size ? [mine, set] : [set, mine];
    small.forEach(e => { if (big.has(e)) n++; });
    if (!n) return;
    rows.push({
      num,
      title: pkgTitle(num),
      kind: pkgKind(num),
      n,
      same: (sameByPkg.get(num) || new Set()).size,       // з них — в одному договорі
      shareMine: mine.size ? (n / mine.size) * 100 : 0,   // частка НАШОЇ мережі
      shareTheirs: set.size ? (n / set.size) * 100 : 0,   // частка мережі того пакета
      theirTotal: set.size,
    });
  });
  rows.sort((a, b) => b.n - a.n);
  return { mine, rows };
}

/**
 * Розклад надавачів нашого пакета за комбінаціями обраних пакетів.
 * Бітова маска: біт i = «має pick[i]». Маска 0 — «лише наш пакет».
 */
function comboBuckets(mine, picks) {
  const { byProvider } = getProviderIndex();
  const buckets = new Array(1 << picks.length).fill(0);
  mine.forEach(e => {
    const own = byProvider.get(e);
    let mask = 0;
    picks.forEach((num, i) => { if (own.has(num)) mask |= (1 << i); });
    buckets[mask]++;
  });
  return buckets;
}

function comboLabel(mask, picks, ownNum) {
  const has = picks.filter((_, i) => mask & (1 << i));
  if (!has.length) return `лише пакет ${ownNum}`;
  return `${ownNum} + ${has.join(" + ")}`;
}

function renderOverlap() {
  const pkg = passportState.selectedPackage;
  const { mine, rows } = getOverlaps();
  const picks = passportState.overlapPicked.filter(n => n !== pkg.number);

  el("overlapSub").innerHTML =
    `Договір за пакетом ${escapeHtml(pkg.number)} мають <strong>${mine.size.toLocaleString("uk-UA")}</strong> ${zakladiv(mine.size)}. ` +
    `Нижче — які ще пакети є в цих самих закладах. Заклади рахуються за ЄДРПОУ, ` +
    `тому надавач із кількома договорами враховується один раз.`;

  // ── випадний список для додавання ──
  const add = el("overlapAdd");
  add.innerHTML = `<option value="">+ додати пакет…</option>` +
    rows.filter(r => !picks.includes(r.num))
      .map(r => `<option value="${escapeHtml(r.num)}">Пакет ${escapeHtml(r.num)} · ${escapeHtml(r.title)}</option>`)
      .join("");
  add.disabled = picks.length >= 3;

  // ── обрані чипи ──
  el("overlapPicked").innerHTML = picks.length
    ? picks.map((num, i) => `
        <button type="button" class="oc-chip" data-drop="${escapeHtml(num)}"
                style="--oc:${OVERLAP_COLORS[i % OVERLAP_COLORS.length]}"
                title="Прибрати пакет ${escapeHtml(num)} з порівняння">
          Пакет ${escapeHtml(num)}<span aria-hidden="true">✕</span>
        </button>`).join("")
    : `<span class="oc-empty">не обрано жодного</span>`;

  if (!picks.length) {
    const top = rows[0];
    el("overlapAnswer").innerHTML = top
      ? `<span class="oc-hint">Оберіть пакет — і побачите, скільки закладів пакета ${escapeHtml(pkg.number)} мають його теж.
         Найбільший перетин зараз — пакет ${escapeHtml(top.num)}: ${top.n.toLocaleString("uk-UA")} ${zakladiv(top.n)} (${pctUk(top.shareMine)}).</span>`
      : `<span class="oc-hint">Заклади цього пакета не мають договорів за іншими пакетами.</span>`;
    el("overlapBar").innerHTML = "";
    el("overlapLegend").innerHTML = "";
  } else {
    // ── пряма відповідь словами ──
    el("overlapAnswer").innerHTML = picks.map((num, i) => {
      const r = rows.find(x => x.num === num);
      const n = r ? r.n : 0;
      const same = r ? r.same : 0;
      const cross = n - same;
      // «в одному договорі / через окремий договір» — без цієї розбивки число
      // для пар із ПМД (завжди окремий договір) читається як помилка
      let split = "";
      if (n && cross > 0) {
        split = same === 0
          ? ` <em class="oc-split">Усі ${cross.toLocaleString("uk-UA")} — через окремий договір: в одному договорі ці пакети не поєднуються.</em>`
          : ` <em class="oc-split">З них в одному договорі — ${same.toLocaleString("uk-UA")}, через окремий договір — ${cross.toLocaleString("uk-UA")}.</em>`;
      }
      // головне робоче питання — ХТО НЕ МАЄ: із прямим виходом на поіменний перелік
      const miss = mine.size - n;
      const missLine = miss > 0
        ? `<span class="oc-missline"><strong>НЕ мають</strong> пакета ${escapeHtml(num)} —
             <strong>${miss.toLocaleString("uk-UA")}</strong> (${pctUk(miss / mine.size * 100)}).
             <button type="button" class="oc-missbtn" data-miss="${escapeHtml(num)}">показати ці заклади ↓</button></span>`
        : `<span class="oc-missline">Пакет ${escapeHtml(num)} мають усі заклади пакета ${escapeHtml(pkg.number)} без винятку.</span>`;
      return `<div class="oc-line">
        <span class="oc-dot" style="background:${OVERLAP_COLORS[i % OVERLAP_COLORS.length]}"></span>
        <span>З <strong>${mine.size.toLocaleString("uk-UA")}</strong> надавачів (ЄДРПОУ) пакета ${escapeHtml(pkg.number)}
        пакет <strong>${escapeHtml(num)}</strong> мають
        <strong>${n.toLocaleString("uk-UA")}</strong> — це ${pctUk(r ? r.shareMine : 0)} мережі пакета ${escapeHtml(pkg.number)}
        і ${pctUk(r ? r.shareTheirs : 0)} мережі пакета ${escapeHtml(num)}.${split}
        ${missLine}</span>
      </div>`;
    }).join("");

    // ── сегментована смуга за комбінаціями ──
    const buckets = comboBuckets(mine, picks);
    const order = buckets
      .map((n, mask) => ({ mask, n }))
      .filter(b => b.n > 0)
      // спершу найповніші комбінації, «лише наш» — останнім
      .sort((a, b) => popcount(b.mask) - popcount(a.mask) || b.n - a.n);

    el("overlapBar").innerHTML = order.map(b => {
      const pct = (b.n / mine.size) * 100;
      return `<button type="button" class="oc-seg" data-mask="${b.mask}"
                style="width:${pct.toFixed(2)}%;background:${comboColor(b.mask, picks)}"
                title="${escapeHtml(comboLabel(b.mask, picks, pkg.number))} — ${b.n.toLocaleString("uk-UA")} ${zakladiv(b.n)} (${pctUk(pct)})"></button>`;
    }).join("");

    el("overlapLegend").innerHTML = order.map(b => {
      const pct = (b.n / mine.size) * 100;
      return `<button type="button" class="oc-legrow" data-mask="${b.mask}">
        <span class="oc-dot" style="background:${comboColor(b.mask, picks)}"></span>
        <span class="oc-legname">${escapeHtml(comboLabel(b.mask, picks, pkg.number))}</span>
        <span class="oc-legval">${b.n.toLocaleString("uk-UA")} · ${pctUk(pct)}</span>
        <span class="oc-legcta">показати заклади ↓</span>
      </button>`;
    }).join("");
  }

  // ── рейтинг перетинів ──
  const q = (passportState.overlapSearch || "").trim().toLowerCase();
  const filtered = q
    ? rows.filter(r => r.num.includes(q) || r.title.toLowerCase().includes(q))
    : rows;
  const limit = passportState.overlapShowAll ? filtered.length : Math.min(OVERLAP_TOP, filtered.length);
  const shown = filtered.slice(0, limit);

  el("overlapRank").innerHTML = shown.length
    ? shown.map(r => `
      <div class="or-row${picks.includes(r.num) ? " is-picked" : ""}">
        <button type="button" class="or-main" data-pick="${escapeHtml(r.num)}"
                title="Додати пакет ${escapeHtml(r.num)} до порівняння">
          <span class="or-name">
            <b>Пакет ${escapeHtml(r.num)}</b>${r.kind ? `<em class="or-kind">${escapeHtml(r.kind)}</em>` : ""}
            <span class="or-title">${escapeHtml(r.title)}</span>
          </span>
          <span class="or-track"><span class="or-fill" style="width:${Math.max(r.shareMine, 0.8).toFixed(1)}%"></span></span>
          <span class="or-val">${r.n.toLocaleString("uk-UA")} <small>· ${pctUk(r.shareMine)}</small></span>
        </button>
        <span class="or-back" title="Ті самі ${r.n.toLocaleString("uk-UA")} ${zakladiv(r.n)} — це ${pctUk(r.shareTheirs)} мережі пакета ${escapeHtml(r.num)} (${r.theirTotal.toLocaleString("uk-UA")} ${zakladiv(r.theirTotal)})">
          ↩ ${pctUk(r.shareTheirs)}
        </span>${r.n - r.same > 0 ? `
        <span class="or-cross" title="${r.same === 0
          ? `Усі ${r.n.toLocaleString("uk-UA")} — через окремий договір тієї самої юрособи: в одному договорі пакети ${escapeHtml(pkg.number)} і ${escapeHtml(r.num)} не поєднуються`
          : `${(r.n - r.same).toLocaleString("uk-UA")} з ${r.n.toLocaleString("uk-UA")} — через окремий договір тієї самої юрособи (в одному договорі — ${r.same.toLocaleString("uk-UA")})`}">⧉ ${(r.n - r.same).toLocaleString("uk-UA")}</span>` : ""}
        <button type="button" class="or-miss" data-miss="${escapeHtml(r.num)}"
          title="${(mine.size - r.n).toLocaleString("uk-UA")} ${zakladiv(mine.size - r.n)} пакета ${escapeHtml(pkg.number)} НЕ ${mine.size - r.n === 1 ? "має" : "мають"} пакета ${escapeHtml(r.num)} — показати перелік">
          ∅ ${(mine.size - r.n).toLocaleString("uk-UA")}</button>
        <a class="or-open" href="index.html?package=${encodeURIComponent(r.num)}" title="Відкрити паспорт пакета ${escapeHtml(r.num)}">↗</a>
      </div>`).join("")
    : `<div class="no-results">За цим запитом пакетів немає</div>`;

  const more = el("overlapMore");
  if (filtered.length > OVERLAP_TOP) {
    more.hidden = false;
    more.textContent = passportState.overlapShowAll
      ? "Згорнути до 12"
      : `Показати всі ${filtered.length} пакетів`;
  } else {
    more.hidden = true;
  }

  const exportHint = el("overlapExportHint");
  if (exportHint) {
    exportHint.textContent = picks.length
      ? `аркуші: рейтинг перетинів + «Перетин» і «Без перетину» з пакет${picks.length === 1 ? "ом" : "ами"} ${picks.join(", ")}`
      : "аркуш: рейтинг перетинів; оберіть пакети вище — додадуться аркуші «Перетин» і «Без перетину»";
  }

  el("overlapFoot").textContent =
    `Надавач тут — юрособа за ЄДРПОУ: ТМО з кількома лікарнями рахується один раз, ФОП — окремо. ` +
    `Перетин враховує ВСІ договори юрособи; позначка «⧉» показує, скільки збігів існує лише через окремий ` +
    `договір (класика — ПМД: пакет 1 завжди йде окремим договором, тому в одному договорі з ` +
    `лікарняними пакетами він не трапляється ніколи). ` +
    `Смуга ділить мережу пакета ${pkg.number} на комбінації: надавач потрапляє рівно в один сегмент. ` +
    `У рейтингу основне число — частка мережі ЦЬОГО пакета, а «↩» — частка мережі того, з яким порівнюємо. ` +
    `⚠ Вивантажка не містить строків дії окремих пакетів: пакет, законтрактований на частину року, ` +
    `лишається в числах до кінця дії договору, тому проти звітності «чинних на дату» числа тут можуть бути більші.`;
}

/* ── Вивантаження блоку «Перетин мереж» в Excel ─────────────────────────────
   Завжди: аркуш «Рейтинг перетинів» (усі рядки, не топ-12).
   Якщо обрано пакети для порівняння: + аркуш «Перетин» (заклади поточного
   пакета, які мають хоча б один з обраних) і «Без перетину» (не мають
   жодного). Рахуємо на рівні ЄДРПОУ — так само, як увесь блок. */
function exportOverlapToExcel() {
  const pkg = passportState.selectedPackage;
  if (!pkg) return;

  const { byProvider } = getProviderIndex();
  const { mine, rows } = getOverlaps();
  const picks = passportState.overlapPicked.filter(n => n !== pkg.number);
  const cd = passportState.contractsData;
  const dateStr = new Date().toISOString().slice(0, 10);

  const wb = XLSX.utils.book_new();

  // ── 1. Рейтинг перетинів ──
  const srcNote =
    `Надавачів (ЄДРПОУ) з пакетом ${pkg.number}: ${mine.size}. ` +
    `Склад мережі — вивантажка від ${cd.source_date || "?"}` +
    (cd.sums_date && cd.sums_date !== cd.source_date ? `; суми договорів — від ${cd.sums_date} (для частини договорів відсутні)` : "") +
    `. Вивантажка не містить строків дії окремих пакетів.` +
    (passportState.zozVolumes && passportState.zozVolumes.period
      ? ` Надано послуг — фактичні обсяги ЕСОЗ за ${passportState.zozVolumes.period.from} — ${passportState.zozVolumes.period.to}; нуль означає, що договір є, а послуг за період немає.`
      : ``);
  const rankData = [
    [`Перетин мереж: пакет ${pkg.number} — ${pkg.title}`],
    [srcNote],
    [],
    ["Пакет", "Назва", "Тип", "Спільних закладів (ЄДРПОУ)", "З них в одному договорі",
     "Лише через окремий договір", `% мережі пакета ${pkg.number}`, "% мережі того пакета", "Закладів у того пакета"],
  ];
  rows.forEach(r => {
    rankData.push([r.num, r.title, r.kind || "ПМГ", r.n, r.same, r.n - r.same,
      Math.round(r.shareMine * 10) / 10, Math.round(r.shareTheirs * 10) / 10, r.theirTotal]);
  });
  const wsRank = XLSX.utils.aoa_to_sheet(rankData);
  wsRank["!cols"] = [{ wch: 8 }, { wch: 58 }, { wch: 8 }, { wch: 24 }, { wch: 22 }, { wch: 24 }, { wch: 20 }, { wch: 20 }, { wch: 20 }];
  XLSX.utils.book_append_sheet(wb, wsRank, "Рейтинг перетинів");

  // ── 2-3. Перетин / Без перетину — лише коли є з чим порівнювати ──
  if (picks.length) {
    // реквізити надавача: з першого договору, де є поточний пакет; суми — за
    // всіма договорами юрособи, окремо за кожним пакетом
    const info = new Map();
    cd.contracts.forEach(c => {
      // Ключ надавача — той самий, що в getProviderIndex: у ФОП ЄДРПОУ є
      // літерал «ФОП», однаковий у всіх 2 521 рядку. Пошук за c.edrpou не
      // знаходив жодного ФОП, і в звіт вони йшли порожніми рядками з нулем.
      const pk = c.pkey || c.edrpou;
      if (!mine.has(pk)) return;
      let rec = info.get(pk);
      if (!rec) info.set(pk, (rec = { edrpou: c.edrpou, name: "", oblast: "", settlement: "", network: "", ownership: "", sums: new Map() }));
      const hasCur = c.packages.some(x => x.package_num === pkg.number);
      if (hasCur && !rec.name) {
        rec.name = c.provider_name;
        rec.oblast = c.oblast;
        rec.settlement = c.settlement;
        rec.network = c.network_type || "Не входить в спроможну мережу";
        rec.ownership = c.ownership;
        // Ключ для обсягів: у ФОП він інший, ніж ЄДРПОУ рядка
        rec.volKey = window.ZozVolumes ? window.ZozVolumes.providerKey(c) : c.edrpou;
      }
      c.packages.forEach(x => {
        rec.sums.set(x.package_num, (rec.sums.get(x.package_num) || 0) + (x.sum || 0));
      });
    });

    const withPicks = [];
    const withoutPicks = [];
    mine.forEach(e => {
      const own = byProvider.get(e) || new Set();
      let mask = 0;
      picks.forEach((num, i) => { if (own.has(num)) mask |= (1 << i); });
      (mask ? withPicks : withoutPicks).push({ e, mask });
    });
    const bySum = (a, b) =>
      ((info.get(b.e)?.sums.get(pkg.number)) || 0) - ((info.get(a.e)?.sums.get(pkg.number)) || 0) ||
      String((info.get(a.e) || {}).name || "").localeCompare(String((info.get(b.e) || {}).name || ""), "uk");
    withPicks.sort(bySum);
    withoutPicks.sort(bySum);

    // Колонка «Надано послуг» з'являється лише тоді, коли обсяги справді
    // завантажились: порожня колонка в готовому файлі читалася б як «нуль»
    const zv = passportState.zozVolumes;
    const baseHead = ["ЄДРПОУ", "Назва надавача", "Область", "Населений пункт", "Мережа", "Власність",
      `Сума за пакетом ${pkg.number} (грн)`];
    if (zv) baseHead.push(`Надано послуг за пакетом ${pkg.number}`);
    const baseRow = (e) => {
      const r = info.get(e) || { sums: new Map() };
      // у колонці — реквізит із вивантажки (у ФОП це «ФОП»), а не внутрішній ключ
      const row = [r.edrpou || e, r.name || "", r.oblast || "", r.settlement || "", r.network || "", r.ownership || "",
        r.sums.get(pkg.number) || 0];
      if (zv) {
        const rec = zv.map.get(r.volKey || e);
        row.push(rec ? rec.s : 0);
      }
      return row;
    };

    // «Перетин»: + так/— і сума за кожним обраним пакетом + комбінація
    const headWith = baseHead.slice();
    picks.forEach(num => { headWith.push(`Пакет ${num}`, `Сума за пакетом ${num} (грн)`); });
    headWith.push("Комбінація");
    const withData = [
      [`Заклади пакета ${pkg.number}, які МАЮТЬ перетин із пакет${picks.length === 1 ? "ом" : "ами"} ${picks.join(", ")}: ${withPicks.length} з ${mine.size}`],
      [srcNote],
      [],
      headWith,
    ];
    withPicks.forEach(({ e, mask }) => {
      const row = baseRow(e);
      const rec = info.get(e) || { sums: new Map() };
      picks.forEach((num, i) => {
        const has = !!(mask & (1 << i));
        row.push(has ? "так" : "—", has ? (rec.sums.get(num) || 0) : "");
      });
      row.push(comboLabel(mask, picks, pkg.number));
      withData.push(row);
    });
    const wsWith = XLSX.utils.aoa_to_sheet(withData);
    wsWith["!cols"] = [{ wch: 12 }, { wch: 48 }, { wch: 18 }, { wch: 20 }, { wch: 24 }, { wch: 18 }, { wch: 22 }]
      .concat(zv ? [{ wch: 24 }] : [], picks.flatMap(() => [{ wch: 10 }, { wch: 22 }]), [{ wch: 22 }]);
    XLSX.utils.book_append_sheet(wb, wsWith, "Перетин");

    // «Без перетину»: базові колонки
    const withoutData = [
      [`Заклади пакета ${pkg.number} БЕЗ перетину з пакет${picks.length === 1 ? "ом" : "ами"} ${picks.join(", ")}: ${withoutPicks.length} з ${mine.size}`],
      [srcNote],
      [],
      baseHead,
    ];
    withoutPicks.forEach(({ e }) => withoutData.push(baseRow(e)));
    const wsWithout = XLSX.utils.aoa_to_sheet(withoutData);
    wsWithout["!cols"] = [{ wch: 12 }, { wch: 48 }, { wch: 18 }, { wch: 20 }, { wch: 24 }, { wch: 18 }, { wch: 22 }]
      .concat(zv ? [{ wch: 24 }] : []);
    XLSX.utils.book_append_sheet(wb, wsWithout, "Без перетину");
  }

  const suffix = picks.length ? `_vs_${picks.join("_")}` : "";
  XLSX.writeFile(wb, `peretyn_merezh_paket_${pkg.number}${suffix}_${dateStr}.xlsx`);
}

function popcount(n) {
  let c = 0;
  while (n) { c += n & 1; n >>= 1; }
  return c;
}

/** Колір комбінації: одиночні — свій колір пакета, змішані — темніший, «лише наш» — сірий. */
function comboColor(mask, picks) {
  // «лише наш пакет» — нейтральний сірий через токен, щоб темна тема не світилася
  if (!mask) return "var(--faint)";
  const idx = [];
  for (let i = 0; i < picks.length; i++) if (mask & (1 << i)) idx.push(i);
  if (idx.length === 1) return OVERLAP_COLORS[idx[0] % OVERLAP_COLORS.length];
  return OVERLAP_COLORS[(idx.reduce((a, b) => a + b, 0) + picks.length) % OVERLAP_COLORS.length];
}

/** «Хто НЕ має»: фільтр переліку ЗОЗ — має поточний пакет, не має num. */
function applyMissingFilter(num) {
  const pkg = passportState.selectedPackage;
  passportState.hospitalCombo = {
    req: [], excl: [num],
    label: `пакет ${pkg.number} БЕЗ пакета ${num}`,
  };
  passportState.hospitalCurrentPage = 1;
  renderComboFilterChip();
  renderHospitalsTable();
  const box = el("hospitalsCollapse");
  box.open = true;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Клік по сегменту/легенді → фільтр переліку ЗОЗ саме за цією комбінацією. */
function applyComboFilter(mask) {
  const pkg = passportState.selectedPackage;
  const picks = passportState.overlapPicked.filter(n => n !== pkg.number);
  const req = picks.filter((_, i) => mask & (1 << i));
  const excl = picks.filter((_, i) => !(mask & (1 << i)));
  passportState.hospitalCombo = { req, excl, label: comboLabel(mask, picks, pkg.number) };
  passportState.hospitalCurrentPage = 1;
  renderComboFilterChip();
  renderHospitalsTable();
  const box = el("hospitalsCollapse");
  box.open = true;
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderComboFilterChip() {
  const box = el("comboFilter");
  if (!box) return;
  const f = passportState.hospitalCombo;
  if (!f) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  box.innerHTML = `
    <span class="cf-label">${escapeHtml(f.chip || "Фільтр за пакетами:")}</span>
    <span class="cf-value">${escapeHtml(f.label)}</span>
    <button type="button" class="cf-clear" id="comboClear">скинути</button>`;
  el("comboClear").addEventListener("click", () => {
    passportState.hospitalCombo = null;
    passportState.hospitalCurrentPage = 1;
    renderComboFilterChip();
    renderHospitalsTable();
  });
}

/** Делеговані обробники блоку — вішаються один раз при старті. */
function wireOverlap() {
  const card = el("overlapCard");
  if (!card) return;

  card.addEventListener("click", (e) => {
    const miss = e.target.closest("[data-miss]");
    if (miss) {
      applyMissingFilter(miss.dataset.miss);
      return;
    }
    const drop = e.target.closest("[data-drop]");
    if (drop) {
      passportState.overlapPicked = passportState.overlapPicked.filter(n => n !== drop.dataset.drop);
      renderOverlap();
      return;
    }
    const pick = e.target.closest("[data-pick]");
    if (pick) {
      const num = pick.dataset.pick;
      const picks = passportState.overlapPicked;
      if (picks.includes(num)) passportState.overlapPicked = picks.filter(n => n !== num);
      else if (picks.length < 3) picks.push(num);
      renderOverlap();
      return;
    }
    const seg = e.target.closest("[data-mask]");
    if (seg) {
      applyComboFilter(Number(seg.dataset.mask));
    }
  });

  el("overlapAdd").addEventListener("change", (e) => {
    const num = e.target.value;
    if (num && passportState.overlapPicked.length < 3) passportState.overlapPicked.push(num);
    e.target.value = "";
    renderOverlap();
  });

  el("overlapSearch").addEventListener("input", (e) => {
    passportState.overlapSearch = e.target.value;
    passportState.overlapShowAll = false;
    renderOverlap();
  });

  el("overlapMore").addEventListener("click", () => {
    passportState.overlapShowAll = !passportState.overlapShowAll;
    renderOverlap();
  });

  const exp = el("overlapExport");
  if (exp) exp.addEventListener("click", exportOverlapToExcel);
}

function getFilteredHospitals() {
  const pkg = passportState.selectedPackage;
  if (!pkg) return [];

  const getPkgSum = (c) => {
    const pInfo = c.packages.find(p => p.package_num === pkg.number);
    return pInfo ? pInfo.sum : 0;
  };

  let list = passportState.contractsData.contracts.filter(c => 
    c.packages.some(p => p.package_num === pkg.number)
  );

  // Region Filter
  if (passportState.hospitalOblast) {
    list = list.filter(c => c.oblast === passportState.hospitalOblast);
  }

  // Фільтр за перетином пакетів: беремо пакети НАДАВАЧА (усі його договори),
  // а не пакети цього рядка — інакше заклад із двома договорами випав би
  const combo = passportState.hospitalCombo;
  if (combo) {
    const { byProvider } = getProviderIndex();
    list = list.filter(c => {
      // only — поіменний перелік надавачів (розгортка «Ядро бюджету»);
      // req/excl — умови за складом пакетів надавача.
      // Ключ той самий, що в getProviderIndex: у ФОП це pkey, бо ЄДРПОУ в них
      // літерал «ФОП». З c.edrpou кожен ФОП виглядав як «не має жодного
      // пакета» і випадав і з ядра, і з будь-якої req/excl-комбінації.
      const pk = c.pkey || c.edrpou;
      if (combo.only && !combo.only.has(pk)) return false;
      const own = byProvider.get(pk) || new Set();
      return combo.req.every(n => own.has(n)) && combo.excl.every(n => !own.has(n));
    });
  }

  // Text Filter
  if (passportState.hospitalSearch) {
    const q = passportState.hospitalSearch.toLowerCase().trim();
    list = list.filter(c => 
      c.provider_name.toLowerCase().includes(q) ||
      c.provider_name_full.toLowerCase().includes(q) ||
      c.edrpou.includes(q) ||
      c.settlement.toLowerCase().includes(q)
    );
  }

  // Sort
  list.sort((left, right) => {
    let a = left[passportState.hospitalSortField];
    let b = right[passportState.hospitalSortField];

    if (passportState.hospitalSortField === "sum") {
      a = getPkgSum(left);
      b = getPkgSum(right);
    } else if (passportState.hospitalSortField === "services") {
      // Заклади без даних (не авторизований) тримаємо внизу за будь-якого
      // напрямку сортування — інакше вони витісняли б змістовні рядки
      a = providerServices(left);
      b = providerServices(right);
      a = a === null ? -1 : a;
      b = b === null ? -1 : b;
    } else if (passportState.hospitalSortField === "name") {
      a = left.provider_name || "";
      b = right.provider_name || "";
    } else if (passportState.hospitalSortField === "network") {
      a = left.network_type || "";
      b = right.network_type || "";
    }

    if (typeof a === "string") {
      return passportState.hospitalSortDesc 
        ? b.localeCompare(a, "uk") 
        : a.localeCompare(b, "uk");
    } else {
      return passportState.hospitalSortDesc ? b - a : a - b;
    }
  });

  return list;
}

/* Клітинка «Послуг». Три різні стани, які не можна плутати:
   даних узагалі немає (не авторизований) — прочерк;
   заклад у вивантажці не зустрівся — «0» з поясненням;
   є число — показуємо його.
   Нуль тут змістовний: договір за пакетом є, а послуг за 7 місяців немає. */
function svcCellHtml(c) {
  const n = providerServices(c);
  if (n === null) {
    return `<span class="svc-na" title="Обсяги показуються авторизованим користувачам">—</span>`;
  }
  if (!n) {
    return `<span class="svc-zero" title="Договір за пакетом є, але у вивантажці послуг за цим закладом немає">0</span>`;
  }
  return `<strong>${n.toLocaleString("uk-UA")}</strong>`;
}

function renderHospitalsTable() {
  const list = getFilteredHospitals();
  const pkg = passportState.selectedPackage;
  const tbody = el("hospitalsTableBody");
  tbody.innerHTML = "";

  // Лічильник у схлопнутому заголовку має показувати те, що в таблиці. Раніше
  // він завжди тримав повну мережу пакета, і після кліку по регіону чи фільтра
  // за перетином підпис «653» стояв над двома десятками рядків.
  const cnt = el("hospitalsCount");
  if (cnt) {
    const total = passportState.contractsData.contracts
      .filter(c => c.packages.some(p => p.package_num === pkg.number)).length;
    cnt.textContent = list.length === total
      ? total.toLocaleString("uk-UA")
      : `${list.length.toLocaleString("uk-UA")} з ${total.toLocaleString("uk-UA")}`;
  }

  const getPkgSum = (c) => {
    const pInfo = c.packages.find(p => p.package_num === pkg.number);
    return pInfo ? pInfo.sum : 0;
  };

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="no-results">За цими умовами закладів не знайдено</td></tr>`;
    el("tablePagination").innerHTML = "";
    return;
  }

  // Paginated chunk
  const totalItems = list.length;
  const totalPages = Math.ceil(totalItems / passportState.hospitalPageSize);
  
  if (passportState.hospitalCurrentPage > totalPages) {
    passportState.hospitalCurrentPage = totalPages || 1;
  }

  const startIdx = (passportState.hospitalCurrentPage - 1) * passportState.hospitalPageSize;
  const endIdx = Math.min(startIdx + passportState.hospitalPageSize, totalItems);
  const pageItems = list.slice(startIdx, endIdx);

  pageItems.forEach(c => {
    const tr = document.createElement("tr");

    let netClass = "tag";
    if (c.network_type === "Надкластерний") netClass = "tag file";
    else if (c.network_type === "Кластерний") netClass = "tag";
    else if (c.network_type === "Загальний") netClass = "tag";

    const email = contactEmailOf(c);
    const contactsHtml = email.href
      ? `<a href="mailto:${escapeHtml(email.href)}" style="text-decoration:none;color:var(--accent-dark);font-weight:600;">${escapeHtml(email.href)}</a>`
      : `<span style="color:var(--muted)">${escapeHtml(email.text)}</span>`;

    tr.innerHTML = `
      <td><strong>${escapeHtml(c.edrpou)}</strong></td>
      <td title="${escapeHtml(c.provider_name_full || c.provider_name)}"><strong>${escapeHtml(c.provider_name)}</strong><br><small style="color:var(--muted)">📍 ${escapeHtml(c.settlement)}</small></td>
      <td>${escapeHtml(c.oblast)}</td>
      <td><span class="${netClass}">${escapeHtml(c.network_type || "Заклад")}</span></td>
      <td><span class="tag" style="background:#f1f5f9;color:#475569;">${escapeHtml(c.ownership)}</span></td>
      <td class="num-cell"><strong>${formatCurrency(getPkgSum(c))}</strong></td>
      <td class="num-cell svc-cell">${svcCellHtml(c)}</td>
      <td>${contactsHtml}</td>
    `;
    tbody.appendChild(tr);
  });

  // Render pagination controls
  renderTablePagination(totalItems, totalPages, startIdx + 1, endIdx);
}

/* Контакти ФОП (email) з 13.09.2026 — не в публічному файлі договорів, а в
   Supabase під RLS (provider-private.js). Для юросіб email лишається як був.
   Контакти ФОП вантажимо одним заходом, коли вони вперше знадобилися таблиці. */
function contactEmailOf(c) {
  const PPriv = window.ProviderPrivate;
  const fop = PPriv ? PPriv.isFop(c) : c.ownership === "ФОП";
  if (!fop) return c.email ? { href: c.email } : { text: "—" };
  const st = passportState.fopPrivate;
  if (!PPriv) return { text: "—" };
  if (!st) {
    passportState.fopPrivate = { status: "loading", map: new Map() };
    PPriv.loadAll().then((res) => { passportState.fopPrivate = res; renderHospitalsTable(); });
    return { text: "…" };
  }
  if (st.status === "loading") return { text: "…" };
  if (st.status !== "ok") return { text: PPriv.message(st.status) };
  const rec = st.map.get(c.pkey);
  return rec && rec.email ? { href: rec.email } : { text: "—" };
}

// вхід чи вихід без перезавантаження — контакти ФОП перечитуються наново
window.addEventListener("provider-private-reset", () => {
  passportState.fopPrivate = null;
  if (passportState.selectedPackage) renderHospitalsTable();
});

function renderTablePagination(totalItems, totalPages, fromItem, toItem) {
  const container = el("tablePagination");
  container.innerHTML = "";

  const infoSpan = document.createElement("span");
  infoSpan.className = "pagination-info";
  infoSpan.innerHTML = `Показано <strong>${fromItem}-${toItem}</strong> з <strong>${totalItems}</strong> закладів`;
  container.appendChild(infoSpan);

  const btnRow = document.createElement("div");
  btnRow.className = "pagination-btn-row";

  // Prev Button
  const prevBtn = document.createElement("button");
  prevBtn.type = "button";
  prevBtn.className = "page-btn";
  prevBtn.textContent = "«";
  prevBtn.disabled = passportState.hospitalCurrentPage === 1;
  prevBtn.addEventListener("click", () => {
    passportState.hospitalCurrentPage--;
    renderHospitalsTable();
  });
  btnRow.appendChild(prevBtn);

  // Quick page buttons
  const startPage = Math.max(1, passportState.hospitalCurrentPage - 2);
  const endPage = Math.min(totalPages, startPage + 4);

  for (let i = startPage; i <= endPage; i++) {
    const pBtn = document.createElement("button");
    pBtn.type = "button";
    pBtn.className = `page-btn ${i === passportState.hospitalCurrentPage ? 'active' : ''}`;
    pBtn.textContent = i;
    pBtn.addEventListener("click", () => {
      passportState.hospitalCurrentPage = i;
      renderHospitalsTable();
    });
    btnRow.appendChild(pBtn);
  }

  // Next Button
  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "page-btn";
  nextBtn.textContent = "»";
  nextBtn.disabled = passportState.hospitalCurrentPage === totalPages;
  nextBtn.addEventListener("click", () => {
    passportState.hospitalCurrentPage++;
    renderHospitalsTable();
  });
  btnRow.appendChild(nextBtn);

  container.appendChild(btnRow);
}

// ── Tab 2: Requirements (Specification Accordion) ────────────
const SECTION_LABELS = {
  "specification": "Що входить у пакет (специфікація)",
  "conditions": "Умови надання послуг",
  "grounds": "Підстави надання послуг",
  "organization": "Вимоги до організації надання послуг",
  "specialists": "Вимоги до спеціалістів",
  "equipment": "Вимоги до переліку обладнання",
  "other": "Інші вимоги закупівлі",
};

// Лічильник рендерів вимог: мітка для шару норм (див. decorateNorms).
let requirementsRenderSeq = 0;

function renderRequirements() {
  const pkg = passportState.selectedPackage;
  const container = el("specAccordion");
  container.innerHTML = "";
  container.dataset.renderToken = `${pkg && pkg.number}#${++requirementsRenderSeq}`;
  delete container.dataset.normsDone;

  if (!pkg.units || pkg.units.length === 0) {
    container.innerHTML = `<div class="no-results">Вимоги закупівлі відсутні або знаходяться в процесі обробки.</div>`;
    return;
  }

  // Вимоги наступного року — рядок спільного модуля pmg-next-year.js над специфікацією
  if (window.PMG_NEXT) {
    const nextBox = document.createElement("div");
    container.appendChild(nextBox);
    const token = container.dataset.renderToken;
    PMG_NEXT.load().then((data) => {
      if (container.dataset.renderToken === token) nextBox.innerHTML = PMG_NEXT.line(data, pkg.number);
    });
  }

  pkg.units.forEach((unit, uIdx) => {
    // Show unit header if there are multiple units in the package
    if (pkg.units.length > 1) {
      const uHead = document.createElement("h3");
      uHead.style.cssText = "font-size: 15px; font-weight: 800; color: var(--ink); margin: 24px 0 10px; border-bottom: 2px solid var(--line); padding-bottom: 8px;";
      uHead.textContent = unit.label || `Блок послуг ${uIdx + 1}`;
      container.appendChild(uHead);
    }

    unit.sections.forEach(section => {
      const group = document.createElement("details");
      group.className = "spec-group";
      // Auto open first section
      if (uIdx === 0 && section.key === "specification") {
        group.open = true;
      }

      const summary = document.createElement("summary");
      summary.innerHTML = `<span>${escapeHtml(SECTION_LABELS[section.key] || section.label)}</span>`;
      group.appendChild(summary);

      const contentDiv = document.createElement("div");
      contentDiv.className = "spec-group-content";

      if (section.source_heading) {
        const h = document.createElement("div");
        h.className = "spec-section-heading";
        h.textContent = section.source_heading;
        contentDiv.appendChild(h);
      }

      if (section.items && section.items.length > 0) {
        const listDiv = document.createElement("div");
        listDiv.className = "spec-items-list";

        // У блоках «Спеціалісти» й «Обладнання» назви ведуть на паспорт
        // довідника — характеристику ДКХП-78 або картку виробу
        // (координати дає spec-links.js).
        const linked = window.SpecLinks && window.SpecLinks.KINDS.includes(section.key)
          && window.SpecLinks.has(pkg.number, section.key);

        section.items.forEach((item, iIdx) => {
          const itemDiv = document.createElement("div");
          const level = Math.min(item.level || 0, 3);
          itemDiv.className = `spec-item level-${level}`;
          // координати пункту для шару нормативного підкріплення (norm-links.js);
          // відбиток тексту знімаємо тут, з чистого item.text — ДО SpecLinks,
          // який домальовує в DOM мітки кодів ЕСОЗ і ламає звірку по тексту
          itemDiv.dataset.sec = section.key;
          itemDiv.dataset.ord = String(iIdx + 1);
          if (window.NormLinks) itemDiv.dataset.nk = window.NormLinks.key(item.text);

          const marker = item.marker ? `<span class="spec-item-marker">${escapeHtml(item.marker)}</span>` : "";
          const body = linked
            ? window.SpecLinks.render(item.text, pkg.number, escapeHtml, section.key)
            : escapeHtml(item.text);
          itemDiv.innerHTML = `${marker}<span>${body}</span>`;
          listDiv.appendChild(itemDiv);
        });

        contentDiv.appendChild(listDiv);
      } else {
        contentDiv.innerHTML += `<p style="font-size: 13.5px; color: var(--muted); margin: 10px 0 0 0;">Окремі деталізовані пункти в цьому розділі відсутні.</p>`;
      }

      group.appendChild(contentDiv);
      container.appendChild(group);
    });
  });

  decorateNorms(pkg.number, container);
}

// ── Шар нормативного підкріплення ─────────────────────────────
// Дорисовує до кожного пункту рівень A/B/C/D і норму, на якій він стоїть.
// Працює після рендера: якщо даних для пакета немає, вкладка лишається як була.
//
// ⚠ Мітка «вже намальовано» — НЕ номер пакета, а номер рендера (renderToken).
// Номер пакета тут не годиться: `container.innerHTML = ""` стирає пункти, але
// не dataset самого контейнера, тож при повторному відкритті ТОГО САМОГО
// пакета мітка лишалася, шар мовчки не малювався, і людина бачила вимоги без
// значків A/B/C/D. Токен ставить renderRequirements на кожному рендері, тому:
//   * новий рендер → нова мітка → шар малюється знову;
//   * поки вантажилися дані, встиг перемалюватися інший пакет → токен уже
//     чужий, і ми не садимо на нову розмітку норми старого пакета.
async function decorateNorms(pkgNum, container) {
  if (!window.NormLinks) return;
  const token = container.dataset.renderToken || "";
  const data = await window.NormLinks.load(pkgNum);
  if (!data) return;
  if (container.dataset.renderToken !== token) return;
  if (container.dataset.normsDone === token) return;
  container.dataset.normsDone = token;

  const legend = document.createElement("div");
  legend.innerHTML = window.NormLinks.legend(data);
  container.prepend(legend.firstElementChild);

  let shown = 0, outside = 0, stale = 0;
  container.querySelectorAll(".spec-item[data-sec]").forEach(div => {
    const text = div.querySelector("span:last-child")?.textContent || "";
    const e = window.NormLinks.entry(data, div.dataset.sec, Number(div.dataset.ord), text, div.dataset.nk);
    if (!e) {
      const st = window.NormLinks.status(data, div.dataset.sec, Number(div.dataset.ord), text, div.dataset.nk);
      if (st === 'stale') stale++; else outside++;
      return;
    }
    div.insertAdjacentHTML("afterbegin", window.NormLinks.badge(e));
    div.insertAdjacentHTML("beforeend", window.NormLinks.panel(e));
    div.classList.add("has-norm");
    shown++;
  });
  if (stale) {
    console.warn(`NormLinks: пакет ${pkgNum} — прив'язано ${shown}, поза шкалою ${outside}, ` +
                 `ЗАСТАРІЛИХ ${stale} (текст пункту змінився після збірки — перезібрати ` +
                 `18_нормативне_підкріплення/build_final${pkgNum}.py).`);
  } else if (outside) {
    console.info(`NormLinks: пакет ${pkgNum} — прив'язано ${shown}, поза шкалою ${outside}.`);
  }
  // валідація прив'язок експертами (✓/✗ + пропозиції норм, Supabase)
  if (window.NormLinks.votes) window.NormLinks.votes.init(pkgNum, container);
}

// ── Tab 3: Tariffs (Resolution 1808) ──────────────────────────
function renderTariffs() {
  const pkg = passportState.selectedPackage;
  const container = el("tariffsContainer");
  container.innerHTML = "";

  if (!passportState.resolution) {
    container.innerHTML = `<div class="no-results">Постанова 1808 не завантажена або відсутня.</div>`;
    return;
  }

  // Find all parts/chapters/appendices where package_numbers contains pkg.number
  const matchedNodes = [];
  const allNodes = [
    ...(passportState.resolution.parts || []),
    ...(passportState.resolution.chapters || []),
    ...(passportState.resolution.appendices || [])
  ];

  allNodes.forEach(node => {
    if (node.package_numbers && node.package_numbers.includes(pkg.number)) {
      matchedNodes.push(node);
    }
  });

  if (matchedNodes.length === 0) {
    container.innerHTML = `<div class="no-results">Окремих тарифних норм та умов оплати для цього пакета в Постанові № 1808 не виявлено. Діють загальні умови оплати за Порядком.</div>`;
    return;
  }

  matchedNodes.forEach(node => {
    const card = document.createElement("div");
    card.className = "tariff-block";

    const labelKind = node.kind === "chapter" ? "Тарифна глава" : (node.kind === "appendix" ? "Додаток" : "Загальний розділ");
    const source = node.legal_document || "Порядок реалізації ПМГ";
    const pages = node.page_start === node.page_end ? `стор. ${node.page_start}` : `стор. ${node.page_start}-${node.page_end}`;

    const tagsHtml = (node.types || []).map(t => {
      const lbl = passportState.resolution.type_labels[t] || t;
      return `<span class="tag" style="margin-right:4px;">${escapeHtml(lbl)}</span>`;
    }).join("");

    let contentHtml = "";
    if (node.kind === "appendix" && node.id !== "appendix-3") {
      // Split and render tables or text for appendices
      const parsed = splitAppendixTable(node.text);
      if (parsed.rows && parsed.rows.length > 0) {
        contentHtml = `
          <p style="font-size: 13.5px; line-height: 1.5; color: var(--ink); margin-bottom: 12px;">${escapeHtml(parsed.intro)}</p>
          <div class="table-wrap">
            <table class="hospitals-table" style="font-size:12px;">
              <thead>
                <tr>
                  <th>Код ДСГ</th>
                  <th>Назва послуги / діагностичної групи</th>
                  <th>Коефіцієнт(и)</th>
                </tr>
              </thead>
              <tbody>
                ${parsed.rows.map(r => `
                  <tr>
                    <td><strong>${escapeHtml(r.code)}</strong></td>
                    <td>${escapeHtml(r.title)}</td>
                    <td style="font-weight:700;">${escapeHtml(r.coeffs.join(" | "))}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;
      } else {
        contentHtml = `<p style="font-size: 13.5px; line-height: 1.5; color: var(--ink); white-space: pre-wrap;">${escapeHtml(node.text)}</p>`;
      }
    } else {
      // Standard items list or full text
      if (node.items && node.items.length > 0) {
        contentHtml = node.items.map(item => {
          const marker = item.marker || `${item.number}.`;
          return `<div class="tariff-clause"><strong>${escapeHtml(marker)}</strong> ${escapeHtml(item.text)}</div>`;
        }).join("");
      } else {
        contentHtml = `<p style="font-size: 13.5px; line-height: 1.5; color: var(--ink); white-space: pre-wrap;">${escapeHtml(node.text)}</p>`;
      }
    }

    card.innerHTML = `
      <div class="tariff-block-header">
        <div>
          <h3>${escapeHtml(node.title)}</h3>
          <div style="margin-top:6px; display:flex; align-items:center;">
            <span class="tag file" style="margin-right:8px;">${escapeHtml(labelKind)}</span>
            ${tagsHtml}
          </div>
        </div>
        <div class="tariff-block-meta">
          <span>${escapeHtml(source)} · ${escapeHtml(pages)}</span>
        </div>
      </div>
      <div class="tariff-block-content">
        ${contentHtml}
      </div>
      <div class="tariff-actions">
        <a class="tariff-action-link" href="${passportState.resolution.document.source_href}#page=${node.page_start}" target="_blank">📄 PDF сторінка ${node.page_start}</a>
        <a class="tariff-action-link" href="${passportState.resolution.document.source_html_href}" target="_blank" style="margin-left:14px;">🌐 Офіційний веб-текст</a>
      </div>
    `;

    container.appendChild(card);
  });
}

// Appendix Table Parser helper (mirrors resolution.js logic)
function splitAppendixTable(text) {
  const codePattern = /\b[A-ZА-ЯІЇЄҐ][0-9]{2}[A-ZА-ЯІЇЄҐ]?(?:-\d{2})?\b/g;
  const headerIndex = text.search(/Діагностично-споріднені групи\s+Назва медичної послуги/i);
  const searchStart = headerIndex >= 0 ? headerIndex : 0;
  const tableText = text.slice(searchStart);
  const firstCode = tableText.search(codePattern);
  if (firstCode < 0) return { intro: text, rows: [] };

  const intro = text.slice(0, searchStart + firstCode).trim();
  const body = tableText.slice(firstCode);
  const matches = [...body.matchAll(codePattern)].filter((match) => /^[A-ZА-ЯІЇЄҐ]\d/.test(match[0]));
  const rows = matches.map((match, index) => {
    const next = matches[index + 1];
    const segment = body.slice(match.index + match[0].length, next ? next.index : body.length).trim();
    const coeffMatch = segment.match(/((?:\d+,\d+)(?:\s+\d+,\d+)*)\s*$/);
    const coeffs = coeffMatch ? coeffMatch[1].split(/\s+/) : [];
    const title = (coeffMatch ? segment.slice(0, coeffMatch.index) : segment).trim();
    return { code: match[0], title, coeffs };
  }).filter((row) => row.title || row.coeffs.length);
  return { intro, rows };
}

// ── Tab 4: Explanations (Clarifications) ──────────────────────
function renderExplanations() {
  const pkg = passportState.selectedPackage;
  const container = el("explanationsList");
  container.innerHTML = "";

  const { fresh, legacy: linkedDocs, count } = packageClarifications(pkg);

  if (count === 0) {
    container.innerHTML = `<div class="no-results">Пов'язаних листів-роз'яснень або додатків НСЗУ не виявлено.</div>`;
    return;
  }

  // Нова підсистема роз'яснень: той самий перелік, що й у навігаторі пакетів
  fresh.forEach(d => {
    const card = document.createElement("div");
    card.className = "explanation-card";
    const years = (d.applies_to_years || []).length ? `стосується ${d.applies_to_years.join(", ")} р.` : "";
    card.innerHTML = `
      <div class="explanation-card-header">
        <div class="explanation-badge-row">
          ${(d.topics || []).slice(0, 3).map(t => `<span class="tag" style="background:#eef6fc;color:#2f6b9e;">${escapeHtml(t)}</span>`).join("")}
        </div>
        <span class="exp-date">${escapeHtml(PMG_CLAR.requisites(d))}${years ? " · " + escapeHtml(years) : ""}</span>
      </div>
      <h3>${escapeHtml(d.title)}</h3>
      ${d.summary ? `<div class="explanation-excerpt">${escapeHtml(d.summary)}</div>` : ""}
      <div class="explanation-actions">
        <a class="exp-link primary" href="${PMG_CLAR.url(d)}">📄 Відкрити в «Роз'ясненнях»</a>
        ${d.url ? `<a class="exp-link" href="${escapeHtml(d.url)}" target="_blank" rel="noopener">🌐 Офіційне джерело НСЗУ</a>` : ""}
      </div>
    `;
    container.appendChild(card);
  });

  linkedDocs.forEach(doc => {
    const card = document.createElement("div");
    card.className = "explanation-card";

    const dateStr = doc.document_date_display || doc.year || "Не вказано";
    const numStr = doc.document_number ? `№ ${doc.document_number}` : "Без номера";
    const excerptText = doc.excerpt ? doc.excerpt.substring(0, 350) + "..." : "Текстовий фрагмент змісту відсутній.";

    // Download URL cleaner
    const localUrl = doc.local_path ? doc.local_path.replace(/^\.\.\//, "../") : "";

    card.innerHTML = `
      <div class="explanation-card-header">
        <div class="explanation-badge-row">
          <span class="tag file">${escapeHtml(doc.format)}</span>
          <span class="tag" style="background:#eef6fc;color:#2f6b9e;">${escapeHtml(doc.direction.replace(/-/g, " "))}</span>
        </div>
        <span class="exp-date">від ${escapeHtml(dateStr)} · ${escapeHtml(numStr)}</span>
      </div>
      <h3>${escapeHtml(doc.title)}</h3>
      <p style="font-size:13px; color:var(--muted); margin:-4px 0 10px 0; font-weight:600;">Назва у бібліотеці: ${escapeHtml(doc.name)}</p>
      <div class="explanation-excerpt">
        ${escapeHtml(excerptText)}
      </div>
      <div class="explanation-actions">
        ${localUrl ? `<a class="exp-link primary" href="${escapeHtml(localUrl)}" target="_blank">📥 Завантажити локально</a>` : ""}
        ${doc.source_url ? `<a class="exp-link" href="${escapeHtml(doc.source_url)}" target="_blank" rel="noopener">🌐 Офіційне джерело НСЗУ</a>` : ""}
      </div>
    `;

    container.appendChild(card);
  });
}

// ── Tab 5: Clinical Protocols (DEC) ───────────────────────────
const STAGE_EMOJIS = {
  "Діагностика / Скринінг": "🔍",
  "Хірургічне лікування": "🏥",
  "Спеціалізоване лікування": "💊",
  "Реабілітація": "⚡",
  "Паліативна допомога": "🕊️",
  "Профілактика / Первинна допомога": "🛡️",
  "Інше": "📂",
  "Не визначено": "📋"
};

const STAGE_ORDER = [
  "Діагностика / Скринінг",
  "Хірургічне лікування",
  "Спеціалізоване лікування",
  "Реабілітація",
  "Паліативна допомога",
  "Профілактика / Первинна допомога",
  "Інше",
  "Не визначено"
];

function renderDecDocuments() {
  const pkg = passportState.selectedPackage;
  const container = el("decContainer");
  container.innerHTML = "";

  const pkgLinks = passportState.decLinks[pkg.number] || {};
  const linkedCategories = getLinkedCategoriesForPackage(pkg.number);
  const decDocs = passportState.decDocuments.filter(doc => (doc.categories || [doc.category]).some((c) => linkedCategories.includes(c)));

  if (decDocs.length === 0) {
    container.innerHTML = `<div class="no-results">Пов'язаних галузевих стандартів чи клінічних протоколів МОЗ України для цього пакета не знайдено.</div>`;
    return;
  }

  // Group by stage
  const stagesMap = {};
  STAGE_ORDER.forEach(st => {
    stagesMap[st] = [];
  });

  decDocs.forEach(doc => {
    let stage = "Не визначено";
    let note = "";
    
    if (!Array.isArray(pkgLinks) && pkgLinks[doc.category]) {
      stage = pkgLinks[doc.category].stage || "Не визначено";
      note = pkgLinks[doc.category].note || "";
    }
    
    if (!stagesMap[stage]) {
      stagesMap[stage] = [];
    }
    stagesMap[stage].push({ doc, note });
  });

  // Render by stages
  STAGE_ORDER.forEach(stage => {
    const items = stagesMap[stage];
    if (!items || items.length === 0) return;

    const stageSection = document.createElement("div");
    stageSection.className = "dec-stage-section";
    stageSection.style.marginTop = "28px";
    stageSection.style.marginBottom = "20px";

    const emoji = STAGE_EMOJIS[stage] || "📋";
    
    const heading = document.createElement("h3");
    heading.className = "dec-stage-heading";
    heading.style.fontSize = "16px";
    heading.style.fontWeight = "800";
    heading.style.borderBottom = "2px solid var(--line, #dde6ee)";
    heading.style.paddingBottom = "8px";
    heading.style.color = "var(--accent-dark, #2f6b9e)";
    heading.style.marginBottom = "16px";
    heading.textContent = `${emoji} ${stage}`;
    stageSection.appendChild(heading);

    const cardsContainer = document.createElement("div");
    cardsContainer.className = "dec-container";
    cardsContainer.style.display = "flex";
    cardsContainer.style.flexDirection = "column";
    cardsContainer.style.gap = "14px";

    items.forEach(({ doc, note }) => {
      const card = document.createElement("div");
      card.className = "dec-card";

      const statusClass = doc.status.toLowerCase().startsWith("чинн") ? "active" : "inactive";

      let noteHtml = "";
      if (note) {
        noteHtml = `
          <div class="dec-expert-note" style="margin-top: 14px; padding: 10px 14px; background: var(--accent-soft, #eef6fc); border-left: 4px solid var(--accent, #4a8fc7); border-radius: 8px; font-size: 13px; color: var(--ink, #1f3347);">
            <strong>💡 Коментар експерта:</strong> ${escapeHtml(note)}
          </div>
        `;
      }

      card.innerHTML = `
        <div class="dec-card-header">
          <span class="dec-type-pill">${escapeHtml(doc.type)}</span>
          <span class="dec-status-pill ${statusClass}">${escapeHtml(doc.status)}</span>
        </div>
        <h3>${escapeHtml(doc.title)}</h3>
        <div class="dec-meta-row">
          <div class="dec-meta-item">Тематична категорія: <strong>${escapeHtml(doc.category)}</strong></div>
          ${doc.number ? `<div class="dec-meta-item">Реєстраційний №: <strong>${escapeHtml(doc.number)}</strong></div>` : ""}
          ${doc.published ? `<div class="dec-meta-item">Опубліковано: <strong>${escapeHtml(doc.published)}</strong></div>` : ""}
        </div>
        <div class="dec-actions">
          ${doc.document_url ? `<a class="exp-link primary" href="${escapeHtml(doc.document_url)}" target="_blank" rel="noopener">📄 Відкрити PDF наказ</a>` : ""}
          ${doc.category_url ? `<a class="exp-link" href="${escapeHtml(doc.category_url)}" target="_blank" rel="noopener">🌐 Категорія ДЕЦ МОЗ</a>` : ""}
        </div>
        ${noteHtml}
      `;
      cardsContainer.appendChild(card);
    });

    stageSection.appendChild(cardsContainer);
    container.appendChild(stageSection);
  });
}

// ── Setup Listeners ───────────────────────────────────────────
function setupListeners() {
  // Sidebar package search
  el("sidebarSearchInput").addEventListener("input", (e) => {
    renderSidebar(e.target.value);
  });

  // Згортання і поглиблення переліку надавачів
  wireTopProviders();

  // Tab switching
  document.querySelectorAll(".tab-link").forEach(btn => {
    btn.addEventListener("click", () => {
      const tabId = btn.dataset.tab;
      
      // Update tab active classes
      document.querySelectorAll(".tab-link").forEach(b => b.classList.toggle("active", b === btn));
      
      // Show tab content
      document.querySelectorAll(".tab-pane").forEach(pane => {
        pane.classList.toggle("active", pane.id === `tab-${tabId}`);
      });

      // Special handling or re-render if needed
      if (tabId === "analytics") {
        renderAnalytics();
        renderHospitalsTable();
      }
    });
  });

  // Hospital Table search & filter
  el("hospitalSearchInput").addEventListener("input", (e) => {
    passportState.hospitalSearch = e.target.value;
    passportState.hospitalCurrentPage = 1;
    renderHospitalsTable();
  });

  el("hospitalOblastFilter").addEventListener("change", (e) => {
    passportState.hospitalOblast = e.target.value;
    passportState.hospitalCurrentPage = 1;
    renderHospitalsTable();
  });

  // Sort Listeners
  document.querySelectorAll(".hospitals-table th.sortable").forEach(th => {
    th.addEventListener("click", () => {
      const field = th.dataset.sort;
      
      if (passportState.hospitalSortField === field) {
        passportState.hospitalSortDesc = !passportState.hospitalSortDesc;
      } else {
        passportState.hospitalSortField = field;
        passportState.hospitalSortDesc = true;
      }

      // Update active header classes
      document.querySelectorAll(".hospitals-table th.sortable").forEach(header => {
        header.classList.remove("active", "asc", "desc");
      });

      th.classList.add("active", passportState.hospitalSortDesc ? "desc" : "asc");
      passportState.hospitalCurrentPage = 1;
      renderHospitalsTable();
    });
  });

  // Excel export trigger
  el("btnExportExcel").addEventListener("click", exportPassportToExcel);
  initFocusPassport();
}

// «Лише паспорт» (16.12.2026, як «Лише колонки» в навігаторі пакетів): перелік пакетів
// і бейджі над назвою ховаються, паспорт — на всю ширину. Вибір запам'ятовується.
function initFocusPassport() {
  const btn = el("focusPassport");
  if (!btn) return;
  const KEY = "passport-focus";
  const apply = (on) => {
    document.body.classList.toggle("passport-focus", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.textContent = on ? "⤡ Показати перелік" : "⤢ Лише паспорт";
    btn.title = on ? "Повернути перелік пакетів ліворуч" : "Сховати перелік пакетів і бейджі — паспорт на всю ширину";
  };
  let on = false;
  try { on = localStorage.getItem(KEY) === "1"; } catch (e) {}
  apply(on);
  btn.addEventListener("click", () => {
    on = !on;
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) {}
    apply(on);
  });
}

// ── SheetJS Excel Multi-sheet Exporter ────────────────────────
function exportPassportToExcel() {
  const pkg = passportState.selectedPackage;
  if (!pkg) return;

  const dateStr = new Date().toISOString().slice(0, 10);
  const fileName = `pasport_paketa_${pkg.number}_${dateStr}.xlsx`;

  const wb = XLSX.utils.book_new();

  // 1. Overview Sheet (Паспорт)
  const meta = passportState.contractsData.package_metadata[pkg.number] || {};
  const pContracts = passportState.contractsData.contracts.filter(c => 
    c.packages.some(p => p.package_num === pkg.number)
  );
  
  const getPkgSum = (c) => {
    const pInfo = c.packages.find(p => p.package_num === pkg.number);
    return pInfo ? pInfo.sum : 0;
  };
  const totalSum = pContracts.reduce((sum, c) => sum + getPkgSum(c), 0);

  const overviewData = [
    ["ПАСПОРТ ПАКЕТА МЕДИЧНИХ ПОСЛУГ 2026"],
    [],
    ["Номер пакету", pkg.number],
    ["Назва пакету", pkg.title],
    ["Напрям медичної допомоги", meta.direction || "Не визначено"],
    ["Вид медичної допомоги", meta.help_type || "Не визначено"],
    ["Програма фінансування", meta.financing_program || "ПМГ"],
    [],
    ["ЗВЕДЕНІ МЕТРИКИ ДОГОВОРІВ ЗОЗ"],
    ["Загальний бюджет контрактування за пакетом", totalSum],
    ["Кількість законтрактованих медичних закладів (ЗОЗ)", pContracts.length],
    [],
    ["Секція", "Сума договорів (₴)", "Кількість закладів"],
  ];

  // Group by ownership for summary in sheet 1
  const ownSummary = {};
  pContracts.forEach(c => {
    const own = c.ownership || "Інші";
    if (!ownSummary[own]) ownSummary[own] = { count: 0, sum: 0 };
    ownSummary[own].count++;
    ownSummary[own].sum += getPkgSum(c);
  });
  Object.keys(ownSummary).forEach(own => {
    overviewData.push([own, ownSummary[own].sum, ownSummary[own].count]);
  });

  const wsOverview = XLSX.utils.aoa_to_sheet(overviewData);
  // Auto-width
  wsOverview['!cols'] = [{ wch: 45 }, { wch: 55 }, { wch: 20 }];
  // Cell sum formatting
  const colLetter = XLSX.utils.encode_col(1);
  
  // Format budget row (Row 9, 0-indexed)
  const budgetCellRef = colLetter + (9 + 1);
  if (wsOverview[budgetCellRef]) {
    wsOverview[budgetCellRef].t = 'n';
    wsOverview[budgetCellRef].z = '#,##0.00';
  }
  
  // Format ownership rows (starting from Row 13, 0-indexed)
  let rowIdx = 13;
  Object.keys(ownSummary).forEach(() => {
    const cellRef = colLetter + (rowIdx + 1);
    if (wsOverview[cellRef]) {
      wsOverview[cellRef].t = 'n';
      wsOverview[cellRef].z = '#,##0.00';
    }
    rowIdx++;
  });
  XLSX.utils.book_append_sheet(wb, wsOverview, "Паспорт");


  // 2. Specifications Sheet (Вимоги)
  const specData = [
    ["Розділ вимог", "Підрозділ / Заголовок", "Вимога (Пункт)", "Маркер", "Рівень"]
  ];
  pkg.units.forEach(unit => {
    unit.sections.forEach(section => {
      const secLabel = SECTION_LABELS[section.key] || section.label;
      if (section.items && section.items.length > 0) {
        section.items.forEach(item => {
          specData.push([
            secLabel,
            section.source_heading || "",
            item.text,
            item.marker || "",
            item.level || 0
          ]);
        });
      } else {
        specData.push([
          secLabel,
          section.source_heading || "",
          "Окремі деталізовані вимоги в даному розділі відсутні.",
          "",
          ""
        ]);
      }
    });
  });
  const wsSpec = XLSX.utils.aoa_to_sheet(specData);
  wsSpec['!cols'] = [{ wch: 30 }, { wch: 35 }, { wch: 70 }, { wch: 10 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, wsSpec, "Вимоги закупівлі");


  // 3. Resolution 1808 Sheet (Постанова)
  const tariffData = [
    ["Тип норми", "Назва статті / глави", "Пункт", "Зміст норми Постанови № 1808", "Сторінка в PDF"]
  ];
  
  const matchedNodes = [];
  const allNodes = [
    ...(passportState.resolution?.parts || []),
    ...(passportState.resolution?.chapters || []),
    ...(passportState.resolution?.appendices || [])
  ];
  allNodes.forEach(node => {
    if (node.package_numbers && node.package_numbers.includes(pkg.number)) {
      matchedNodes.push(node);
    }
  });

  matchedNodes.forEach(node => {
    const labelKind = node.kind === "chapter" ? "Тарифна глава" : (node.kind === "appendix" ? "Додаток" : "Загальний розділ");
    if (node.items && node.items.length > 0) {
      node.items.forEach(item => {
        tariffData.push([
          labelKind,
          node.title,
          item.marker || `${item.number}.`,
          item.text,
          item.page || node.page_start
        ]);
      });
    } else {
      tariffData.push([
        labelKind,
        node.title,
        "",
        node.text,
        node.page_start
      ]);
    }
  });
  const wsTariff = XLSX.utils.aoa_to_sheet(tariffData);
  wsTariff['!cols'] = [{ wch: 18 }, { wch: 35 }, { wch: 10 }, { wch: 80 }, { wch: 15 }];
  XLSX.utils.book_append_sheet(wb, wsTariff, "Постанова 1808");


  // 4. Explanations Sheet (Роз'яснення)
  const expData = [
    ["Дата документа", "Номер", "Назва документа", "Формат", "Напрям НСЗУ", "Посилання джерела", "Локальний файл"]
  ];
  const clar = packageClarifications(pkg);
  const linkedDocs = clar.legacy;
  clar.fresh.forEach(d => {
    expData.push([
      (d.date || "").split("-").reverse().join("."), d.number || "", d.title, d.extension || "",
      d.kind || "", d.url || "", ""
    ]);
  });

  linkedDocs.forEach(doc => {
    expData.push([
      doc.document_date_display || doc.year || "",
      doc.document_number || "",
      doc.title,
      doc.format,
      doc.direction.replace(/-/g, " "),
      doc.source_url || "",
      doc.local_path ? doc.local_path.replace(/^\.\.\//, "") : ""
    ]);
  });
  const wsExp = XLSX.utils.aoa_to_sheet(expData);
  wsExp['!cols'] = [{ wch: 16 }, { wch: 16 }, { wch: 55 }, { wch: 10 }, { wch: 25 }, { wch: 45 }, { wch: 45 }];
  XLSX.utils.book_append_sheet(wb, wsExp, "Роз'яснення НСЗУ");


  // 5. Zoz Contracts Sheet (Договори ЗОЗ)
  const zozData = [
    ["Код ЄДРПОУ", "Назва закладу (надавача)", "Повна назва ЗОЗ", "Область реєстрації", "Громада", "Населений пункт", "Форма власності", "Спроможна мережа", "Сума за цим пакетом (грн)", "Електронна пошта", "Юридична адреса"]
  ];
  pContracts.forEach(c => {
    zozData.push([
      c.edrpou,
      c.provider_name,
      c.provider_name_full,
      c.oblast,
      c.community,
      c.settlement,
      c.ownership,
      c.network_type || "Не входить в спроможну мережу",
      getPkgSum(c),
      (() => { const e = contactEmailOf(c); return e.href || (e.text === "—" || e.text === "…" ? "" : e.text); })(),
      c.reg_address || ""
    ]);
  });
  const wsZoz = XLSX.utils.aoa_to_sheet(zozData);
  
  // Columns width
  wsZoz['!cols'] = [
    { wch: 14 }, { wch: 35 }, { wch: 45 }, { wch: 20 }, { wch: 22 }, { wch: 20 },
    { wch: 20 }, { wch: 22 }, { wch: 24 }, { wch: 24 }, { wch: 45 }
  ];
  
  // Format numeric column (index 8)
  const sumColLetter = XLSX.utils.encode_col(8);
  for (let r = 1; r < zozData.length; r++) {
    const cellRef = sumColLetter + (r + 1);
    if (wsZoz[cellRef]) {
      wsZoz[cellRef].t = 'n';
      wsZoz[cellRef].z = '#,##0.00';
    }
  }
  XLSX.utils.book_append_sheet(wb, wsZoz, "Договори ЗОЗ");


  // 6. Clinical Protocols Sheet (Протоколи ДЕЦ)
  const decData = [
    ["Тематична категорія ДЕЦ", "Етап медичної допомоги", "Коментар експерта", "Вид стандарту", "Назва протоколу / документа", "Статус чинності", "Реєстраційний №", "Дата публікації", "Рік", "Посилання PDF"]
  ];
  const pkgLinks = passportState.decLinks[pkg.number] || {};
  const linkedCategories = getLinkedCategoriesForPackage(pkg.number);
  const decDocs = passportState.decDocuments.filter(doc => (doc.categories || [doc.category]).some((c) => linkedCategories.includes(c)));
  
  decDocs.forEach(doc => {
    let stage = "Не визначено";
    let note = "";
    if (!Array.isArray(pkgLinks) && pkgLinks[doc.category]) {
      stage = pkgLinks[doc.category].stage || "Не визначено";
      note = pkgLinks[doc.category].note || "";
    }
    
    decData.push([
      doc.category,
      stage,
      note,
      doc.type,
      doc.title,
      doc.status,
      doc.number || "",
      doc.published || "",
      doc.year || "",
      doc.document_url || ""
    ]);
  });
  const wsDec = XLSX.utils.aoa_to_sheet(decData);
  wsDec['!cols'] = [{ wch: 30 }, { wch: 25 }, { wch: 35 }, { wch: 18 }, { wch: 55 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 10 }, { wch: 45 }];
  XLSX.utils.book_append_sheet(wb, wsDec, "Стандарти ДЕЦ МОЗ");

  // 7-8. Фактичні обсяги і коди послуг — з вивантажки ЕСОЗ
  appendVolumeSheets(wb, pkg);

  // Write file
  XLSX.writeFile(wb, fileName);
}

/* Два аркуші звіту по аналізу пакета: основні показники фактичних обсягів і
   перелік кодів послуг. Якщо вивантажки за пакетом немає (реімбурсація,
   пілоти, пакети з оплатою глобальною ставкою) — аркуші просто не додаються,
   а не додаються порожніми: порожній аркуш у готовому файлі читається як
   «нуль послуг», що неправда. */
function appendVolumeSheets(wb, pkg) {
  if (!window.Volumes || !window.Volumes.data) return;
  const d = window.Volumes.data();
  if (!d || String(d.p) !== String(pkg.number)) return;
  const tg = window.Volumes.target();
  const it = window.Volumes.intensity(10000);
  const demo = window.Volumes.demo();
  const meta = window.Volumes.meta();
  const MON = ["січень", "лютий", "березень", "квітень", "травень", "червень",
               "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"];
  const dmy = (iso) => (iso && iso.length >= 10 && iso.indexOf("-") > 0)
    ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(0, 4) : (iso || "—");
  const monName = (m) => MON[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);
  const full = d.months.filter(m => d.partial.indexOf(m) === -1);
  const svc = full.reduce((a, m) => a + d.m[m][0], 0);
  const emz = full.reduce((a, m) => a + d.m[m][1], 0);

  // ── Аркуш «Фактичні обсяги» ──
  const rows = [
    [`АНАЛІЗ ПАКЕТА ${pkg.number} — ФАКТИЧНІ ОБСЯГИ`],
    [pkg.title],
    [`Джерело: вивантажка наданих послуг ЕСОЗ, зведена ${meta ? meta.generated : "—"}. ` +
     `Період: ${monName(full[0])} — ${monName(full[full.length - 1])} ` +
     `(${full.length} повних міс.).` +
     (d.partial.length ? ` Місяць ${d.partial.map(monName).join(", ")} — обрізаний хвіст вивантажки, у підсумки не входить.` : "")],
    [],
    ["ОСНОВНІ ПОКАЗНИКИ"],
    ["Надано послуг", svc],
    ["Медичних записів", emz],
    ["Медзаписів на одну послугу", svc ? Math.round(emz / svc * 100) / 100 : ""],
    ["Надавачів звітували", d.tot[2]],
    ["Позицій послуг у вивантажці", d.sv.length],
    ["Регіонів з обсягом", Object.keys(d.o).length],
  ];
  if (it) {
    rows.push(
      ["Послуг на 10 тис. розрахункової групи", Math.round(it.rate * 10) / 10],
      ["Розрахункова група", it.target],
      ["Населення розрахункової групи", it.den],
      ["Місце за інтенсивністю", `${it.rank} з ${it.total} пакетів ПМГ з обсягами`]);
  }
  rows.push([], ["ПОМІСЯЧНА ДИНАМІКА"], ["Місяць", "Послуг", "Медичних записів", "Примітка"]);
  d.months.forEach(m => rows.push([monName(m), d.m[m][0], d.m[m][1],
    d.partial.indexOf(m) !== -1 ? "обрізаний місяць, у підсумки не входить" : ""]));

  rows.push([], ["СТАТЬ І ВІКОВІ ГРУПИ"],
    ["Вікова група", "Чоловіки, послуг", "Жінки, послуг", "Разом", "У розрахунковій групі"]);
  const BL = { "y00-05": "0–5", "y06-17": "6–17", "y18-39": "18–39",
               "y40-64": "40–64", "y65+": "65+" };
  Object.keys(BL).forEach(b => {
    const m = (d.d["MALE|" + b] || [0])[0], f = (d.d["FEMALE|" + b] || [0])[0];
    if (!m && !f) return;
    const inTarget = tg && (tg.cells.indexOf("MALE|" + b) !== -1 || tg.cells.indexOf("FEMALE|" + b) !== -1);
    rows.push([BL[b], m, f, m + f, inTarget ? "так" : "ні"]);
  });

  rows.push([], ["ПО ОБЛАСТЯХ"],
    ["Область", "Послуг", "ЗОЗ", "Населення розрахункової групи", "На 10 тис.",
     "Довіра до знаменника", "Чому"]);
  const CONF = { high: "висока", mid: "середня", low: "низька" };
  Object.keys(d.o).sort((a, b) => d.o[b][0] - d.o[a][0]).forEach(o => {
    const den = tg ? tg.denOf(o) : 0;
    const rec = demo && demo.oblasts[o];
    rows.push([oblastDisplay(o), d.o[o][0], d.o[o][2], den || "",
      den ? Math.round(d.o[o][0] / den * 10000 * 10) / 10 : "",
      rec ? (CONF[rec.confidence] || "") : "", rec ? rec.confidence_why : ""]);
  });

  rows.push([], ["ЗАСТЕРЕЖЕННЯ"],
    ["Одиниця обліку — послуга, а не пацієнт: унікальних осіб у вивантажці немає, " +
     "тому показник «на 10 тис.» це інтенсивність, а не відсоток охоплення."],
    ["Область — місце надавача, а не проживання пацієнта. Для пакетів, що працюють " +
     "у кількох центрах на країну, обласний розріз не читається."],
    ["Знаменник — активні декларації ПМД" +
     (demo ? ` станом на ${dmy(demo.declarations_updated)}` : "") +
     ": офіційної чисельності населення після 01.01.2022 не існує. Довіра до " +
     "знаменника рахується з охоплення деклараціями та частки ВПО" +
     (demo && demo.idp_date ? ` (IOM DTM на ${dmy(demo.idp_date)})` : "") + "."]);

  const wsV = XLSX.utils.aoa_to_sheet(rows);
  wsV["!cols"] = [{ wch: 34 }, { wch: 16 }, { wch: 18 }, { wch: 24 }, { wch: 14 },
                  { wch: 20 }, { wch: 60 }];
  XLSX.utils.book_append_sheet(wb, wsV, "Фактичні обсяги");

  // ── Аркуш «Коди послуг» ──
  const tot = d.sv.reduce((a, x) => a + x.s, 0);
  const codes = [
    [`КОДИ ПОСЛУГ ПАКЕТА ${pkg.number}`],
    [`За ${full.length} повних міс. ${full[0].slice(0, 4)} року. Усього ${d.sv.length} позицій.`],
    [],
    ["Код послуги", "Назва послуги", "Послуг", "Медичних записів", "ЗОЗ", "Частка обсягу, %"],
  ];
  d.sv.forEach(x => codes.push([x.n, x.t, x.s, x.e, x.z,
    tot ? Math.round(x.s / tot * 1000) / 10 : 0]));
  const wsC = XLSX.utils.aoa_to_sheet(codes);
  wsC["!cols"] = [{ wch: 14 }, { wch: 78 }, { wch: 14 }, { wch: 18 }, { wch: 10 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, wsC, "Коди послуг");
}

// Start Initialization
document.addEventListener("DOMContentLoaded", init);
