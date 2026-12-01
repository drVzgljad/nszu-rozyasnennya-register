/* Розрахунок пролікованого випадку за пунктом 38 глави 3 розділу II Порядку.
 *
 * Один модуль на весь портал. До 17.08.2026 та сама формула жила в трьох
 * місцях — drg.js, koduvannia.js і pilot-koduvannia.js, — причому в різній
 * повноті: у пілоті й у «Кодуванні» не було ні додаткових коефіцієнтів, які
 * постанова ДОДАЄ до ваги, ні оплати від базової ставки на добу. Зміниться
 * ставка чи частка застосування — правити треба було б у трьох файлах, і
 * якесь одне місце неминуче лишилося б зі старим числом. Аудит
 * «Довідники → кодування» позначив це як дефект Б1.
 *
 * Модуль без DOM і без залежностей: приймає групу, контекст довідника і стан
 * перемикачів, повертає суму РАЗОМ із кроками — щоб інтерфейс показував не
 * магічне число, а ланцюжок, який експерт звіряє очима по тексту постанови.
 *
 * Підключати ЗВИЧАЙНИМ тегом script перед скриптом розділу.
 */
(function (root) {
  'use strict';

  const fmtDefault = (n) => (n === null || n === undefined ? '—'
    : n.toLocaleString('uk-UA', { maximumFractionDigits: 4 }));

  /**
   * @param {object} g      група ДСГ: {c, a, k:[вага, дод.діти, дод.травми]}
   * @param {object} ctx    довідник: {rate, factors, appendixLabel, appendixCols}
   * @param {object} state  стан перемикачів, ключ — id фактора
   * @returns {{g, rate, weight, adjust, total, steps, unknown, perDay, grand}}
   */
  function calcCase(g, ctx, state) {
    state = state || {};
    const rate = ctx.rate.case;
    const factors = ctx.factors || [];
    const label = (a) => (ctx.appendixLabel && ctx.appendixLabel[a]) || a;
    const cols = (a) => (ctx.appendixCols && ctx.appendixCols[a]) || [];
    const fmt = ctx.fmtK || fmtDefault;
    const steps = [];
    const unknown = [];

    // Рік програми. Ставка й коефіцієнти — це правила одного року (ctx.rate.year,
    // valid_from/valid_to пише збирач з data/pmg_years.json). Якщо дата випадку
    // (state.date, «РРРР-ММ-ДД» або «ДД.ММ.РРРР») лежить поза цим роком, сума
    // все одно рахується, але з застереженням: тихо застосувати правила 2026 року
    // до випадку 2027-го — помилка, якої ніхто не побачить. Правильний довідник
    // для дати обирає pick().
    const offYear = outOfPeriod(ctx, state.date);
    if (offYear) {
      unknown.push({ f: { id: 'year', label: 'Рік програми' },
        why: `випадок від ${offYear.date}, а ставку й коефіцієнти взято з ПМГ-${ctx.rate.year}` });
    }

    let weight = g.k[0];

    // Коротке лікування (підпункти 9 і 10) не множник, а ЗАМІНА ваги:
    // коефіцієнт за втручання + коефіцієнт за добу × дні. Так це рахує ЕСОЗ,
    // і так сходяться фактичні оплати. Тому блок іде перед усім іншим.
    const ssF = factors.find((x) => x.kind === 'altw_days');
    const ssDays = ssF
      ? Math.max(0, Math.min(Number(state[ssF.id]) || 0, ssF.max_days || 30)) : 0;
    const ssRow = ssDays && ctx.shortStay
      ? ctx.shortStay[g.root || g.c] : null;

    if (ssDays && !ssRow) {
      unknown.push({ f: ssF,
        why: `для ДСГ ${g.c} значення не відновлено — цієї групи не було у вигрузці` });
    }

    if (ssRow) {
      weight = ssRow.a + ssRow.b * ssDays;
      steps.push({ label: `${ssF.label} — ${fmt(ssRow.a)} + ${fmt(ssRow.b)} × ${ssDays} діб`,
        op: '', value: weight, sub: ssF.sub,
        src: 'відновлено з фактичних оплат ЕСОЗ' });
      // Дитяча надбавка при короткому лікуванні має власне значення
      // (less_min_bound_child), якого ми не знаємо, тому мовчати про неї не можна.
      for (const f of factors.filter((x) => x.kind === 'addw')) {
        if (state[f.id]) {
          unknown.push({ f, why: 'при короткому лікуванні надбавка має власне '
            + 'значення, а воно у вигрузці не відокремлене' });
        }
      }
    } else {
      steps.push({ label: `Ваговий коефіцієнт ДСГ ${g.c}`, op: '', value: weight,
        src: label(g.a), sub: '3' });

      // Додаткові коефіцієнти за підпунктами 6 і 7 ДОДАЮТЬСЯ до вагового,
      // а не множаться на нього — це різні гроші, і плутати не можна.
      for (const f of factors.filter((x) => x.kind === 'addw')) {
        if (!state[f.id]) continue;
        const add = g.k[f.column];
        if (add === null || add === undefined) {
          unknown.push({ f, why: `у ${label(g.a)} для ${g.c} ця колонка порожня` });
          continue;
        }
        weight += add;
        steps.push({ label: f.label, op: '+', value: add, sub: f.sub,
          src: `${label(g.a)}, колонка «${cols(g.a)[f.column] || ''}»` });
      }
    }

    let adjust = 1;
    for (const f of factors) {
      if (f.stage === 'final' || !state[f.id]) continue;
      if (f.kind === 'mul') {
        const value = f.options ? Number(state[f.id]) : f.value;
        if (!value) continue;
        adjust *= value;
        steps.push({ label: f.label, op: '×', value, sub: f.sub });
      } else if (f.kind === 'addk') {
        const days = Math.max(0, Math.min(Number(state[f.id]) || 0, f.max_days));
        if (!days) continue;
        adjust += f.value * days;
        steps.push({ label: `${f.label} — ${days} діб × ${fmt(f.value)}`,
          op: '+к', value: f.value * days, sub: f.sub });
      } else if (f.kind === 'unknown') {
        unknown.push({ f, why: 'величину визначають алгоритми і правила НСЗУ' });
      }
    }

    let total = rate * weight * adjust;
    for (const f of factors.filter((x) => x.stage === 'final')) {
      const value = f.editable && state[f.id] !== undefined
        ? Number(state[f.id]) : f.value;
      if (!Number.isFinite(value)) continue;
      total *= value;
      steps.push({ label: f.label, op: '×', value, sub: f.sub });
    }

    // Оплата від базової ставки на добу (підпункти 16, 17 і 18) йде ПОВЕРХ
    // випадку і без частки застосування — тому рахується окремо від total.
    // Підпункт 16 (ВІТ) опинився тут не з тексту постанови, а з фактичних
    // оплат: за формулюванням «додається до коригувального коефіцієнта» його
    // 0,1 за добу мали б потрапити під частку 0,55, але у вигрузці ЕСОЗ
    // сума сходиться лише тоді, коли добова оплата йде повз неї.
    const perDay = [];
    for (const f of factors.filter((x) => x.kind === 'rateday')) {
      const days = Math.max(0, Math.min(Number(state[f.id]) || 0,
        f.max_days || Infinity));
      if (!days) continue;
      if (f.drg && !f.drg.includes(g.c)) continue;
      perDay.push({ f, days, sum: rate * f.value * days });
    }

    return { g, rate, weight, adjust, total, steps, unknown, perDay, offYear,
      year: ctx.rate.year || null,
      grand: total + perDay.reduce((s, p) => s + p.sum, 0) };
  }

  /** Дата → «РРРР-ММ-ДД» (приймає й «ДД.ММ.РРРР»). */
  function isoDate(d) {
    if (!d) return null;
    if (d instanceof Date) {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    const m = String(d).match(/^(\d{2})\.(\d{2})\.(\d{4})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : String(d).slice(0, 10);
  }

  /** {date} якщо дата випадку поза роком довідника; null — якщо в межах або невідомо. */
  function outOfPeriod(ctx, date) {
    const day = isoDate(date);
    const r = ctx.rate || {};
    if (!day || !r.valid_from || !r.valid_to) return null;
    return day < r.valid_from || day > r.valid_to
      ? { date: day.split('-').reverse().join('.') } : null;
  }

  /** З кількох довідників (по одному на рік) — той, чий рік містить дату випадку. */
  function pick(ctxs, date) {
    return (ctxs || []).find((c) => c && !outOfPeriod(c, date)
      && c.rate && c.rate.valid_from) || null;
  }

  /** Той самий розрахунок без кроків — для масових прогонів. */
  function quickSum(g, ctx, extra) {
    return calcCase(g, ctx, Object.assign({ share: true, balance: true }, extra || {})).total;
  }

  /** Однорядкова формула для підпису під сумою. */
  function formulaText(res) {
    const num = (v) => String(v).replace('.', ',');
    const parts = res.steps.map((s, i) => (i === 0 ? num(s.value)
      : `${s.op === '+' ? '+' : s.op === '+к' ? '+' : '×'} ${num(s.value)}`));
    return `${res.rate} × (${parts.join(' ')}) = ${res.total.toLocaleString('uk-UA',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 })} грн`;
  }

  root.PMG_TARIFF = { calcCase, quickSum, formulaText, pick, outOfPeriod, fmtK: fmtDefault };
})(window);
