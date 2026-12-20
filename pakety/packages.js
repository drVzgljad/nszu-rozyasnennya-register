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

/* ── Рік вимог (з 09.12.2026) ─────────────────────────────────────────────
   Без параметра — чинний рік, як було. «?year=2027» — вимоги наступного року, які НСЗУ вже
   оприлюднила на своєму сайті: ті самі розділи (той самий збирач) плюс шар змін проти попереднього
   року — pakety/build_packages_changes.py. Перемикач «Показати зміни» вмикає цей шар: змінене й
   нове — кольором і жирним, вилучене — закресленим на своєму місці. Сторінка нічого не порівнює
   сама: лише малює записане збирачем. */
const YEAR_PARAM = new URLSearchParams(location.search).get("year");
const nextYear = () => Boolean(packageState.year) && packageState.year !== packageState.currentYear;
const showChanges = () => nextYear() && Boolean(packageState.changes) && packageState.showChanges;
const pkgChanges = (pkg) => (showChanges() && pkg && !pkg.absent && !pkg.pilot
  ? packageState.changes.packages[pkg.number] || null : null);
function sectionChanges(pkg, unit, section) {
  const changes = pkgChanges(pkg);
  if (!changes || !unit || !section) return null;
  return changes.units[pkg.units.indexOf(unit)]?.sections[unit.sections.indexOf(section)] || null;
}
// Скільки в розділі змін тексту (позначки рівня вимоги «критичні* / базові*» — окремо: їх тисячі)
const textChanges = (rows) => (rows || []).filter((row) => row.s !== "t").length;
const dateUa = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join(".");

// «Не перенесено»: пункти пакетів, що влились у цей, яких у його тексті немає — окреме вікно читалки
const leftSections = new Map();
function leftSection(pkg) {
  const changes = pkgChanges(pkg);
  if (!changes || !(changes.left_out || []).length) return null;
  if (!leftSections.has(pkg.number)) {
    leftSections.set(pkg.number, { key: "_left", virtual: true, items: [],
      label: `Не перенесено з пакетів ${changes.absorbs.join(", ")}` });
  }
  return leftSections.get(pkg.number);
}

// «Етапи погодження ПМГ-2027» — схема з набору approval (pakety/approval.js), окреме вікно читалки
const approvalSection = { key: "_approval", virtual: true, items: [], label: "Етапи погодження ПМГ-2027" };
// «Дозволено на умовах підряду»: пункти вимог, де текст прямо допускає підряд (поле subcontract
// пакета; збирає pakety/build_packages_data.py дослівно, з пунктом і рівнем) — окреме вікно читалки
const pidriadSection = { key: "_pidriad", virtual: true, items: [], label: "Дозволено на умовах підряду" };
const hasPidriad = (pkg) => Boolean(pkg && !pkg.absent && (pkg.subcontract || []).length);
const PD_LVL = { "критичні": ["c", "критична"], "базові": ["b", "базова"] };
function renderPidriad(container, pkg) {
  const rows = pkg.subcontract || [];
  const mark = (text) => escapeHtml(text).replace(/(підряд\S*)/gi, "<mark>$1</mark>");
  let lastGroup = "";
  const body = rows.map((row, index) => {
    const unit = pkg.units.find((u) => u.id === row.unit) || pkg.units[0];
    const twin = unit.sections.filter((s) => s.key === row.section).length > 1 && row.heading;
    const group = `${pkg.units.length > 1 ? row.unit_label + " · " : ""}${twin ? row.heading.replace(/:$/, "") : row.section_label}${row.subheading ? " · " + row.subheading.replace(/:$/, "") : ""}`;
    const head = group !== lastGroup ? `<h3 class="pd-group">${escapeHtml(group)}</h3>` : "";
    lastGroup = group;
    const lvl = PD_LVL[row.level];
    const level = lvl
      ? `<span class="dg-ref dg-lvl dg-${lvl[0]}">рівень: ${lvl[1]}${row.level_inherited ? ` (за: ${escapeHtml(row.level_inherited)})` : ""}</span>`
      : `<span class="pd-nolevel">${row.section === "specification" ? "специфікація: рівня вимоги немає" : "рівень у тексті не зазначено"}</span>`;
    return `${head}<div class="pd-row">
      <div class="pd-meta">${row.point ? `<b>${escapeHtml(row.point)}</b>` : ""} ${level}
        <button type="button" class="dg-all" data-pd-open="${index}">у тексті розділу →</button></div>
      ${row.parent ? `<div class="pd-parent">${escapeHtml(row.parent)}</div>` : ""}
      <div class="pd-text">${mark(row.text)}</div>
      ${row.basis ? `<div class="pd-basis">${escapeHtml(row.basis)}</div>` : ""}</div>`;
  }).join("");
  container.innerHTML = `
    <h2>${escapeHtml(pidriadSection.label)}</h2>
    <p class="reader-context">Пакет ${escapeHtml(pkg.number)} · вимоги на ${escapeHtml(packageState.year)} рік · пунктів: ${rows.length}</p>
    <div class="source-heading dg-note">Дослівно всі пункти вимог пакета, у тексті яких прямо сказано про підряд, — з номером пункту
      й рівнем вимоги (з тексту пункту; якщо там його немає — з пункту, до якого належить, чи заголовка розділу).
      Договір з іншим закладом, де слова «підряд» немає, сюди не входить, крім окремо позначених пунктів (з підставою під текстом).
      Це витяг із тексту вимог, а не тлумачення.</div>
    ${body}`;
  container.querySelectorAll("[data-pd-open]").forEach((button) => button.addEventListener("click", () => {
    const row = rows[Number(button.dataset.pdOpen)];
    const unit = pkg.units.find((u) => u.id === row.unit) || pkg.units[0];
    packageState.selectedUnit = unit;
    packageState.selectedSection = unit.sections[row.section_index] || unit.sections[0];
    renderOutline();
    renderReader();
    updateUrl();
  }));
}

// «Весь пакет»: усі розділи читалки одним текстом, кожен - згорнутим блоком
const allSection = { key: "_all", virtual: true, items: [], label: "Весь пакет" };
const hasApproval = () => nextYear() && Boolean(packageState.approval) && Boolean(window.PMG_APPROVAL);
function openApproval(pkg = packageState.selected) {
  if (!pkg) return;
  packageState.selected = pkg;
  packageState.selectedUnit = pkg.units[0];
  packageState.selectedSection = approvalSection;
  renderCards();
  renderOutline();
  renderReader();
  updateUrl();
  if (window.innerWidth <= 820) byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ── Договір № 410 (з 17.12.2026) ─────────────────────────────────────────
   Біля вимог року — пункти Типової форми договору (постанова КМУ № 410), текст яких прямо стосується
   такого виду вимоги, і наслідок її рівня (п. 33¹, п. 59¹). Набір pakety/data/dogovir_links_<рік>.json
   збирає pakety/build_dogovir_links.py за правилами pakety/dogovir_links.py (ті самі, що на сторінці
   «Пакет 9»). Сторінка нічого не зіставляє сама: кладе записане збирачем під свій пункт за індексом. */
const DG_V = "20261217b";
const PKG_V = "20261218b";  // packages_<рік>.json і packages_changes: піднімати з перезбіркою, як DG_V   // піднімати разом із перезбіркою набору: дані йдуть через service worker
const dogovirSection = { key: "_dogovir", virtual: true, items: [], label: "Договір: що означають вимоги" };
const hasDogovir = () => nextYear() && Boolean(packageState.dogovir);
const DG_LVL = { "критичні": ["c", "критична"], "базові": ["b", "базова"], "допоміжні": ["d", "допоміжна"] };
const DG_LEAD = ["33-1.1", "33-1.2", "33-1.3", "59-1.1", "59-1.2", "59-1.3", "43.1.a1", "43.1.a2", "43.1.a3", "43.1.a4"];
function attachDogovir() {
  const D = packageState.dogovir;
  for (const pkg of packageState.data.packages) {
    const P = D.packages[pkg.number];
    if (!P || pkg.absent || pkg.pilot) continue;
    pkg.units.forEach((unit, ui) => unit.sections.forEach((section, si) => {
      const s = P.units[ui]?.[si];
      if (!s) return;
      if (s.h && Object.keys(s.h).length) section._dgh = s.h;
      section.items.forEach((item, ii) => { if (s.i[ii] && item && typeof item === "object") item._dg = s.i[ii]; });
    }));
  }
}
function dgRef(ids, label, cls = "") {
  const P = packageState.dogovir.points;
  const list = ids.filter((id) => P[id]);
  if (!list.length) return "";
  const title = list.map((id) => `${P[id].label}: ${P[id].text.slice(0, 220)}`).join("\n");
  return `<button type="button" class="dg-ref ${cls}" data-dg="${escapeHtml(list.join(" "))}" title="${escapeHtml(title)}">${escapeHtml(label || P[list[0]].label)}</button>`;
}
function dgLevel(level, from) {
  const nm = DG_LVL[level];
  if (!nm) return "";
  const why = from === "h" ? " (за заголовком розділу)" : from === "p" ? " (за пунктом, до якого належить)" : "";
  return dgRef(packageState.dogovir.levels[level] || [], `рівень: ${nm[1]}${why}`, `dg-lvl dg-${nm[0]}`);
}
function dgLine(r, head = false) {
  if (!hasDogovir() || !r || (!(r.d || []).length && !r.l)) return "";
  return `<span class="dg-line${head ? " dg-head" : ""}"><span class="dg-tag">Договір${head && (r.d || []).length ? ", обсяг послуг" : ""}:</span> `
    + `${(r.d || []).map((id) => dgRef([id])).join(" ")}${r.l ? " " + dgLevel(r.l, r.lf) : ""}</span>`;
}
function dgToggle(button) {
  const line = button.closest(".dg-line");
  let box = line.nextElementSibling && line.nextElementSibling.classList.contains("dg-box") ? line.nextElementSibling : null;
  const same = box && box.dataset.dg === button.dataset.dg;
  line.querySelectorAll(".dg-ref.on").forEach((b) => b.classList.remove("on"));
  if (same) { box.remove(); return; }
  if (!box) { box = document.createElement("span"); box.className = "dg-box"; line.after(box); }
  const P = packageState.dogovir.points;
  box.dataset.dg = button.dataset.dg;
  button.classList.add("on");
  box.innerHTML = button.dataset.dg.split(" ").map((id) => P[id]
    ? `<span class="dg-p"><b>${escapeHtml(P[id].label)}.</b> ${escapeHtml(P[id].text).replace(/\n/g, "<br>")}</span>` : "").join("")
    + `<button type="button" class="dg-all" data-open-dogovir="1">Усі пункти договору для пакета →</button>`;
}
function renderDogovir(container, pkg) {
  const D = packageState.dogovir;
  const P = D.points;
  const own = D.packages[pkg.number];
  if (!own) {
    container.innerHTML = `<h2>${escapeHtml(dogovirSection.label)}</h2><p>Для цього пакета прив'язку не зібрано.</p>`;
    return;
  }
  const count = {};
  const add = (id) => { count[id] = (count[id] || 0) + 1; };
  pkg.units.forEach((unit) => unit.sections.forEach((section) => section.items.forEach((item) => {
    const r = item && item._dg;
    if (!r) return;
    (r.d || []).forEach(add);
    if (r.l) (D.levels[r.l] || []).forEach(add);
  })));
  const point = (id, note) => P[id] ? `<details class="dg-point" id="dg-${escapeHtml(id)}"><summary><b>${escapeHtml(P[id].label)}</b>`
    + `<span>${count[id] ? `вимог: ${count[id]}` : escapeHtml(note || "")}</span></summary>`
    + `<p>${escapeHtml(P[id].text).replace(/\n/g, "<br>")}</p></details>` : "";
  const lead = DG_LEAD.filter((id) => P[id] && (count[id] || own.general.includes(id)));
  const general = own.general.filter((id) => !lead.includes(id));
  const rest = own.points.filter((id) => !lead.includes(id) && !general.includes(id) && count[id]);
  const ic = (own.ic || []).map((id) => P[id] ? P[id].label : id).join(", ");
  container.innerHTML = `
    <h2>${escapeHtml(dogovirSection.label)}</h2>
    <p class="reader-context">Пакет ${escapeHtml(pkg.number)} · ${escapeHtml(D.title)}, ${escapeHtml(D.edition)} ·
      <a href="${escapeHtml(D.href)}" target="_blank" rel="noopener">текст на zakon.rada</a></p>
    <div class="source-heading dg-note">Біля вимог у розділах пакета — пункти договору, текст яких прямо стосується такого виду вимоги
      (персонал, обладнання, інфраструктура, підряд, ліцензія, запис пацієнтів, ЕСОЗ, інфекційний контроль), і позначка рівня вимоги,
      що веде на п. 33¹ і п. 59¹. Підстави надання — альтернативи: досить однієї з переліку. Це не висновок про порушення і не визначення санкції: заходи застосовуються лише за результатами
      моніторингу в порядку Додатка 4 до договору. П. 43 має власні умови (зокрема 25 % і 30 календарних днів для персоналу); як
      співвідносяться п. 33¹ і п. 43, договір прямо не встановлює. Рівні вимог — з умов закупівлі на ${escapeHtml(packageState.year)} рік
      станом на дату знімка; Порядок на ${escapeHtml(packageState.year)} рік не ухвалено. Текст Додатка 3 — з редакції постанови від
      10.11.2026.${ic ? ` Інфекційний контроль для цього пакета — ${escapeHtml(ic)} (за умовами надання).` : ""}
      ${D.review ? `<br>${escapeHtml(D.review)}` : ""}</div>
    <section class="related-explanations dg-list"><h3>Наслідки невідповідності вимогам</h3>${lead.map((id) => point(id)).join("")}</section>
    <section class="related-explanations dg-list"><h3>Умови закупівлі в цілому</h3>${general.map((id) => point(id, "умови закупівлі в цілому")).join("")}</section>
    ${rest.length ? `<section class="related-explanations dg-list"><h3>Пункти біля окремих вимог</h3>${rest.map((id) => point(id)).join("")}</section>` : ""}`;
}
function openDogovir(pkg = packageState.selected) {
  if (!pkg || !hasDogovir()) return;
  packageState.selected = pkg;
  packageState.selectedUnit = pkg.units[0];
  packageState.selectedSection = dogovirSection;
  renderOutline();
  renderReader();
  updateUrl();
  if (window.innerWidth <= 820) byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
}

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

// Пункт зі шаром змін. row: "~" текст змінено, "t" лише позначка рівня, "+" новий, ">" перенесено
// (з row.same — переставлено в межах того самого розділу: був пунктом row.was у блоці row.block).
function renderChangedItem(item, row, query, link) {
  const level = Math.min(itemLevel(item), 5);
  const kind = { "~": "ch-mod", t: "ch-level", "+": "ch-add", ">": "ch-move" }[row.s];
  const seg = ([op, text]) => (op === 0 ? highlight(text, query)
    : op > 0 ? `<ins>${highlight(text, query)}</ins>` : `<del>${escapeHtml(text)}</del>`);
  let body;
  if (row.s === "t" && link) {
    // Текст вимоги той самий, змінилась лише позначка рівня: назви посад і виробів лишаються посиланнями
    const cut = row.d.findIndex(([op]) => op !== 0);
    const same = row.d.slice(0, cut < 0 ? row.d.length : cut).map(([, text]) => text).join("");
    body = window.SpecLinks.render(same, link.pkg, (chunk) => highlight(chunk, query), link.kind)
      + (cut < 0 ? "" : row.d.slice(cut).map(seg).join(""));
  } else {
    body = row.d ? row.d.map(seg).join("") : highlight(itemText(item), query);
  }
  const was = packageState.changes.from;
  const note = row.s === ">" && row.same
    ? `Текст той самий, змінилось лише місце. У ${was} році цей пункт стояв в іншій частині цього розділу`
      + (row.block ? ` — у блоці «${escapeHtml(row.block)}»` : "")
      + (row.was ? `, під номером ${escapeHtml(row.was)}` : "") + "."
    : row.s === ">" ? `Текст той самий, змінилось лише місце. У ${was} році цей пункт стояв у розділі «${escapeHtml(row.from)}».`
    : row.pkg ? `Такий пункт у ${was} році був у пакеті ${escapeHtml(row.pkg)}.` : "";
  const flag = { "~": "змінено", t: "", "+": "нове", ">": "переміщено" }[row.s];
  return `<div class="requirement-item level-${level} ${kind}">
    <span class="requirement-marker">${escapeHtml(itemMarker(item))}</span>
    <span class="requirement-text">${flag ? `<span class="ch-flag">${flag}</span>` : ""}${body}${note ? `<span class="ch-note">${note}</span>` : ""}${dgLine(item && item._dg)}</span>
  </div>`;
}

function renderRemovedItem(row) {
  return `<div class="requirement-item level-${Math.min(Number(row.level || 0), 5)} ch-del">
    <span class="requirement-marker">${escapeHtml(row.marker || "")}</span>
    <span class="requirement-text"><span class="ch-flag">вилучено</span><del>${escapeHtml(row.text)}</del></span>
  </div>`;
}

function renderItems(section, query, link, changes) {
  if (!changes) return section.items.map((item) => renderRequirementItem(item, query, link)).join("");
  const byIndex = new Map();
  const removed = new Map();
  for (const row of changes.rows) {
    if (row.s === "-") removed.set(row.at, (removed.get(row.at) || []).concat(row));
    else byIndex.set(row.i, row);
  }
  let out = "";
  section.items.forEach((item, index) => {
    out += (removed.get(index) || []).map(renderRemovedItem).join("");
    const row = byIndex.get(index);
    out += row ? renderChangedItem(item, row, query, link) : renderRequirementItem(item, query, link);
  });
  return out + (removed.get(section.items.length) || []).map(renderRemovedItem).join("");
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
    <span class="requirement-text">${body}${dgLine(item && item._dg)}</span>
  </div>`;
}

// Що лінкувати в цьому розділі — {pkg, kind} або null.
// Пілоти нумеруються власним рядом НСЗУ, який перетинається з нумерацією
// постанови 1808, тож карту вимог до них не прикладаємо.
function sectionLinks(pkg, section) {
  // Карта посад і виробів зібрана з вимог чинного року. До вимог наступного її теж прикладаємо:
  // посилання стає там, де голова вимоги збігається дослівно; змінені пункти малює шар змін, без посилань.
  if (!pkg || pkg.pilot || pkg.absent || !section || !window.SpecLinks) return null;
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
  if (nextYear()) params.set("year", packageState.year);
  if (nextYear() && !packageState.showChanges) params.set("changes", "0");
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
    [packageState.year, nextYear() ? "рік вимог" : "рік ПМГ"],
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
  // У переліку, крім пакетів, бувають пілотні проєкти (чинний рік) і пакети попереднього року, яких
  // серед нових вимог немає (наступний рік) — кажемо про це, інакше «46 з 46» поруч із «38 пакетів ПМГ»
  const extra = [packageState.pilotCount ? `${packageState.pilotCount} пілотних` : "",
    packageState.absentCount ? `${packageState.absentCount} пакетів ${Number(packageState.year) - 1} року, яких тут немає` : ""].filter(Boolean);
  byId("packageCount").textContent = `Знайдено: ${packageState.visible.length} з ${packageState.data.packages.length}${extra.length ? ` (${packageState.data.package_count} пакетів + ${extra.join(" + ")})` : ""}`;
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
    const box = byId("packageReader").getBoundingClientRect();
    const top = Math.max(0, box.top), bottom = Math.min(window.innerHeight, box.bottom);
    if (r.top < top || r.bottom > bottom) mark.scrollIntoView({ block: "center" });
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
    const counts = pkgChanges(pkg)?.counts;
    const changeLabel = counts ? `<span class="ch-card">${[
      counts.changed ? `змінено ${counts.changed}` : "", counts.added ? `нове ${counts.added}` : "",
      counts.removed ? `вилучено ${counts.removed}` : "", counts.moved ? `переміщено ${counts.moved}` : "",
    ].filter(Boolean).join(" · ") || "текст без змін"}</span>` : "";
    const absentLabel = pkg.absent ? `<span class="ch-card ch-card-absent">у вимогах ${packageState.year} року немає</span>` : "";
    return `<button class="package-card ${pkgKey(pkg) === pkgKey(packageState.selected) ? "active" : ""}${pkg.pilot ? " pilot-card" : ""}${pkg.absent ? " absent-card" : ""}" data-package="${pkgKey(pkg)}"${pkg.pilot ? ' data-pilot="1"' : ""}>
      <span class="package-number${pkg.pilot ? " pilot-number" : ""}">${pkg.number}</span>
      <span><strong>${highlight(pkg.title, query)}</strong>${pkg.pilot ? '<span class="pilot-flag">🧪 пілотний проєкт · поза постановою 1808</span>' : ""}${changeLabel}${absentLabel}${matchLabel}</span>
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
  // кнопка сторінки пакета 9: спокійна, доки не вибрано пакет 9; тоді - пульсує
  document.querySelector(".p9-pulse-link")?.classList.toggle("is-active", String(pkg?.number) === "9");
  if (pkg && sectionKey === "_approval" && hasApproval()) {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = approvalSection;
  } else if (pkg && sectionKey === "_pidriad" && hasPidriad(pkg)) {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = pidriadSection;
  } else if (pkg && sectionKey === "_all") {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = allSection;
  } else if (pkg && sectionKey === "_dogovir" && hasDogovir() && !pkg.absent) {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = dogovirSection;
  } else if (pkg && sectionKey === "_left" && leftSection(pkg)) {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = leftSection(pkg);
  } else if (pkg && !pkg.pilot && !nextYear() && linkedSection(sectionKey)) {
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

function outlineBadge(pkg, unit, section) {
  const changes = sectionChanges(pkg, unit, section);
  if (!changes) return "";
  const n = textChanges(changes.rows) + (changes.heading ? 1 : 0);
  if (changes.new) return '<em class="ch-badge ch-badge-new">новий</em>';
  return n ? `<em class="ch-badge" title="Змін тексту в розділі: ${n}">${n}</em>` : "";
}

// Рядок статусу під перемикачем року: звідки вимоги наступного року і що з актом
function renderYearBar() {
  const bar = byId("yearSwitch");
  if (!bar || packageState.years.length < 2) return;
  const params = new URLSearchParams(location.search);
  const href = (year) => {
    const next = new URLSearchParams();
    if (year !== packageState.currentYear) next.set("year", year);
    const pkg = packageState.selected;
    if (pkg && !pkg.pilot) next.set("package", pkg.number);
    if (params.get("q")) next.set("q", params.get("q"));
    return `index.html?${next}`;
  };
  const source = packageState.data.source;
  bar.hidden = false;
  bar.innerHTML = `
    <div class="year-tabs" role="group" aria-label="Рік вимог">
      ${packageState.years.map((year) => `<a class="year-tab ${year === packageState.year ? "active" : ""}" href="${href(year)}">
        Пакети ${year}<small>${year === packageState.currentYear ? "чинні" : "оприлюднено НСЗУ"}</small></a>`).join("")}
    </div>
    ${nextYear() ? `<label class="ch-toggle"><input type="checkbox" id="changesToggle" ${packageState.showChanges ? "checked" : ""}>
        <span>Показати зміни проти ${packageState.currentYear} року</span></label>
      <div class="ch-legend" ${packageState.showChanges ? "" : "hidden"}>
        <span class="ch-mod"><ins>змінено / нове</ins></span><span class="ch-del"><del>вилучено</del></span>
        <span class="ch-level"><ins>рівень вимоги</ins></span>
        <span class="ch-move-key">переміщено — той самий текст на іншому місці</span></div>
      <p class="year-status">Вимоги на ${packageState.year} рік оприлюднено на сайті НСЗУ${source ? ` (<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener">архів документів</a>, знімок ${dateUa(source.fetched)}${source.checked && source.checked.slice(0, 10) !== source.fetched.slice(0, 10) ? `, звірено з архівом ${dateUa(source.checked)}` : ""})` : ""}. Порядок реалізації програми на ${packageState.year} рік ще не ухвалено. Чинні вимоги — у вкладці «Пакети ${packageState.currentYear}».</p>
      ${hasApproval() ? `<button type="button" class="ap-open" id="approvalOpen">Етапи погодження ПМГ-${packageState.year}: пакети та постанова →</button>` : ""}` : ""}`;
  byId("approvalOpen")?.addEventListener("click", () => openApproval());
  byId("changesToggle")?.addEventListener("change", (event) => {
    packageState.showChanges = event.target.checked;
    bar.querySelector(".ch-legend").hidden = !packageState.showChanges;
    if (packageState.selectedSection?.key === "_left") {
      selectPackage(packageState.selected);
      return;
    }
    renderCards();
    renderOutline();
    renderReader();
    updateUrl();
  });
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
        data-unit="${unit.id}" data-section="${section.key}">${escapeHtml(section.label)} <span>${Math.max(section.items.length, 1)}</span>${outlineBadge(pkg, unit, section)}</button>`
    ).join("")}
  `).join("");
  const left = leftSection(pkg);
  const changes = pkgChanges(pkg);
  const approvalBadge = hasApproval() ? PMG_APPROVAL.badge(packageState.approval, pkg.number) : "";
  const yearLinks = nextYear() ? `${approvalBadge ? `<div class="unit-heading linked-heading">Погодження з МОЗ</div>
    <button class="outline-link linked-link ap-outline ${packageState.selectedSection === approvalSection ? "active" : ""}" data-approval="1">${approvalBadge}</button>` : ""}
    ${hasDogovir() && !pkg.absent && packageState.dogovir.packages[pkg.number] ? `<div class="unit-heading linked-heading">Договір № 410</div>
    <button class="outline-link linked-link ${packageState.selectedSection === dogovirSection ? "active" : ""}" data-dogovir="1">${escapeHtml(dogovirSection.label)} <span>${packageState.dogovir.packages[pkg.number].points.length}</span></button>` : ""}
    <div class="unit-heading linked-heading">${packageState.currentYear} рік</div>
    ${left ? `<button class="outline-link linked-link ch-left-link ${left === packageState.selectedSection ? "active" : ""}"
        data-left="1">${escapeHtml(left.label)} <span>${changes.counts.left_out}</span></button>` : ""}
    <a class="outline-link linked-link" href="index.html?package=${encodeURIComponent(pkg.absent ? pkg.number : (changes?.from?.[0] || pkg.number))}">Цей пакет у чинних вимогах ${packageState.currentYear} →</a>` : "";
  container.innerHTML = `
    <div class="outline-number">ПАКЕТ ${escapeHtml(pkg.number)}</div>
    <div class="outline-title">
      <h2>${escapeHtml(pkg.title)}</h2>
      <button class="copy-title-btn" type="button"
        title="Скопіювати назву для листа: перша велика, решта малі"
        aria-label="Скопіювати назву пакета у форматі листа">⧉</button>
    </div>
    <button class="outline-link all-link ${packageState.selectedSection === allSection ? "active" : ""}" data-all="1">Весь пакет одним текстом <span>розділів: ${pkg.units.reduce((a, u) => a + u.sections.length, 0)}</span></button>
    <div class="tag-row">${pkg.tags.map((tag) => `<span class="package-tag">${escapeHtml(tag)}</span>`).join("")}</div>
    ${changes?.title_was ? `<p class="ch-title-was">Назва у ${packageState.changes.from} році: ${escapeHtml(changes.title_was)}</p>` : ""}
    ${units}
    ${hasPidriad(pkg) ? `<div class="unit-heading linked-heading">Підряд</div>
    <button class="outline-link linked-link ${packageState.selectedSection === pidriadSection ? "active" : ""}" data-pidriad="1">${escapeHtml(pidriadSection.label)} <span>${pkg.subcontract.length}</span></button>` : ""}
    ${yearLinks}
    ${pkg.pilot || nextYear() ? "" : `<div class="unit-heading linked-heading">Пов'язані документи</div>
    ${LINKED_SECTIONS.map((s) => {
      const n = linkedCount(pkg, s.key);
      return `<button class="outline-link linked-link ${s === packageState.selectedSection ? "active" : ""}"
        data-linked="${s.key}">${escapeHtml(s.label)} <span>${n === null ? "…" : n}</span></button>`;
    }).join("")}`}`;
  container.querySelector("[data-approval]")?.addEventListener("click", () => openApproval(pkg));
  container.querySelector("[data-dogovir]")?.addEventListener("click", () => openDogovir(pkg));
  container.querySelector("[data-pidriad]")?.addEventListener("click", () => {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = pidriadSection;
    renderOutline();
    renderReader();
    updateUrl();
    if (window.innerWidth <= 820) byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  container.querySelector("[data-all]")?.addEventListener("click", () => {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = allSection;
    renderOutline();
    renderReader();
    updateUrl();
    if (window.innerWidth <= 820) byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  container.querySelector("[data-left]")?.addEventListener("click", () => {
    packageState.selectedUnit = pkg.units[0];
    packageState.selectedSection = leftSection(pkg);
    renderOutline();
    renderReader();
    updateUrl();
    if (window.innerWidth <= 820) byId("packageReader").scrollIntoView({ behavior: "smooth", block: "start" });
  });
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

let readerKey = "";
function renderReader() {
  const container = byId("packageReader");
  const pkg = packageState.selected;
  const section = packageState.selectedSection;
  // Читалка прокручується сама: новий розділ відкриваємо з початку, а не з місця попереднього
  const key = `${pkg ? pkgKey(pkg) : ""}|${section?.key || ""}|${packageState.selectedUnit?.id || ""}`;
  if (key !== readerKey) { readerKey = key; container.scrollTop = 0; }
  document.querySelector(".packages-layout")?.classList.toggle("ap-mode", Boolean(section) && section === approvalSection);
  if (!pkg || !section) {
    container.classList.add("reader-empty");
    container.innerHTML = "<p>Оберіть пакет, щоб переглянути його вимоги.</p>";
    return;
  }
  container.classList.remove("reader-empty");
  if (section === approvalSection && hasApproval()) {
    const draw = () => {
      container.innerHTML = PMG_APPROVAL.render(packageState.approval,
        { selected: pkg.number, year: packageState.year, filter: packageState.approvalFilter || "" });
      container.querySelectorAll("[data-ap-filter]").forEach((button) => button.addEventListener("click", () => {
        packageState.approvalFilter = button.dataset.apFilter;
        draw();
      }));
      container.querySelector(".ap-selected")?.scrollIntoView({ block: "nearest" });
    };
    draw();
    return;
  }
  if (pkg.absent) {
    const into = pkg.absent.into ? packageState.data.packages.find((other) => other.number === pkg.absent.into) : null;
    container.innerHTML = `
      <h2>У вимогах ${packageState.year} року цього пакета немає</h2>
      <p class="reader-context">Пакет ${escapeHtml(pkg.number)} · ${escapeHtml(pkg.title)}</p>
      <div class="source-heading">${escapeHtml(pkg.absent.note[0].toUpperCase() + pkg.absent.note.slice(1))}.</div>
      <div class="package-actions">
        <a class="action primary" href="index.html?package=${encodeURIComponent(pkg.number)}">Вимоги пакета ${escapeHtml(pkg.number)} на ${packageState.currentYear} рік</a>
        ${into ? `<a class="action" href="index.html?year=${packageState.year}&package=${encodeURIComponent(into.number)}">Пакет ${escapeHtml(into.number)} на ${packageState.year} рік</a>` : ""}
        ${into && pkg.absent.left_out ? `<a class="action" href="index.html?year=${packageState.year}&package=${encodeURIComponent(into.number)}&section=_left">Що не перенесено: ${pkg.absent.left_out}</a>` : ""}
      </div>`;
    return;
  }
  if (section === allSection) {
    renderAll(container, pkg);
    return;
  }
  if (section === pidriadSection) {
    renderPidriad(container, pkg);
    return;
  }
  if (section === dogovirSection && hasDogovir()) {
    renderDogovir(container, pkg);
    return;
  }
  if (section.key === "_left") {
    const groups = pkgChanges(pkg)?.left_out || [];
    container.innerHTML = `
      <h2>${escapeHtml(section.label)}</h2>
      <p class="reader-context">Пакет ${escapeHtml(pkg.number)} · пункти вимог ${packageState.changes.from} року з пакетів, що увійшли до цього, для яких у його тексті на ${packageState.year} рік немає ні такого самого, ні близького за текстом пункту. Це порівняння рядків, а не висновок, що послугу чи вимогу скасовано.</p>
      ${groups.map((group) => `<section class="ch-left-group">
        <h3>Пакет ${escapeHtml(group.number)}. ${escapeHtml(letterCaseTitle(group.title))} <a href="index.html?package=${encodeURIComponent(group.number)}">вимоги ${packageState.changes.from} →</a></h3>
        <div class="requirement-list">${group.items.map((item, index) => `${index === 0 || group.items[index - 1].section !== item.section ? `<div class="ch-left-section">${escapeHtml(item.section)}</div>` : ""}
          <div class="requirement-item ch-del"><span class="requirement-marker">${escapeHtml(item.marker)}</span>
          <span class="requirement-text"><del>${escapeHtml(item.text)}</del></span></div>`).join("")}</div>
      </section>`).join("")}`;
    return;
  }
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
  const changes = sectionChanges(pkg, packageState.selectedUnit, section);
  const items = section.items.length || (changes && changes.rows.length)
    ? `<div class="requirement-list">${renderItems(section, query, link, changes)}</div>`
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

  if (nextYear()) {
    const heading = changes?.heading
      ? changes.heading.map(([op, text]) => (op === 0 ? highlight(text, query)
        : op > 0 ? `<ins>${highlight(text, query)}</ins>` : `<del>${escapeHtml(text)}</del>`)).join("")
      : highlight(section.source_heading, query);
    const unitChanges = pkgChanges(pkg)?.units[pkg.units.indexOf(packageState.selectedUnit)];
    const gone = (unitChanges?.gone || []).map((old) =>
      `<a class="law-related-link ch-gone" href="index.html?package=${encodeURIComponent(pkg.number)}&section=${encodeURIComponent(old.key)}">
        <strong><del>${escapeHtml(old.heading || old.label)}</del></strong>
        <span>був у вимогах ${packageState.changes.from} року · рядків: ${old.items} · відкрити там →</span></a>`).join("");
    const n = changes ? textChanges(changes.rows) : 0;
    const levels = changes ? changes.rows.length - n : 0;
    container.innerHTML = `
      <h2>${escapeHtml(section.label)}</h2>
      <p class="reader-context">${escapeHtml(context)} · вимоги на ${packageState.year} рік${changes ? ` · ${changes.new ? `розділу у ${packageState.changes.from} році не було` : n || levels ? `змін тексту: ${n}${levels ? `, позначок рівня вимоги: ${levels}` : ""}` : "без змін"}` : ""}</p>
      ${section.source_heading ? `<div class="source-heading ${changes?.heading ? "ch-mod" : ""}">${heading}${dgLine(section._dgh, true)}</div>` : ""}
      ${items}
      <div class="package-actions">
        <a class="action primary" href="${escapeHtml(pkg.source_href)}" target="_blank" rel="noopener">Оригінал на сайті НСЗУ (DOCX)</a>
        <a class="action" href="index.html?package=${encodeURIComponent(pkg.number)}&section=${encodeURIComponent(section.key)}">Цей розділ у вимогах ${packageState.currentYear}</a>
      </div>
      ${gone ? `<section class="related-explanations"><h3>Розділи, яких у вимогах ${packageState.year} року немає</h3>${gone}</section>` : ""}`;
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

// Весь пакет: розділи згорнутими блоками; за пошуком відкриті ті, де є збіг
function renderAll(container, pkg) {
  const query = queryText();
  const blocks = pkg.units.map((unit) => `
    ${pkg.units.length > 1 ? `<h3 class="all-unit">${escapeHtml(unit.label)}</h3>` : ""}
    ${unit.sections.map((section) => {
      const changes = sectionChanges(pkg, unit, section);
      const items = section.items.length || (changes && changes.rows.length)
        ? `<div class="requirement-list">${renderItems(section, query, sectionLinks(pkg, section), changes)}</div>`
        : "<p>Окремі пункти у цьому розділі не виділено.</p>";
      const open = query && sectionMatches(section);
      return `<details class="all-sec"${open ? " open" : ""}><summary>${escapeHtml(section.label)} <span>${section.items.length}</span>${outlineBadge(pkg, unit, section)}</summary>
        ${section.source_heading ? `<div class="source-heading">${highlight(section.source_heading, query)}</div>` : ""}${items}</details>`;
    }).join("")}`).join("");
  container.innerHTML = `
    <h2>Весь пакет ${escapeHtml(pkg.number)}</h2>
    <p class="reader-context">${escapeHtml(letterCaseTitle(pkg.title))}${nextYear() ? ` · вимоги на ${packageState.year} рік` : ""}</p>
    <div class="all-actions">
      <button type="button" data-all-open="1">Розгорнути все</button>
      <button type="button" data-all-open="0">Згорнути все</button>
    </div>
    ${blocks}`;
  container.querySelectorAll("[data-all-open]").forEach((button) => button.addEventListener("click", () => {
    const open = button.dataset.allOpen === "1";
    container.querySelectorAll("details.all-sec").forEach((d) => { d.open = open; });
    if (!open) container.scrollTop = 0;
  }));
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
  // Який рік показуємо: чинний або той, що в адресі, якщо для нього вже є набір вимог
  const yearsData = await PMG_YEAR.load();
  packageState.currentYear = PMG_YEAR._pure.currentOf(yearsData).year;
  packageState.years = yearsData.years.filter((y) => y.files && y.files.packages && y.year >= packageState.currentYear).map((y) => y.year);
  packageState.year = packageState.years.includes(YEAR_PARAM) ? YEAR_PARAM : packageState.currentYear;
  packageState.showChanges = new URLSearchParams(location.search).get("changes") !== "0";
  const [packagesResponse, docsResponse, decLinksResponse] = await Promise.all([
    PMG_YEAR.url("packages", packageState.year).then((url) => fetch(`${url}?v=${PKG_V}`)),
    // Індекс без search_text (0,7 МБ замість 2,7) — тут потрібні лише назви
    // й прив'язки роз'яснень до пакетів
    fetch("../data/documents_index.json")
      .then((r) => { if (!r.ok) throw new Error("no index"); return r; })
      .catch(() => fetch("../data/documents.json")),
    fetch("../dec/data/package_dec_links.json").catch(() => null),
  ]);
  packageState.data = await packagesResponse.json();

  // Пілоти йдуть після пакетів ПМГ — окремою групою в переліку
  // …але лише в чинному році: у вимогах наступного року пілотів немає, натомість є шар змін
  const pilots = nextYear() ? [] : await loadPilots();
  packageState.pilotCount = pilots.length;
  packageState.data.packages = packageState.data.packages.concat(pilots);
  if (nextYear()) {
    try {
      packageState.changes = await (await fetch(`${await PMG_YEAR.url("packages_changes", packageState.year)}?v=${PKG_V}`)).json();
      // Пакети попереднього року, яких серед вимог цього року немає, — окремими картками в кінці
      packageState.absentCount = packageState.changes.absent.length;
      packageState.data.packages = packageState.data.packages.concat(packageState.changes.absent.map((absent) => ({
        number: absent.number, key: `absent-${absent.number}`, title: absent.title, tags: [], absent,
        related_document_ids: [], search_text: absent.title.toLowerCase(),
        units: [{ id: "unit-1", label: "", sections: [{ key: "absent", label: `У вимогах ${packageState.year} року немає`,
          source_heading: "", items: [{ text: absent.note, marker: "", level: 0 }] }] }],
      })));
    } catch (error) {
      console.warn("Не вдалося підвантажити зміни вимог.", error);
    }
    try {
      packageState.approval = await (await fetch(await PMG_YEAR.url("approval", packageState.year))).json();
    } catch (error) {
      console.warn("Не вдалося підвантажити етапи погодження.", error);
    }
    try {
      packageState.dogovir = await (await fetch(`${await PMG_YEAR.url("dogovir_links", packageState.year)}?v=${DG_V}`)).json();
      attachDogovir();
    } catch (error) {
      packageState.dogovir = null;
      console.warn("Не вдалося підвантажити пункти договору.", error);
    }
    document.title = document.title.replace(packageState.currentYear, packageState.year);
    const overline = document.querySelector(".package-hero .overline");
    if (overline) overline.textContent = `Вимоги до надавачів на ${packageState.year} рік · оприлюднено НСЗУ`;
  }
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
  // «Договір: п. …» біля вимоги: клік показує текст пункту під рядком, другий клік — ховає
  byId("packageReader").addEventListener("click", (event) => {
    const ref = event.target.closest(".dg-ref");
    if (ref) { dgToggle(ref); return; }
    if (event.target.closest("[data-open-dogovir]")) openDogovir();
  });
  renderStats();
  renderTags();
  packageState.visible = packageState.data.packages;
  const wantedPkg = params.get("package");
  const initial = packageState.data.packages.find((pkg) => pkgKey(pkg) === wantedPkg)
    || packageState.data.packages.find((pkg) => pkg.number === wantedPkg)
    || packageState.data.packages[0];
  selectPackage(initial, params.get("section") || "", params.get("unit") || "");
  renderYearBar();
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
