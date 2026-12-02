// ═══════════════════════════════════════════════════════════════
// Паспорт пакета · блок «Потреба: дані канцер-реєстру» (02.12.2026)
//
// Дані — відкрита статистика Національного канцер-реєстру України
// (ncru.unci.org.ua, Національний інститут раку). Знімок на полицю робить
// tools/ncru_fetch.py, набір збирає tools/build_passport_ncru.py →
// passport/data/ncru/ncru.json (набір passport_ncru у реєстрі джерел).
// Який пакет з якою локалізацією пов'язаний і чому — перелік PACKAGES у збирачі.
//
// Блок є лише в онкологічних пакетах; в інших ряд сховано. Іде за зрізом панелі
// «Як працює пакет»: вибрали область на карті — числа стають обласними.
// Перемальовує його сама панель (draw()). Стилі — картки «Звіт НСЗУ» (regional.css).
//
// Реєстр рахує людей за місцем постійної реєстрації, пакет — послуги за закладом.
// Тому тут немає жодного дробу «послуги на випадок»: числа лише стоять поруч.
// ═══════════════════════════════════════════════════════════════
(function () {
  "use strict";

  const N = { d: null, p: null, pkg: null, failed: false };
  const NB = " ";

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => Math.round(v).toLocaleString("uk-UA");
  const pc = (v) => v.toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + NB + "%";

  function oblName(o) {
    if (!o) return "Україна";
    if (o === "М.КИЇВ") return "м. Київ";
    if (o === "М.СЕВАСТОПОЛЬ") return "м. Севастополь";
    if (o === "АВТОНОМНА РЕСПУБЛІКА КРИМ") return "АР Крим";
    return o.toLowerCase().replace(/(^|[-\s])(\S)/gu, (m, p, ch) => p + ch.toUpperCase()) + " область";
  }
  const scope = () => (window.AnalyticsPanel && window.AnalyticsPanel.state && window.AnalyticsPanel.state.scope) || {};

  function load() {
    if (!N.p) {
      N.p = fetch("data/ncru/ncru.json").then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((d) => { N.d = d; N.failed = !d; draw(); return d; });
    }
    return N.p;
  }

  function render(pkgNum) {
    N.pkg = String(pkgNum);
    draw();
    load();
  }

  /** Значення показника: [число, оперативне?] або null. */
  const cell = (site, reg, metric, year) => {
    const m = (((N.d.data[site] || {})[reg] || {})[metric] || {})[String(year)];
    return m ? { v: m[0], op: Boolean(m[1]) } : null;
  };
  const COUNT = ["incidence_cases", "mortality_cases", "prevalence_count", "prevalence_5y_count"];
  const SHARE = ["stage_1", "stage_2", "stage_3", "stage_4", "stage_unknown", "screening_detected", "treated", "mortality_1y", "morph_verified"];
  const isCount = (m) => COUNT.includes(m);
  const show = (c, m) => (c ? esc(isCount(m) ? num(c.v) : pc(c.v)) : "—");

  /** Останній рік, де показник є; final — лише уточнені дані. */
  function lastYear(site, reg, metric, final) {
    const ys = N.d.years.filter((y) => { const c = cell(site, reg, metric, y); return c && (!final || !c.op); });
    return ys.length ? ys[ys.length - 1] : null;
  }

  function yearsTable(site, reg, metrics, title, note) {
    const Y = N.d.years.filter((y) => metrics.some((m) => cell(site, reg, m, y)));
    if (!Y.length) return "";
    const opYear = (y) => { const c = cell(site, reg, "incidence_cases", y); return c && c.op; };
    return `<section class="rg-sec"><h5>${esc(title)}</h5>
      <div class="ap-table-wrap"><table class="ap-table rg-tbl">
        <thead><tr><th></th>${Y.map((y) => `<th class="n">${y}${opYear(y) ? "<small>оперативні</small>" : ""}</th>`).join("")}</tr></thead>
        <tbody>${metrics.map((m) => `<tr><th scope="row">${esc(N.d.metrics[m])}</th>${Y.map((y) => `<td class="n">${show(cell(site, reg, m, y), m)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>
      ${note ? `<p class="rg-note">${esc(note)}</p>` : ""}
    </section>`;
  }

  /* ── Одна локалізація: ряди за роками ─────────────────────────── */
  function oneSite(site, reg) {
    const yf = lastYear(site, reg, "incidence_cases", true);
    if (!yf) return `<p class="rg-empty">У статистиці реєстру за ${esc(N.d.years[0])}–${esc(N.d.years[N.d.years.length - 1])} роки даних за цим регіоном немає.</p>`;
    const inc = cell(site, reg, "incidence_cases", yf);
    const yp = lastYear(site, reg, "prevalence_count");
    const prev = yp ? cell(site, reg, "prevalence_count", yp) : null;
    const ys = lastYear(site, reg, "stage_1");
    const st = ys ? [1, 2, 3, 4].map((i) => cell(site, reg, "stage_" + i, ys)) : null;
    const lead = `У ${esc(yf)} році — ${esc(num(inc.v))} нових випадків`
      + (prev ? `; на обліку на кінець ${esc(yp)} року — ${esc(num(prev.v))}` : "") + "."
      + (st && st.every(Boolean) ? ` На I–II стадії виявлено ${esc(pc(st[0].v + st[1].v))} випадків, на III–IV — ${esc(pc(st[2].v + st[3].v))} (${esc(ys)}).` : "");
    return `<p class="rg-lead">${lead}</p>
      ${yearsTable(site, reg, COUNT, "Захворіли, померли, перебувають на обліку")}
      ${yearsTable(site, reg, SHARE, "Виявлення й лікування, частка нових випадків",
        "Стадії — частка всіх нових випадків; решта до 100 % — випадки, які не підлягають стадіюванню.")}`;
  }

  /* ── Кілька локалізацій (пакет 38): рядок на локалізацію ───────── */
  function manySites(sites, reg) {
    const yf = lastYear(sites[0], reg, "incidence_cases", true);
    if (!yf) return `<p class="rg-empty">У статистиці реєстру даних за цим регіоном немає.</p>`;
    const yp = lastYear(sites[0], reg, "prevalence_count");
    const cols = [["incidence_cases", yf - 1], ["incidence_cases", yf], ["mortality_cases", yf]];
    if (yp) cols.push(["prevalence_count", yp]);
    cols.push(["treated", yf]);
    const head = { incidence_cases: "Нові випадки", mortality_cases: "Померли", prevalence_count: "На обліку на кінець", treated: "Спеціальне лікування" };
    const sum = (m, y) => {
      const cs = sites.map((s) => cell(s, reg, m, y));
      return cs.every(Boolean) ? { v: cs.reduce((a, c) => a + c.v, 0) } : null;
    };
    const tot = sum("incidence_cases", yf);
    return `${tot ? `<p class="rg-lead">У ${esc(yf)} році — ${esc(num(tot.v))} нових випадків за цими рубриками${yp && sum("prevalence_count", yp) ? `; на обліку на кінець ${esc(yp)} року — ${esc(num(sum("prevalence_count", yp).v))}` : ""}.</p>` : ""}
      <section class="rg-sec"><div class="ap-table-wrap"><table class="ap-table rg-tbl">
        <thead><tr><th>Рубрика бюлетеня</th>${cols.map(([m, y]) => `<th class="n">${esc(head[m])}<small>${y}</small></th>`).join("")}</tr></thead>
        <tbody>${sites.map((s) => `<tr><th scope="row">${esc(N.d.sites[s])}</th>${cols.map(([m, y]) => `<td class="n">${show(cell(s, reg, m, y), m)}</td>`).join("")}</tr>`).join("")}
          <tr><th scope="row">Разом</th>${cols.map(([m, y]) => `<td class="n">${isCount(m) ? show(sum(m, y), m) : ""}</td>`).join("")}</tr></tbody>
      </table></div></section>`;
  }

  function draw() {
    const box = $("apNcru");
    if (!box) return;
    const row = box.closest(".ap-row");
    const p = N.pkg;
    const link = N.d && p ? N.d.packages[p] : null;
    // Ряд є лише там, де пакет пов'язано з локалізацією; до приходу даних теж сховано
    if (row) row.hidden = !link;
    if (!link) { box.innerHTML = ""; return; }
    const s = scope(), obl = s.obl || null, reg = obl || "UA";
    const src = N.d.source;
    const below = s.hrom || s.place;
    const sites = link.sites;
    const what = sites.length === 1 ? N.d.sites[sites[0]] : "онкогематологічні рубрики";
    let body;
    try { body = sites.length === 1 ? oneSite(sites[0], reg) : manySites(sites, reg); }
    catch (e) { console.warn("канцер-реєстр:", e); body = `<p class="ap-empty">Дані канцер-реєстру не вдалося показати.</p>`; }
    box.innerHTML = `
      <header class="ap-card-h">
        <h4>Потреба за даними канцер-реєстру: ${esc(oblName(obl))}</h4>
        <p class="ap-prov">${esc(what)} · <a href="${esc(src.url)}" target="_blank" rel="noopener">Національний канцер-реєстр України</a>${src.bulletin ? `, <a href="${esc(src.bulletin_url)}" target="_blank" rel="noopener">бюлетень №${NB}${esc(src.bulletin)}</a>` : ""} · знімок від ${esc(src.fetched)}${src.license ? ` · ліцензія ${esc(src.license)}` : ""} · обидві статі${below ? " · нижче області реєстр даних не подає — показано область" : ""}</p>
      </header>
      ${body}
      <p class="rg-note">${esc(link.why)}</p>
      <p class="rg-note">З 2022 року — без тимчасово окупованих територій і територій, де ведуться бойові дії. Стадії, пацієнти на обліку й роки з позначкою «оперативні» — попередні дані, їх уточнить наступний бюлетень.</p>
      <p class="rg-note">Реєстр рахує людей за місцем постійної реєстрації, пакет — послуги за закладом, де їх надано. Ці числа — орієнтир потреби поруч з обсягами пакета, ділити одне на одне не можна.</p>`;
  }

  window.PkgNcru = { render, draw };
})();
