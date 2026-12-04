const packageState = {
  data: null,
  explanations: [],
  resolution: null,
  decDocuments: [],
  decLoaded: false,
  decLinks: {},
  news: {},
  // «Регламентні документи» (regulatory/data/by_package.json) і роз'яснення з packages
  // (rozjasnennya/data/index.json) — додаткові шари, вантажаться після основних
  regulatory: null,
  clarifications: null,
  visible: [],
  selected: null,
  selectedUnit: null,
  selectedSection: null,
  tag: "",
  scope: "all",
};

const byId = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Підсвітка: query — рядок запиту як є; підсвічуємо кожне слово, яким справді шукали
// (після переписування: «карбамазепін» → «карбомазепін»). Порівняння — у нормалізованому
// тексті, що зберігає довжину рядка (PMG_SEARCH.text), тож позиції лягають на оригінал.
function highlight(value, query) {
  const raw = String(value || "");
  const terms = query ? searchTerms() : [];
  if (!terms.length) return escapeHtml(raw);
  const low = window.PMG_SEARCH ? PMG_SEARCH.text(raw) : raw.toLowerCase();
  const marks = [];
  for (const term of terms) {
    if (!term) continue;
    for (let at = low.indexOf(term); at >= 0; at = low.indexOf(term, at + term.length)) marks.push([at, at + term.length]);
  }
  if (!marks.length) return escapeHtml(raw);
  marks.sort((a, b) => a[0] - b[0]);
  let out = "", pos = 0;
  for (const [from, to] of marks) {
    if (from < pos) continue;
    out += escapeHtml(raw.slice(pos, from)) + "<mark>" + escapeHtml(raw.slice(from, to)) + "</mark>";
    pos = to;
  }
  return out + escapeHtml(raw.slice(pos));
}

function queryText() {
  return byId("packageSearch").value.trim().toLowerCase();
}

/* Пошук у пакетах — спільний модуль порталу (з 27.11.2026). Розділ шукає підрядком, як і раніше,
   але спершу запит проходить PMG_FIND.rewrite: інша форма слова, словник, не та розкладка,
   схоже написання. Так «карбамазепін» знаходить «карбомазепіну» (опечатка в самій специфікації),
   а «трансглутаміназа» — «трансглутамінази». Що саме змінено, сторінка каже під полем пошуку. */
const searchCache = { raw: null, terms: [], note: "" };
let packageVocab = null;

const norm = (s) => (window.PMG_SEARCH ? PMG_SEARCH.text(s) : String(s || "").toLowerCase()).replace(/\s+/g, " ");

function sectionText(section) {
  if (section._t === undefined) section._t = norm(`${section.source_heading} ${section.items.map(itemSearchText).join(" ")}`);
  return section._t;
}

function searchTerms() {
  const raw = queryText();
  if (searchCache.raw === raw) return searchCache.terms;
  searchCache.raw = raw;
  searchCache.note = "";
  const q = norm(raw).trim();
  if (!q) { searchCache.terms = []; return searchCache.terms; }
  const packages = packageState.data ? packageState.data.packages : [];
  const phraseFound = packages.some((pkg) => allSections(pkg).some(({ section }) => sectionText(section).includes(q)));
  if (phraseFound || !window.PMG_FIND || !packages.length) {
    searchCache.terms = phraseFound ? [q] : q.split(" ");
    return searchCache.terms;
  }
  if (!packageVocab) {
    packageVocab = PMG_FIND.vocabulary(packages.flatMap((pkg) => allSections(pkg).map(({ section }) => sectionText(section))));
  }
  const r = PMG_FIND.rewrite(raw, packageVocab, { scopes: ["", "equipment"] });
  searchCache.terms = r.query.split(" ").filter(Boolean);
  searchCache.note = r.note;
  return searchCache.terms;
}

function sectionMatches(section) {
  const terms = searchTerms();
  if (!terms.length) return true;
  const text = sectionText(section);
  return terms.every((term) => text.includes(term));
}

function renderSearchNote() {
  const box = byId("packageSearchNote");
  if (!box) return;
  const note = queryText() ? searchCache.note : "";
  box.hidden = !note;
  box.textContent = note ? `Шукаю інакше — ${note}` : "";
}

// Пошук «У назвах пакетів»: номер + назва (для пілотів — і коротка назва)
function packageTitleText(pkg) {
  const short = pkg.pilot ? pkg.pilot_meta?.short_title || "" : "";
  return `${pkg.number} ${pkg.title} ${short}`.toLowerCase();
}

// Абревіатури, що у «форматі листа» лишаються великими
const TITLE_ABBR = ["ВІЛ", "СНІД", "ЕСОЗ", "НСЗУ", "МКХ", "ШВЛ", "КТ", "МРТ"];

// Назва пакета для вставки в лист: перша літера велика, решта малі.
// Назви, що вже в мішаному регістрі (68, 70, 72, пілоти), не переписуємо.
function letterCaseTitle(raw) {
  const title = String(raw || "").replace(/\s+/g, " ").trim();
  if (!title) return "";
  if (title !== title.toUpperCase()) return title.charAt(0).toUpperCase() + title.slice(1);
  const lowered = title.toLowerCase().split(" ").map((word) => {
    const core = word.replace(/[^а-яіїєґa-z0-9]/gi, "");
    const abbr = TITLE_ABBR.find((a) => a.toLowerCase() === core);
    return abbr ? word.replace(core, abbr) : word;
  }).join(" ");
  return lowered.charAt(0).toUpperCase() + lowered.slice(1);
}

async function copyToClipboard(text) {
  try {
    // буфер обміну інколи чекає дозволу без кінця — тоді за 1,2 с беремо старий спосіб
    await Promise.race([navigator.clipboard.writeText(text),
      new Promise((_, no) => setTimeout(() => no(new Error("clipboard timeout")), 1200))]);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function itemText(item) {
  return typeof item === "string" ? item : item?.text || "";
}

function itemMarker(item) {
  return typeof item === "string" ? "" : item?.marker || "";
}

function itemLevel(item) {
  return typeof item === "string" ? 0 : Number(item?.level || 0);
}

function itemSearchText(item) {
  return `${itemMarker(item)} ${itemText(item)}`.trim();
}

function renderRequirementItem(item, query, link) {
  const marker = itemMarker(item);
  const level = Math.min(itemLevel(item), 5);
  const text = itemText(item);
  // Підсвітку пошуку віддаємо як форматер: інакше <mark> ліг би всередину
  // href і посилання на паспорт розсипалося б.
  // Додаток 3 пакета 9: код спостереження LOINC окремим рядком → паспорт коду в довіднику LOINC
  const loinc = /^\d{1,7}-\d$/.test(text.trim());
  const body = loinc
    ? `<a class="loinc-link" href="../classifiers/loinc.html?code=${encodeURIComponent(text.trim())}" title="Паспорт коду в довіднику LOINC">${highlight(text, query)}</a>`
    : link
    ? window.SpecLinks.render(text, link.pkg, (chunk) => highlight(chunk, query), link.kind)
    : highlight(text, query);
  return `<div class="requirement-item level-${level}">
    <span class="requirement-marker">${escapeHtml(marker)}</span>
    <span class="requirement-text">${body}</span>
  </div>`;
}

// Що лінкувати в цьому розділі — {pkg, kind} або null.
// Пілоти нумеруються власним рядом НСЗУ, який перетинається з нумерацією
// постанови 1808, тож карту вимог до них не прикладаємо.
function sectionLinks(pkg, section) {
  if (!pkg || pkg.pilot || !section || !window.SpecLinks) return null;
  const kind = section.key;
  if (!window.SpecLinks.KINDS.includes(kind)) return null;
  return window.SpecLinks.has(pkg.number, kind) ? { pkg: pkg.number, kind } : null;
}

function allSections(pkg) {
  return pkg.units.flatMap((unit) => unit.sections.map((section) => ({ unit, section })));
}

// Назва пакета теж шукається в режимі «Скрізь» (раніше — через pkg.search_text, де вона є)
function sectionMatchesTitle(pkg) {
  const terms = searchTerms();
  const title = norm(packageTitleText(pkg));
  return terms.length > 0 && terms.every((term) => title.includes(term));
}

function firstMatch(pkg, query) {
  if (!query) return allSections(pkg)[0];
  return allSections(pkg).find(({ section }) => sectionMatches(section)) || allSections(pkg)[0];
}

const pkgKey = (pkg) => (pkg ? pkg.key || pkg.number : "");

function updateUrl() {
  const params = new URLSearchParams();
  if (packageState.selected) params.set("package", pkgKey(packageState.selected));
  if (packageState.selectedSection) params.set("section", packageState.selectedSection.key);
  if (packageState.selectedUnit && packageState.selected.units.length > 1) params.set("unit", packageState.selectedUnit.id);
  if (packageState.scope === "title") params.set("scope", "title");
  const query = queryText();
  if (query) params.set("q", query);
  history.replaceState(null, "", `${location.pathname}?${params}`);
  updateReportLink(query);
}

function updateReportLink(query = queryText()) {
  const link = byId("packageReportLink");
  if (!link) return;
  if (!query) {
    link.href = "report.html";
    return;
  }
  const params = new URLSearchParams({ q: query });
  if (packageState.tag) params.set("tag", packageState.tag);
  link.href = `report.html?${params}`;
}

function renderStats() {
  const sectionCount = packageState.data.packages.reduce((total, pkg) =>
    total + pkg.units.reduce((count, unit) => count + unit.sections.length, 0), 0);
  byId("packageStats").innerHTML = [
    [packageState.data.package_count, "пакетів ПМГ"],
    ...(packageState.pilotCount ? [[packageState.pilotCount, "пілотних проєктів"]] : []),
    [sectionCount, "розділів"],
    ["2026", "рік ПМГ"],
  ].map(([value, label]) => `<div class="stat"><strong>${value}</strong><span>${label}</span></div>`).join("");
}

function renderTags() {
  const tags = [...new Set(packageState.data.packages.flatMap((pkg) => pkg.tags))];
  byId("tagFilters").innerHTML = tags.map((tag) =>
    `<button class="filter-chip ${packageState.tag === tag ? "active" : ""}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
  ).join("");
  byId("tagFilters").querySelectorAll("[data-tag]").forEach((button) => {
    button.addEventListener("click", () => {
      packageState.tag = packageState.tag === button.dataset.tag ? "" : button.dataset.tag;
      applyPackageFilters();
    });
  });
}

function applyPackageFilters() {
  const query = queryText();
  const titleOnly = packageState.scope === "title";
  packageState.visible = packageState.data.packages.filter((pkg) =>
    (!query || (titleOnly ? packageTitleText(pkg).includes(query)
      : sectionMatchesTitle(pkg) || allSections(pkg).some(({ section }) => sectionMatches(section)))) &&
    (!packageState.tag || pkg.tags.includes(packageState.tag))
  );
  renderSearchNote();
  byId("packageCount").textContent = `Знайдено: ${packageState.visible.length} з ${packageState.data.packages.length}`;
  if (!packageState.visible.some((pkg) => pkgKey(pkg) === pkgKey(packageState.selected))) {
    selectPackage(packageState.visible[0] || null);
  } else if (query && !titleOnly) {
    const match = firstMatch(packageState.selected, query);
    packageState.selectedUnit = match.unit;
    packageState.selectedSection = match.section;
  }
  renderTags();
  renderCards();
  renderOutline();
  renderReader();
  updateUrl();
  scrollToFirstMark();
}

// У довгому розділі (Додаток 1 пакета 9 — 508 рядків) знайдений рядок лишався б далеко внизу.
// Прокручуємо до першого збігу, коли людина перестала набирати.
let markTimer = 0;
function scrollToFirstMark() {
  clearTimeout(markTimer);
  if (!queryText()) return;
  markTimer = setTimeout(() => {
    const mark = byId("packageReader").querySelector(".requirement-list mark");
    if (!mark) return;
    const r = mark.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) mark.scrollIntoView({ block: "center" });
  }, 700);
}

function renderCards() {
  const query = queryText();
  // У режимі «У назвах пакетів» збіг у тексті розділів не шукаємо —
  // підсвічуємо сам збіг у назві картки
  const showSectionMatch = packageState.scope !== "title";
  byId("packageCards").innerHTML = packageState.visible.map((pkg) => {
    const match = showSectionMatch ? firstMatch(pkg, query) : null;
    const matchLabel = query && showSectionMatch && match ? `<span class="match-label">Збіг: ${escapeHtml(match.section.label)}</span>` : "";
    return `<button class="package-card ${pkgKey(pkg) === pkgKey(packageState.selected) ? "active" : ""}${pkg.pilot ? " pilot-card" : ""}" data-package="${pkgKey(pkg)}"${pkg.pilot ? ' data-pilot="1"' : ""}>
      <span class="package-number${pkg.pilot ? " pilot-number" : ""}">${pkg.number}</span>
      <span><strong>${highlight(pkg.title, query)}</strong>${pkg.pilot ? '<span class="pilot-flag">🧪 пілотний проєкт · поза постановою 1808</span>' : ""}${matchLabel}</span>
    </button>`;
  }).join("") || '<div class="no-results">За цим запитом пакетів не знайдено.</div>';
  byId("packageCards").querySelectorAll("[data-package]").forEach((card) => {
    card.addEventListener("click", () => {
      selectPackage(packageState.data.packages.find((pkg) => pkgKey(pkg) === card.dataset.package));
      if (window.innerWidth <= 820) {
        byId("packageOutline").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

/* Пов'язані документи пакета — окремі пункти середньої колонки зі своїм вікном у читалці
   (рішення власника 04.12.2026: «винеси … окремими пунктами зі своїми віконцями»). До того
   стандарти ДЕЦ і роз'яснення дописувались під кожен розділ специфікації. */
const LINKED_SECTIONS = [
  { key: "_reg", label: "Регламентні документи", virtual: true, items: [] },
  { key: "_dec", label: "Клінічні стандарти та настанови", virtual: true, items: [] },
  { key: "_rel", label: "Пов'язані роз'яснення", virtual: true, items: [] },
];
const linkedSection = (key) => LINKED_SECTIONS.find((s) => s.key === key) || null;

function selectPackage(pkg, sectionKey = "", unitId = "") {
  packageState.selected = pkg;
  if (pkg && !pkg.pilot && linkedSection(sectionKey)) {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = linkedSection(sectionKey);
  } else if (!pkg) {
    packageState.selectedUnit = null;
    packageState.selectedSection = null;
  } else {
    const match = firstMatch(pkg, packageState.scope === "title" ? "" : queryText());
    packageState.selectedUnit = pkg.units.find((unit) => unit.id === unitId) || match.unit;
    packageState.selectedSection = packageState.selectedUnit.sections.find((section) => section.key === sectionKey) || match.section;
  }
  renderCards();
  renderOutline();
  renderReader();
  updateUrl();
}

function renderOutline() {
  const container = byId("packageOutline");
  const pkg = packageState.selected;
  if (!pkg) {
    container.innerHTML = '<div class="empty-state"><h2>Пакет не обрано</h2><p>Уточніть пошук або очистіть фільтр.</p></div>';
    return;
  }
  const units = pkg.units.map((unit) => `
    ${pkg.units.length > 1 ? `<div class="unit-heading">${escapeHtml(unit.label)}</div>` : ""}
    ${unit.sections.map((section) =>
      `<button class="outline-link ${section === packageState.selectedSection && unit === packageState.selectedUnit ? "active" : ""}"
        data-unit="${unit.id}" data-section="${section.key}">${escapeHtml(section.label)} <span>${Math.max(section.items.length, 1)}</span></button>`
    ).join("")}
  `).join("");
  container.innerHTML = `
    <div class="outline-number">ПАКЕТ ${escapeHtml(pkg.number)}</div>
    <div class="outline-title">
      <h2>${escapeHtml(pkg.title)}</h2>
      <button class="copy-title-btn" type="button"
        title="Скопіювати назву для листа: перша велика, решта малі"
        aria-label="Скопіювати назву пакета у форматі листа">⧉</button>
    </div>
    <div class="tag-row">${pkg.tags.map((tag) => `<span class="package-tag">${escapeHtml(tag)}</span>`).join("")}</div>
    ${units}
    ${pkg.pilot ? "" : `<div class="unit-heading linked-heading">Пов'язані документи</div>
    ${LINKED_SECTIONS.map((s) => {
      const n = linkedCount(pkg, s.key);
      return `<button class="outline-link linked-link ${s === packageState.selectedSection ? "active" : ""}"
        data-linked="${s.key}">${escapeHtml(s.label)} <span>${n === null ? "…" : n}</span></button>`;
    }).join("")}`}`;
  container.querySelectorAll("[data-linked]").forEach((button) => {
    button.addEventListener("click", () => {
      packageState.selectedUnit = pkg.units[0];
      packageState.selectedSection = linkedSection(button.dataset.linked);
      renderOutline();
      renderReader();
      updateUrl();
      if (window.innerWidth <= 820) {
        byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
  container.querySelector(".copy-title-btn")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    const ok = await copyToClipboard(letterCaseTitle(pkg.title));
    button.textContent = ok ? "✓" : "✗";
    button.classList.toggle("copied", ok);
    setTimeout(() => {
      button.textContent = "⧉";
      button.classList.remove("copied");
    }, 1300);
  });
  container.querySelectorAll("[data-section]").forEach((button) => {
    button.addEventListener("click", () => {
      packageState.selectedUnit = pkg.units.find((unit) => unit.id === button.dataset.unit);
      packageState.selectedSection = packageState.selectedUnit.sections.find((section) => section.key === button.dataset.section);
      renderOutline();
      renderReader();
      updateUrl();
      if (window.innerWidth <= 820) {
        byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
  container.querySelector(".outline-link.active")?.scrollIntoView({ block: "nearest" });
}

// Роз'яснення пакета — з розділу «Роз'яснення» (поле packages, його ставить конвеєр розділу
// й експерти). Старий реєстр (data/documents_index.json) групував документи за напрямами,
// і лист про ПЕТ-КТ лежав там у «Без-пакета» — звідти беремо лише те, чого в новому немає.
function relatedClarifications(pkg) {
  // правило відбору — спільне з паспортом пакета: pmg-rozjasnennya.js
  return PMG_CLAR.forPackage(pkg, packageState.clarifications, packageState.explanations);
}

function readerRelated(pkg) {
  if (packageState.clarifications === null) return "<p>Завантажуємо роз'яснення…</p>";
  const { fresh, legacy } = relatedClarifications(pkg);
  if (!fresh.length && !legacy.length) return "<p>Роз'яснень НСЗУ до цього пакета в базі немає.</p>";
  return fresh.map((d) => {
    const years = (d.applies_to_years || []).length ? ` · стосується ${d.applies_to_years.join(", ")} р.` : "";
    const req = PMG_CLAR.requisites(d);
    return `<div class="law-related-link linked-card">
      <a class="linked-title" href="${PMG_CLAR.url(d)}"><strong>${escapeHtml(d.title)}</strong></a>
      ${reqLine(req, `${req} «${d.title}»`)}
      <span>${escapeHtml(years.replace(/^ · /, ""))}</span>
      ${d.summary ? `<span class="linked-why">${escapeHtml(d.summary)}</span>` : ""}
    </div>`;
  }).join("") + (legacy.length ? `<h4 class="linked-role">Зі старого архіву НСЗУ</h4>` : "") + legacy.map((doc) => {
    const req = [doc.document_number ? "№ " + doc.document_number : "", doc.document_date_display ? "від " + doc.document_date_display : (doc.year || "")]
      .filter(Boolean).join(" ") || (doc.format || "документ");
    const href = doc.source_url || "";
    return `<div class="law-related-link linked-card">
      ${href ? `<a class="linked-title" href="${escapeHtml(href)}" target="_blank" rel="noopener"><strong>${escapeHtml(doc.title)}</strong></a>`
             : `<strong>${escapeHtml(doc.title)}</strong>`}
      ${reqLine(req, `${doc.title} (${req})`)}
      <span>${escapeHtml((doc.direction || "").replace(/-/g, " "))}${doc.format ? " · " + escapeHtml(doc.format) : ""}</span>
    </div>`;
  }).join("");
}

// Регламентні документи пакета: прив'язки з доказом (tools/package_acts.py) і шар
// нормативного підкріплення паспорта; збирає tools/build_regulatory.py.
// Реквізити документа — виділений рядок, що копіюється одним кліком (⧉) або виділяється цілим.
// Копіюємо «реквізити + назва в лапках» — так, як пишуть у листі.
function reqLine(req, citation) {
  return `<span class="req-row"><code class="req" title="Клацніть, щоб виділити реквізити">${escapeHtml(req)}</code>` +
    `<button type="button" class="req-copy" data-copy="${escapeHtml(citation)}" title="Копіювати: ${escapeHtml(citation)}" aria-label="Копіювати реквізити">⧉</button></span>`;
}
document.addEventListener("click", async (event) => {
  const button = event.target.closest(".req-copy");
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  const ok = await copyToClipboard(button.dataset.copy);
  button.textContent = ok ? "✓ скопійовано" : "✗";
  button.classList.toggle("copied", ok);
  setTimeout(() => { button.textContent = "⧉"; button.classList.remove("copied"); }, 1400);
});

const HOW_LABEL = { auto: "за текстом специфікації", resolution: "за главою Порядку", passport: "з паспорта пакета" };
function readerRegulatory(pkg) {
  const reg = packageState.regulatory;
  if (reg === null) return "<p>Завантажуємо регламентні документи…</p>";
  const rows = (reg.packages || {})[pkg.number] || [];
  const ua = (iso) => (iso || "").slice(0, 10).split("-").reverse().join(".");
  const actLine = (r) => `${r.kind} від ${ua(r.date)} № ${r.num}`;
  const card = (r, why, src) => {
    const text = r.nodes ? `<em class="linked-text">повний текст на порталі</em>` : `<em class="linked-text off">лише картка</em>`;
    const badge = r.in_force ? "" : `<b class="linked-badge">${escapeHtml(r.status)}</b>`;
    return `<div class="law-related-link linked-card">
      <a class="linked-title" href="../regulatory/index.html#/doc/${encodeURIComponent(r.key)}"><strong>${escapeHtml(r.title)}</strong></a>
      ${reqLine(actLine(r), `${actLine(r)} «${r.title}»`)}
      <span>${text}${badge}</span>
      <span class="linked-why">${escapeHtml(why)}</span>
      ${src ? `<span class="linked-src">Підстава: ${escapeHtml(src)}${HOW_LABEL[r.how] ? ` · ${HOW_LABEL[r.how]}` : ""}</span>` : ""}
    </div>`;
  };
  let html = "";
  if (!rows.length) {
    html += "<p>Профільних регламентних документів для цього пакета ще не визначено. Нижче — акти, на яких стоїть кожен пакет.</p>";
  } else {
    const roles = [...new Set(rows.map((r) => r.role))];
    html += roles.map((role) => `<h4 class="linked-role">${escapeHtml(role)}</h4>` +
      rows.filter((r) => r.role === role).map((r) => card(r, r.why, r.src)).join("")).join("");
    html += `<p class="linked-note">Кожен документ прив'язано з доказом: що саме в пакеті на нього спирається і де це видно.
      «За текстом специфікації» — пункт специфікації прямо називає акт або вимогу, яку встановлює цей акт (ліцензія,
      Національний перелік, інфекційний контроль…). Чи виконано вимогу — дивіться в самому акті.</p>`;
  }
  const listed = new Set(rows.map((r) => r.key));
  const common = (reg.common || []).filter((r) => !listed.has(r.key));
  if (common.length) html += `<h4 class="linked-role">Для всіх пакетів</h4>` +
    common.map((r) => card(r, r.why, "")).join("");
  return html;
}

function readerLinked(pkg, key) {
  if (key === "_reg") return readerRegulatory(pkg);
  if (key === "_dec") return readerDec(pkg);
  return readerRelated(pkg);
}

// Лічильник у середній колонці; null — дані ще їдуть
function linkedCount(pkg, key) {
  if (key === "_reg") return packageState.regulatory === null ? null : ((packageState.regulatory.packages || {})[pkg.number] || []).length;
  if (key === "_rel") {
    if (packageState.clarifications === null) return null;
    return PMG_CLAR.count(pkg, packageState.clarifications, packageState.explanations);
  }
  const cats = getLinkedCategoriesForPackage(pkg.number);
  if (!cats.length) return 0;
  if (!packageState.decLoaded) return null;
  return packageState.decDocuments.filter((doc) => (doc.categories || [doc.category]).some((c) => cats.includes(c))).length;
}

function readerResolution(pkg) {
  if (!packageState.resolution) return "<p>Завантажуємо тарифні норми постанови...</p>";
  const links = packageState.resolution?.package_links?.[pkg.number] || [];
  if (!links.length) return "<p>Тарифні норми для цього пакета не визначено.</p>";
  return links.map((link) => {
    const labels = link.types.slice(0, 3).map((type) => packageState.resolution.type_labels[type] || type).join(", ");
    return `<a class="law-related-link" href="../postanova/index.html?node=${encodeURIComponent(link.id)}&package=${encodeURIComponent(pkg.number)}">
      <strong>${escapeHtml(link.title)}</strong><span>${escapeHtml(labels)} · стор. ${link.page}</span>
    </a>`;
  }).join("");
}

function getLinkedCategoriesForPackage(pkgNum) {
  const pkgLinks = packageState.decLinks[pkgNum] || [];
  if (Array.isArray(pkgLinks)) {
    return pkgLinks;
  }
  return Object.keys(pkgLinks);
}

// Новини НСЗУ як додатковий шар: не норма, а те, що НСЗУ публічно казала про
// пакет. Зв'язок будує infocenter_pipeline/build_news_links.py — тільки за
// назвою пакета, назвами послуг таблиці співставлення і явним «пакет N».
// Слабші здогади свідомо не беремо: хибна новина на сторінці пакета читається
// як помилка порталу.
function readerNews(pkg) {
  const entry = packageState.news[pkg.number];
  if (!entry || !entry.items.length) {
    return "<p>Новин НСЗУ про цей пакет не знайдено.</p>";
  }
  const more = entry.total > entry.items.length
    ? `<p class="news-more">Показано ${entry.items.length} з ${entry.total}.</p>`
    : "";
  return entry.items.map((n) => {
    const date = (n.created_at || "").slice(0, 10).split("-").reverse().join(".");
    return `<a class="law-related-link" href="${escapeHtml(n.url)}" target="_blank" rel="noopener">
      <strong>${escapeHtml(n.title)}</strong>
      <span>${escapeHtml(date)} · збіг: ${escapeHtml((n.matched || []).join("; "))}</span>
    </a>`;
  }).join("") + more;
}

function readerDec(pkg) {
  const linkedCategories = getLinkedCategoriesForPackage(pkg.number);
  if (!linkedCategories.length) {
    return "<p>Клінічні стандарти для цього пакета не визначено.</p>";
  }
  if (!packageState.decLoaded) return "<p>Завантажуємо стандарти ДЕЦ...</p>";
  if (!packageState.decDocuments.length) return "<p>Реєстр стандартів ДЕЦ не завантажився. Оновіть сторінку.</p>";
  const pkgLinks = packageState.decLinks[pkg.number] || {};
  const relatedDocs = packageState.decDocuments.filter(doc => (doc.categories || [doc.category]).some((c) => linkedCategories.includes(c)));
  if (!relatedDocs.length) {
    return "<p>У пов'язаних категоріях ДЕЦ немає зареєстрованих документів.</p>";
  }
  return relatedDocs.map((doc) => {
    let statusClass = "law-related-badge";
    const statusLower = doc.status.toLowerCase();
    if (statusLower.startsWith("чинн")) {
      statusClass = "law-related-badge active-badge";
    }
    
    let stage = "";
    let note = "";
    if (!Array.isArray(pkgLinks) && pkgLinks[doc.category]) {
      stage = pkgLinks[doc.category].stage || "";
      note = pkgLinks[doc.category].note || "";
    }
    
    const stageInfo = stage ? `<span style="font-size: 11px; margin-left: 6px; padding: 2px 6px; background: rgba(74, 143, 199, 0.12); color: var(--accent-dark, #2f6b9e); border-radius: 4px; font-weight: 700;">${escapeHtml(stage)}</span>` : "";
    const noteHtml = note ? `<span style="font-size: 12px; color: #0284c7; margin-top: 4px; display: block; font-weight: 600;">💡 Коментар: ${escapeHtml(note)}</span>` : "";

    const decReq = [doc.number || doc.type, doc.published ? `від ${doc.published}` : ""].filter(Boolean).join(" ");
    return `<div class="law-related-link linked-card">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;">
        <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">
          <a class="linked-title" href="../dec/index.html?q=${encodeURIComponent(doc.title)}" target="_blank"><strong>${escapeHtml(doc.title)}</strong></a>
          ${stageInfo}
        </div>
        <span class="${statusClass}" style="font-size:11px; padding:2px 6px; border-radius:6px; font-weight:700; background:var(--accent-soft); color:var(--accent-dark);">${escapeHtml(doc.status)}</span>
      </div>
      ${reqLine(decReq, `${doc.title} (${decReq})`)}
      <span style="font-size: 12px; color: var(--muted); margin-top: 4px; display: block;">Категорія: ${escapeHtml(doc.category)} · ${escapeHtml(doc.type)}${doc.document_url ? ` · <a href="${escapeHtml(doc.document_url)}" target="_blank" rel="noopener">PDF на dec.gov.ua</a>` : ""}</span>
      ${noteHtml}
    </div>`;
  }).join("");
}

function renderReader() {
  const container = byId("packageReader");
  const pkg = packageState.selected;
  const section = packageState.selectedSection;
  if (!pkg || !section) {
    container.classList.add("reader-empty");
    container.innerHTML = "<p>Оберіть пакет, щоб переглянути його вимоги.</p>";
    return;
  }
  container.classList.remove("reader-empty");
  if (section.virtual && !pkg.pilot) {
    const intro = {
      _reg: "Закони, постанови й накази, на які спираються специфікація, умови закупівлі та оплата цього пакета.",
      _dec: "Стандарти медичної допомоги, клінічні протоколи й настанови ДЕЦ МОЗ за діагнозами пакета.",
      _rel: "Листи-роз'яснення НСЗУ, у яких ідеться про цей пакет.",
    }[section.key];
    container.innerHTML = `
      <h2>${escapeHtml(section.label)}</h2>
      <p class="reader-context">Пакет ${escapeHtml(pkg.number)} · ${escapeHtml(intro)}</p>
      <section class="related-explanations linked-panel">${readerLinked(pkg, section.key)}</section>`;
    return;
  }
  const query = queryText();
  const context = pkg.units.length > 1 ? packageState.selectedUnit.label : `Пакет ${pkg.number}`;
  const link = sectionLinks(pkg, section);
  const items = section.items.length
    ? `<div class="requirement-list">${section.items.map((item) => renderRequirementItem(item, query, link)).join("")}</div>`
    : "<p>Окремі пункти у цьому розділі не виділено.</p>";
  // Пілотні проєкти живуть поза постановою 1808: у них немає ні DOCX,
  // ні норм оплати 1808, ні прив'язки до ДЕЦ — показуємо їхню нормативку
  if (pkg.pilot) {
    const meta = pkg.pilot_meta || {};
    const acts = (meta.normative || []).map((n) =>
      `<a class="law-related-link" href="${escapeHtml(n.url)}" target="_blank" rel="noopener">
        <strong>${escapeHtml(n.act)} № ${escapeHtml(n.num)} від ${escapeHtml(n.date)}</strong>
        <span>${escapeHtml(n.role)} · ${escapeHtml(n.title)}</span>
      </a>`).join("") || "<p>Нормативні акти не визначено.</p>";
    container.innerHTML = `
      <h2>${escapeHtml(section.label)}</h2>
      <p class="reader-context">Пілотний проєкт ${escapeHtml(pkg.number)} · ${escapeHtml(meta.status_label || "")}</p>
      ${section.source_heading ? `<div class="source-heading">${highlight(section.source_heading, query)}</div>` : ""}
      ${items}
      <div class="package-actions">
        <a class="action primary" href="../pilots/index.html?p=${encodeURIComponent(pkg.number)}">Повний паспорт проєкту</a>
        <a class="action" href="../cabinet/rozpodil.html#all">Хто відповідає за напрям</a>
      </div>
      <section class="related-explanations resolution-connections">
        <h3>Нормативна база проєкту</h3>
        ${acts}
      </section>`;
    return;
  }

  container.innerHTML = `
    <h2>${escapeHtml(section.label)}</h2>
    <p class="reader-context">${escapeHtml(context)}</p>
    ${section.source_heading ? `<div class="source-heading">${highlight(section.source_heading, query)}</div>` : ""}
    ${items}
    <div class="package-actions">
      <a class="action primary" href="${encodeURI(pkg.source_href)}" target="_blank">Відкрити оригінал DOCX</a>
      <a class="action" href="../index.html?package=${encodeURIComponent((pkg.related_document_ids.length && packageState.explanations.find((doc) => doc.id === pkg.related_document_ids[0])?.package) || "")}">До реєстру роз'яснень</a>
      <a class="action" href="../algorithms/index.html?package=${encodeURIComponent(pkg.number)}">Правила Наказу 377</a>
    </div>
    <section class="related-explanations resolution-connections">
      <h3>Оплата за постановою № 1808</h3>
      ${readerResolution(pkg)}
    </section>
    <section class="related-explanations news-connections" style="border-top-color: #e4dcef;">
      <h3>Новини НСЗУ про цей пакет</h3>
      ${readerNews(pkg)}
    </section>`;
}

// ── Пілотні проєкти як пакети навігатора ───────────────────────
// Пілоти не мають docx-специфікацій (вони поза постановою 1808), тож
// збираємо для них ті самі розділи з pilots/data/pilots_2026.json.
function pilotToPackage(p) {
  const sec = (key, label, heading, items) => ({
    key, label, source_heading: heading,
    items: (items || []).filter(Boolean).map((text) => ({ text, marker: "•", level: 0 })),
  });

  const pay = p.payment || {};
  const pr = p.provider || {};
  const payItems = [
    pay.model,
    pay.base_rate ? `Базова ставка: ${pay.base_rate}` : "",
    pay.cap,
    ...(pay.rates || []).map((r) => `${r.code && r.code !== "—" ? r.code + " — " : ""}${r.label}: ${r.value}`),
    pay.planning,
    ...(pay.rules || []),
  ];

  const sections = [
    sec("specification", "Що входить у пакет (специфікація)", "Зміст послуги за Порядком, затвердженим постановою КМУ", p.content),
    sec("conditions", "Умови надання", p.status_label || "", [p.status_note, p.budget_program, p.history]),
    sec("grounds", "Підстави надання", "Документи та порядок звернення", p.grounds),
    sec("organization", "Вимоги до організації надання послуг", "Хто може бути надавачем", [pr.who, ...(pr.requirements || [])]),
    sec("specialists", "Вимоги до спеціалістів", "", pr.staff),
    sec("equipment", "Обладнання", "", [...(pr.premises || []), ...(pr.equipment || [])]),
    sec("other", "Оплата і тарифи", pay.model || "", payItems.filter((x) => x && x !== pay.model)),
  ].filter((s) => s.items.length || s.source_heading);

  const blob = [p.number, p.title, p.short_title, p.official_name, p.status_label,
    ...(p.categories || []), ...(p.content || []), ...(p.grounds || []),
    ...(p.normative || []).map((n) => `${n.act} ${n.num} ${n.date} ${n.title}`),
    ...payItems].join(" ").toLowerCase();

  return {
    number: p.number,
    // Нумерація пілотів — внутрішня (НСЗУ/ЕСОЗ) і живе окремо від нумерації
    // постанови 1808, тому в навігаторі кожен пілот адресується власним ключем
    key: `p${p.number}`,
    title: p.title,
    pilot: true,
    pilot_meta: p,
    tags: ["🧪 Пілотний проєкт", p.status === "active" ? "Діє у 2026" : "Не діє у 2026"],
    units: [{ id: "unit-1", label: "", sections: [
      sec("categories", "Кому надається", "Категорії осіб, які мають право на послугу", p.categories),
      ...sections,
    ] }],
    related_document_ids: [],
    source_href: "",
    search_text: blob,
  };
}

async function loadPilots() {
  try {
    const res = await fetch(await PMG_YEAR.url("pilots"));
    if (!res.ok) return [];
    const json = await res.json();
    return (json.pilots || []).map(pilotToPackage);
  } catch (e) {
    console.warn("Пілотні проєкти не підвантажилися", e);
    return [];
  }
}

const SEARCH_HINTS = {
  all: "Наприклад: ШВЛ, паліативна, стаціонарно...",
  title: "Наприклад: інсульт, пологи, діаліз...",
};

function initScopeToggle() {
  const box = byId("searchScope");
  if (!box) return;
  const sync = () => {
    box.querySelectorAll("[data-scope]").forEach((chip) =>
      chip.classList.toggle("active", chip.dataset.scope === packageState.scope));
    byId("packageSearch").placeholder = SEARCH_HINTS[packageState.scope];
  };
  sync();
  box.querySelectorAll("[data-scope]").forEach((chip) => chip.addEventListener("click", () => {
    if (packageState.scope === chip.dataset.scope) return;
    packageState.scope = chip.dataset.scope;
    sync();
    applyPackageFilters();
  }));
}

// Новини НСЗУ про пакет. Вантажаться окремо і мовчки: якщо файлу немає або
// він не прочитався, блок просто скаже, що новин не знайдено.
async function loadPackageNews() {
  try {
    const res = await fetch("../infocenter/data/news_archive/by_package.json");
    if (!res.ok) return;
    packageState.news = (await res.json()).packages || {};
    if (packageState.selected) renderReader();
  } catch (e) {
    console.warn("Не вдалося завантажити новини пакетів", e);
  }
}

// Регламентні документи й роз'яснення — після основних даних і по черзі (однопотоковий
// тестовий сервер рве паралельні запити). Не приїхали — пункт так і скаже.
async function loadLinkedLayers() {
  const grab = async (url, pick) => {
    try {
      const res = await fetch(url);
      return res.ok ? pick(await res.json()) : undefined;
    } catch (e) {
      console.warn("Не вдалося завантажити", url, e);
      return undefined;
    }
  };
  packageState.regulatory = (await grab("../regulatory/data/by_package.json", (d) => d)) || { packages: {}, common: [] };
  renderOutline();
  if (packageState.selectedSection?.virtual) renderReader();
  packageState.clarifications = await PMG_CLAR.load("../");
  renderOutline();
  if (packageState.selectedSection?.virtual) renderReader();
}

async function initPackages() {
  const [packagesResponse, docsResponse, decLinksResponse] = await Promise.all([
    PMG_YEAR.url("packages").then(fetch),
    // Індекс без search_text (0,7 МБ замість 2,7) — тут потрібні лише назви
    // й прив'язки роз'яснень до пакетів
    fetch("../data/documents_index.json")
      .then((r) => { if (!r.ok) throw new Error("no index"); return r; })
      .catch(() => fetch("../data/documents.json")),
    fetch("../dec/data/package_dec_links.json").catch(() => null),
  ]);
  packageState.data = await packagesResponse.json();

  // Пілоти йдуть після пакетів ПМГ — окремою групою в переліку
  const pilots = await loadPilots();
  packageState.pilotCount = pilots.length;
  packageState.data.packages = packageState.data.packages.concat(pilots);
  packageState.explanations = (await docsResponse.json()).documents;
  if (decLinksResponse) {
    try {
      packageState.decLinks = await decLinksResponse.json() || {};
    } catch(e) { console.warn("Failed to load dec links", e); }
  }
  // Новини — додатковий шар, не критичний шлях: тягнемо окремо, після
  // основних даних. У Promise.all вони ставали п'ятим паралельним запитом і
  // однопотоковий тестовий сервер їх рвав.
  // Документи ДЕЦ — лише локальний реєстр (dec/build_dec.py); таблиця dec_documents у Supabase не ведеться.
  // Шари йдуть по черзі: ДЕЦ → новини → акти й роз'яснення (паралельні запити тестовий сервер рве).
  const loadDec = async () => {
    try {
      const decDocsResponse = await fetch("../data/dec_documents.json");
      if (decDocsResponse.ok) packageState.decDocuments = (await decDocsResponse.json()).documents || [];
    } catch (e) {
      console.warn("Failed to load local dec documents", e);
    }
    packageState.decLoaded = true;
    if (packageState.selected) { renderOutline(); renderReader(); }
  };
  loadDec().then(loadPackageNews).then(loadLinkedLayers);
  const params = new URLSearchParams(location.search);
  byId("packageSearch").value = params.get("q") || "";
  packageState.scope = params.get("scope") === "title" ? "title" : "all";
  initScopeToggle();
  renderStats();
  renderTags();
  packageState.visible = packageState.data.packages;
  const wantedPkg = params.get("package");
  const initial = packageState.data.packages.find((pkg) => pkgKey(pkg) === wantedPkg)
    || packageState.data.packages.find((pkg) => pkg.number === wantedPkg)
    || packageState.data.packages[0];
  selectPackage(initial, params.get("section") || "", params.get("unit") || "");
  byId("packageSearch").addEventListener("input", applyPackageFilters);
  byId("clearPackages").addEventListener("click", () => {
    byId("packageSearch").value = "";
    packageState.tag = "";
    applyPackageFilters();
  });
  applyPackageFilters();
  // словник спільного пошуку приїжджає окремо: після нього той самий запит може знайти більше
  if (window.PMG_FIND) PMG_FIND.ready().then(() => {
    searchCache.raw = null;
    packageVocab = null;
    if (queryText()) applyPackageFilters();
  });
  PMG_YEAR.url("resolution").then(fetch)
    .then((response) => response.json())
    .then((payload) => {
      packageState.resolution = payload;
      renderReader();
    })
    .catch((error) => console.warn("Не вдалося підвантажити норми постанови.", error));
  // Карта посад тягнеться окремо й може приїхати після першого малювання —
  // тоді просто перемальовуємо читалку вже з посиланнями.
  if (window.SpecLinks) window.SpecLinks.load(() => renderReader());
}

initPackages().catch(() => {
  byId("packageCards").innerHTML = '<div class="no-results">Не вдалося завантажити індекс пакетів.</div>';
});
