/* Паспорт коду НК 026 (пробний, 25.12.2026): що це за втручання, оригінальна назва ACHI, рубрика, «не плутати».
   Дані ведуться руками в data/nk026_passport.json, кожну картку звіряє експерт з кодування.
   Модуль лише малює: PMG_CODE_PASSPORT.load() → get(code) → title / head / body. Коду без картки не вигадує нічого. */
(function () {
  'use strict';
  const V = '20261226f';
  const base = (document.currentScript && document.currentScript.src) || '';
  let data = null, loading = null;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function load() {
    if (!loading) {
      const url = base ? new URL('data/nk026_passport.json?v=' + V, base).href : 'data/nk026_passport.json?v=' + V;
      loading = fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then((d) => { data = d; return d; }).catch(() => { loading = null; return null; });
    }
    return loading;
  }
  const get = (code) => (data && data.cards[code]) || null;
  /** Назва для заголовка: правильна, якщо у виданні помилка. */
  const title = (code, printed) => { const p = get(code); return p ? (p.fix ? p.fix.name : p.clean || printed) : printed; };
  const copyText = (code, printed) => { const p = get(code);
    return p && p.fix ? `${code} — ${p.fix.name} (у виданні НК 026:2021 надруковано: «${printed}»)` : `${code} — ${title(code, printed)}`; };

  /** Одразу під назвою: англійська назва й попередження про помилку видання. */
  function head(code, printed) {
    const p = get(code);
    if (!p) return '';
    return `<div class="cp-en" lang="en" title="Назва в оригіналі, ACHI">${esc(p.en)}</div>` +
      (p.fix ? `<p class="cp-warn"><b>⚠ Помилка видання.</b> У НК 026:2021 надруковано «${esc(printed)}».
        Назву вище взято з ${esc(p.fix.by)}.</p>` : '');
  }

  /** Що це за втручання й межі коду. nameOf(code) дає назву сусіднього коду. */
  function body(code, nameOf) {
    const p = get(code);
    if (!p) return '';
    const b = data.blocks[p.b];
    const list = (h, a) => (a ? `<p class="cp-line"><b>${h}:</b> ${a.map(esc).join('; ')}.</p>` : '');
    // повний код — кнопка; «96199-xx» чи «рубрика 1679» — текст
    const row = ([t, c]) => `<li>${esc(t)} → ${/^\d{5}-\d\d$/.test(c) ? `<button class="cp-code" type="button" data-goto="${esc(c)}"
      title="${esc(title(c, nameOf ? nameOf(c) : ''))}">${esc(c)}</button>` : esc(c)}</li>`;
    const no = (p.no || []).map(row).join(''), also = (p.also || []).map(row).join('');
    const src = [...new Set([p.rule].concat((p.no || []).concat(p.also || []).map((x) => x[2])).filter(Boolean))].join('; ');
    const steps = (p.steps || []).length ? `<p class="cp-line"><b>Як це зазвичай роблять</b>
      <span class="cp-hint">опис порталу, в ACHI та НК 026 його немає; виділено дію, що відповідає назві коду</span></p>
      <ol class="cp-steps">${p.steps.map((t) => (t[0] === '*' ? `<li class="key">${esc(t.slice(1))}</li>` : `<li>${esc(t)}</li>`)).join('')}</ol>${p.anest ? `<p class="cp-hint">${esc(data.anest)}${p.anest === 1 ? ' ' + esc(data.anest9) : ''}</p>` : ''}` : '';
    return `<div class="reader-block cp">
      <h3>Що це <span class="src">пояснення порталу за ACHI, не текст класифікатора і не вимога НСЗУ</span></h3>
      <p class="cp-what">${esc(p.what)}</p>
      <div class="cp-tags">${p.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
      ${steps}
      ${list('Інші назви', p.syn)}${list('Сюди входить', p.inc)}
      ${also ? `<p class="cp-line"><b>Кодують також, якщо роблять:</b></p><ul class="cp-no">${also}</ul>` : ''}
      ${p.sep ? `<p class="cp-line"><b>Окремо не кодують:</b> ${esc(p.sep)}</p>` : ''}
      ${p.omit ? `<p class="cp-line"><b>Коли код не вказують:</b> ${esc(p.omit)}</p>` : ''}
      ${no ? `<p class="cp-line"><b>Не плутати:</b></p><ul class="cp-no">${no}</ul>` : ''}
      <details class="cp-more"><summary>Рубрика ACHI, джерела й застереження</summary>
        ${b ? `<p>Рубрика ${esc(p.b)}: ${esc(b[1])} <span lang="en">(${esc(b[0])})</span>.</p>` : ''}
        ${p.status ? `<p>${esc(p.status)}</p>` : ''}${p.note ? `<p>${esc(p.note)}</p>` : ''}
        <p>Межі коду: ${esc(src)}. НК 026:2021 зроблено з 10-го видання ACHI, тому правила пізніших видань довідкові.
          Назви й рубрики: ${esc(data.source)}. Межі кодів також: ${esc(data.rules_source)}.</p>
        ${p.steps ? `<p>${p.src.length ? `Опис дій складено за: ${p.src.map((i) => data.steps_source[i]).map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`).join('; ')}. Частину звичайних кроків описано без окремого джерела.` : 'Дії описано загально, без окремого джерела.'}</p>` : ''}
      </details>
    </div>`;
  }
  window.PMG_CODE_PASSPORT = { load, get, title, copyText, head, body };
})();
