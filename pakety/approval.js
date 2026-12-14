/* Етапи погодження ПМГ-2027: пакети та постанова (з 14.12.2026).
   Схему малює вкладка «Пакети 2027» навігатора (index.html?year=2027&section=_approval).
   Дані — лише набір pakety/data/approval_2027.json (ключ `approval` року в data/pmg_years.json),
   його збирає tools/pmg2027_package_map.py з листів НСЗУ й МОЗ. Сторінка нічого не вирішує сама:
   етап, результат і документ-підстава — як записано в наборі. Новий лист = правка збирача. */
(function () {
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const dateUa = (iso) => String(iso || "").slice(0, 10).split("-").reverse().join(".");

  // Поточний стан пакета → підпис фільтра й клас кольору
  const STATES = {
    approved: { label: "Погоджено МОЗ", cls: "ok" },
    awaited: { label: "МОЗ чекає проєкт", cls: "wait" },
    unresolved: { label: "Погодження не підтверджено", cls: "ask" },
  };
  // Результат документа щодо пакета → клас клітинки
  const RESULT = {
    sent: "sent", published: "ok", approved: "ok", no_remarks: "ok",
    remarks: "warn", awaited: "wait", not_mentioned: "none",
  };

  function packageOf(data, number) {
    return (data?.packages || []).find((p) => p.number === String(number)) || null;
  }

  // Короткий рядок стану для бічної панелі пакета
  function badge(data, number) {
    const p = packageOf(data, number);
    if (!p) return "";
    const st = STATES[p.state] || { cls: "none" };
    return `<span class="ap-dot ap-${st.cls}" aria-hidden="true"></span>${esc(p.state_label)}`;
  }

  function cell(p, step, docs, label) {
    const events = p.events.filter((e) => e.step === step);
    if (!events.length) return `<td class="ap-cell ap-empty" data-step="${step}" data-label="${step} · ${esc(label)}"><span class="ap-mark">—</span></td>`;
    return `<td class="ap-cell" data-step="${step}" data-label="${step} · ${esc(label)}">${events.map((e) => {
      const doc = docs[e.doc_id];
      const text = e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.text)}</a>` : esc(e.text);
      return `<div class="ap-ev ap-${RESULT[e.result] || "none"}" title="${esc(doc ? doc.doc : "")}">
        <span class="ap-mark" aria-hidden="true"></span><span class="ap-ev-text">${text}<small>${dateUa(e.date)}</small></span></div>`;
    }).join("")}</td>`;
  }

  function actChain(act) {
    const step = (s) => `<li class="ap-act-step ap-act-${s.state === "done" ? "done" : "pending"}">
      <b>${esc(s.label)}</b><span>${esc(s.doc)}</span>${s.date && !String(s.doc).includes(dateUa(s.date)) ? `<small>${dateUa(s.date)}</small>` : ""}</li>`;
    return `<section class="ap-act" aria-label="Постанова на 2027 рік">
      <h3>Постанова</h3>
      <p class="ap-act-title">${esc(act.title)}</p>
      <ol class="ap-act-steps">${act.steps.map(step).join("")}</ol>
      ${(act.related || []).map((r) => `<p class="ap-act-related"><span class="ap-dot ap-${r.state === "done" ? "ok" : "wait"}" aria-hidden="true"></span>
        <b>${esc(r.label)}:</b> ${esc(r.doc)}</p>`).join("")}
      ${act.about ? `<p class="ap-note">${esc(act.about)}</p>` : ""}
    </section>`;
  }

  /* Схема цілком: постанова, етапи, таблиця 40 пакетів. opts.selected — номер пакета, рядок якого
     підсвітити; opts.filter — стан, за яким фільтрувати таблицю ("" — усі). */
  function render(data, opts = {}) {
    if (!data) return "<p>Не вдалося завантажити етапи погодження.</p>";
    const docs = Object.fromEntries(data.docs.map((d) => [d.id, d]));
    const filter = opts.filter || "";
    const rows = data.packages.filter((p) => !filter || p.state === filter);
    const selected = String(opts.selected || "");
    const chips = [["", `Усі ${data.packages.length}`]].concat(Object.entries(STATES)
      .filter(([key]) => data.counts[key])
      .map(([key, st]) => [key, `${st.label} ${data.counts[key]}`]));
    const stepsHead = data.steps.map((s) => {
      const list = data.docs.filter((d) => d.step === s.step);
      return `<th scope="col" data-step="${s.step}"><span class="ap-step-no">${s.step}</span>${esc(s.label)}
        <small>${list.map((d) => dateUa(d.date)).join(" · ")}</small></th>`;
    }).join("");
    const pkgRows = rows.map((p) => {
      const st = STATES[p.state] || { label: p.state_label, cls: "none" };
      const href = `index.html?year=${encodeURIComponent(opts.year || "")}&package=${encodeURIComponent(p.number)}`;
      return `<tr class="ap-row ${p.number === selected ? "ap-selected" : ""}" data-state="${esc(p.state)}">
        <th scope="row" class="ap-pkg"><a href="${esc(href)}"><b>${esc(p.number)}</b> ${esc(p.title)}</a>
          ${p.absorbs.length ? `<small>з інтегрованими ${esc(p.absorbs.join(", "))}</small>` : ""}</th>
        ${data.steps.map((s) => cell(p, s.step, docs, s.label)).join("")}
        <td class="ap-state ap-${st.cls}"><b><span class="ap-dot ap-${st.cls}" aria-hidden="true"></span>${esc(p.state_label)}</b>
          <span class="ap-basis">${esc(p.basis)}</span>
          ${p.question ? `<span class="ap-question">${esc(p.question)}</span>` : ""}</td>
      </tr>`;
    }).join("");
    const docList = data.docs.map((d) => `<li><span class="ap-step-no">${d.step}</span>
      <b>${dateUa(d.date)} · ${esc(d.who)}.</b> ${esc(d.kind)} — ${esc(d.doc)}${d.note ? `<small>${esc(d.note)}</small>` : ""}</li>`).join("");
    const merged = (data.merged || []).map((m) => m.number).join(", ");
    return `
      <h2>Етапи погодження ПМГ-2027: пакети та постанова</h2>
      <p class="reader-context">Стан на ${dateUa(data.as_of)} · хід погодження проєктів умов закупівлі та специфікацій на 2027 рік з МОЗ за листами НСЗУ й МОЗ. Зміст проєктів тут не тлумачиться. Чинні вимоги — 2026 року.</p>
      ${actChain(data.act)}
      <section class="ap-packages" aria-label="Пакети 2027 року">
        <h3>Пакети: ${data.counts.packages} у проєкті 2027 року</h3>
        <ol class="ap-flow">${data.steps.map((s) => `<li><span class="ap-step-no">${s.step}</span>${esc(s.label)}</li>`).join("")}</ol>
        <div class="ap-chips" role="group" aria-label="Фільтр за станом">${chips.map(([key, label]) =>
          `<button type="button" class="scope-chip ${key === filter ? "active" : ""}" data-ap-filter="${esc(key)}">${esc(label)}</button>`).join("")}</div>
        <div class="ap-legend"><span class="ap-ev ap-sent"><span class="ap-mark"></span>подано</span>
          <span class="ap-ev ap-warn"><span class="ap-mark"></span>зауваження</span>
          <span class="ap-ev ap-ok"><span class="ap-mark"></span>погоджено / без зауважень / оприлюднено</span>
          <span class="ap-ev ap-wait"><span class="ap-mark"></span>МОЗ чекає проєкт</span></div>
        <div class="ap-table-wrap"><table class="ap-table">
          <thead><tr><th scope="col">Пакет</th>${stepsHead}<th scope="col">Поточний стан і підстава</th></tr></thead>
          <tbody>${pkgRows || `<tr><td colspan="${data.steps.length + 2}">Немає пакетів у цьому стані.</td></tr>`}</tbody>
        </table></div>
        ${merged ? `<p class="ap-note">Пакети 2026 року ${esc(merged)} як окремі в проєкті 2027 року не подавались: їх інтегровано до пакета 9.</p>` : ""}
      </section>
      <section class="ap-docs" aria-label="Документи">
        <h3>Документи-підстави</h3>
        <ol>${docList}</ol>
      </section>`;
  }

  window.PMG_APPROVAL = { render, badge, packageOf, STATES };
})();
