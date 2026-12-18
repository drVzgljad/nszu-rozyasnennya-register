/* Застереження до випадку — одне місце на весь портал (з 18.12.2026).

   Що перевіряється за кодами випадку:
     mb()       — правила перевибору основного стану MB1, MB3, MB4 (МКХ-10, том 2, п. 4.5.3);
     sequelae() — наслідки (B90…, I69, T90…) поруч із гострим станом (том 2, п. 4.5.2);
     dual()     — код прояву за системою «хрестик і зірочка» основним діагнозом;
     flags()    — вік і стать (додаток D AR-DRG, data/validate.json): з указаними віком і статтю;
     inner()    — суперечності між самими кодами випадку, коли вік і стать не вказано
                  (код лише для жінок поруч із кодом лише для чоловіків, неонатальний і дорослий).

   До 18.12.2026 усе, крім inner(), жило лише в «Кодуванні випадку», і Кодер про це мовчав.
   Тепер обидві сторінки беруть застереження звідси. Нове правило — правка ОДНОГО файла.

   Без DOM і без залежностей, працює й у Node:
     const N = PMG_CASE_NOTES.create({ dx, val, dual, engine });   // engine — PMG_CASE.create(...)
   Кожна функція повертає масив { tone: 'ok' | 'warn' | 'no', html, src }: html — текст із <b>/<i>,
   коди в ньому екрановані; src — підстава простим текстом. Обгортку малює сторінка. */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g,
    (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
  const money = (n) => n.toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const note = (tone, html, src) => ({ tone, html, src: src || '' });

  /* Наслідки та гострий стан. exact — точна пара (I69.3 — наслідки саме I63). */
  const SEQ_RULES = [
    { seq: 'B90', acute: [['A15', 'A19']], what: 'туберкульозу' },
    { seq: 'B91', acute: [['A80', 'A80']], what: 'поліомієліту' },
    { seq: 'B92', acute: [['A30', 'A30']], what: 'лепри' },
    { seq: 'B94', acute: [['A71', 'A71'], ['A83', 'A86'], ['B15', 'B19']],
      what: 'інфекційних і паразитарних хвороб' },
    { seq: 'E64', acute: [['E40', 'E46'], ['E50', 'E63']], what: 'недостатності харчування' },
    { seq: 'E68', acute: [['E65', 'E67']], what: 'надлишковості харчування' },
    { seq: 'G09', acute: [['G00', 'G08']], what: 'запальних хвороб центральної нервової системи' },
    { seq: 'I69', acute: [['I60', 'I67']], what: 'цереброваскулярних хвороб',
      exact: { 0: 'I60', 1: 'I61', 2: 'I62', 3: 'I63', 4: 'I64' } },
    { seq: 'O97', acute: [['O00', 'O95']], what: 'акушерських причин' },
    { seq: 'T90', acute: [['S00', 'S09']], what: 'травми голови' },
    { seq: 'T91', acute: [['S10', 'S39']], what: 'травми шиї та тулуба' },
    { seq: 'T92', acute: [['S40', 'S69']], what: 'травми верхньої кінцівки' },
    { seq: 'T93', acute: [['S70', 'S99']], what: 'травми нижньої кінцівки' },
    { seq: 'T94', acute: [['S00', 'T14']], what: 'множинних травм' },
    { seq: 'T95', acute: [['T20', 'T32']], what: 'опіків' },
    { seq: 'T96', acute: [['T36', 'T50']], what: 'отруєння лікарськими засобами' },
    { seq: 'T97', acute: [['T51', 'T65']], what: 'токсичної дії речовин' },
    { seq: 'Y85', acute: [['V01', 'Y84']], what: 'зовнішніх причин' },
  ];

  /* MB2 (кілька станів записано як основний) і MB5 (альтернативні діагнози) стосуються того, як
     стани записані в документації, а не самих кодів: за кодами їх не перевірити. */
  const isSymptom = (c) => /^R/.test(c);            // розділ XVIII — симптоми і ознаки
  const isFactor = (c) => /^Z/.test(c);             // розділ XXI — фактори звернення
  const isVague = (c) => /\.(8|9)$/.test(c) || !c.includes('.');
  const rubric = (c) => c.split('.')[0];

  /* У додатку D стать позначено як FEML / MALE, а не F / M. */
  const SEX = { F: 'FEML', M: 'MALE' };
  const sexUa = (s) => (s === 'MALE' ? 'чоловічої' : 'жіночої');
  const sexOnly = (s) => (s === 'MALE' ? 'лише для чоловіків' : 'лише для жінок');

  function create(ctx) {
    const DX = ctx.dx, VAL = ctx.val, DUAL = ctx.dual, E = ctx.engine;

    /* Предки за префіксом: M51.1 → M51. */
    function ancestors(code) {
      const out = [];
      let c = code;
      while (c.includes('.')) {
        const i = c.indexOf('.');
        const [rub, tail] = [c.slice(0, i), c.slice(i + 1)];
        c = tail.length > 1 ? `${rub}.${tail.slice(0, -1)}` : rub;
        out.push(c);
      }
      return out;
    }

    function dualOf(code) {
      if (!DUAL) return null;
      for (const c of [code, ...ancestors(code)]) {
        const d = DUAL[c];
        if (d) return { at: c, ...d };
      }
      return null;
    }

    // ── правила перевибору основного стану ───────────────────────────────
    function mb(dxCode, addDx, ivCodes, state, top) {
      if (!addDx.length || !DX[dxCode] || !E) return [];
      if (top === undefined) { const b0 = E.buildCase(dxCode, ivCodes, state); top = b0 && b0.top; }
      const out = [];
      const sum = (c) => {
        const b = E.buildCase(c, ivCodes, state);
        return b && b.top ? b : null;
      };
      /* Правило перевибору — про правильність кодування, а не про гроші, тож показуємо його й тоді,
         коли сума не змінюється; «на 0,00 грн менше» не пишемо. */
      const diff = (b) => {
        if (!b || !top) return '';
        if (b.top.root === top.root) {
          return ` Група від цього не зміниться — обидва коди ведуть в
            <b>${esc(top.root)}</b>, тож ідеться про правильність запису, не про суму.`;
        }
        const d = b.top.t && top.t ? b.top.t.total - top.t.total : 0;
        if (!d) {
          return ` Випадок пішов би в <b>${esc(b.top.root)}</b>${b.top.t ? ` — сума та сама,
            ${money(b.top.t.total)} грн` : ''}.`;
        }
        return ` Випадок пішов би в <b>${esc(b.top.root)}</b> — ${money(b.top.t.total)} грн,
          тобто на ${money(Math.abs(d))} грн ${d > 0 ? 'більше' : 'менше'}.`;
      };

      // MB1: основний стан не пов'язаний із лікуванням, а додатковий — пов'язаний
      if (top && top.root === '801') {
        const better = addDx.filter((c) => {
          const b = sum(c);
          return b && b.top.root !== '801';
        });
        if (better.length) {
          out.push(note('warn', `<b>Правило MB1: основним записано стан, якого не лікували.</b>
            Втручання не пов'язане з класом коду <b>${esc(dxCode)}</b>, тому випадок
            падає в 801. А ${better.length > 1 ? 'коди' : 'код'}
            <b>${better.map(esc).join(', ')}</b> із додаткових веде саме в той клас,
            до якого належить виконане втручання. Якщо лікували саме цей стан,
            основним має бути він.${diff(sum(better[0]))}`, 'МКХ-10, том 2, п. 4.5.3, правило MB1'));
        }
      }

      // MB3: основним записано симптом або фактор звернення
      if (isSymptom(dxCode) || isFactor(dxCode)) {
        const dxs = addDx.filter((c) => !isSymptom(c) && !isFactor(c));
        if (dxs.length) {
          out.push(note('warn', `<b>Правило MB3: основним записано ${isSymptom(dxCode) ? 'симптом' : 'фактор звернення'},
            а не діагноз.</b> Код <b>${esc(dxCode)}</b> належить до
            ${isSymptom(dxCode) ? 'розділу XVIII (симптоми, ознаки)' : 'розділу XXI (фактори звернення)'},
            а серед додаткових є діагностований стан
            <b>${dxs.map(esc).join(', ')}</b>. Якщо допомогу надавали з приводу
            нього, основним має бути він.${diff(sum(dxs[0]))}`, 'МКХ-10, том 2, п. 4.5.3, правило MB3'));
        }
      }

      // MB4: основний записано загально, додатковий уточнює той самий стан
      if (isVague(dxCode)) {
        const finer = addDx.filter((c) => rubric(c) === rubric(dxCode) && !isVague(c));
        if (finer.length) {
          out.push(note('warn', `<b>Правило MB4: основний діагноз записано загальніше, ніж додатковий.</b>
            <b>${esc(dxCode)}</b> і <b>${finer.map(esc).join(', ')}</b> — одна рубрика
            ${esc(rubric(dxCode))}, але додатковий код уточнює локалізацію або
            природу стану. Уточнений код і має бути основним.${diff(sum(finer[0]))}`,
            'МКХ-10, том 2, п. 4.5.3, правило MB4'));
        }
      }
      return out;
    }

    // ── наслідки поруч із гострим станом ─────────────────────────────────
    function sequelae(all) {
      const rub = (c) => c.slice(0, 3);
      const sub = (c) => (c.includes('.') ? c.split('.')[1][0] : '');
      const out = [];
      for (const rule of SEQ_RULES) {
        const seqCodes = all.filter((c) => rub(c) === rule.seq);
        if (!seqCodes.length) continue;
        const acute = all.filter((c) => rule.acute.some(([a, b]) => rub(c) >= a && rub(c) <= b));
        if (!acute.length) continue;
        for (const s of seqCodes) {
          const want = rule.exact && rule.exact[sub(s)];
          const same = want ? acute.filter((c) => rub(c) === want) : [];
          const other = acute.filter((c) => !same.includes(c));
          if (same.length) {
            out.push(note('no', `<b>${esc(s)} і ${same.map(esc).join(', ')} — той самий стан двічі.</b>
              ${esc(s)} за МКХ-10 позначає <b>наслідки</b> ${esc(rule.what)}, тобто
              епізоду, якого вже немає, а ${same.map(esc).join(', ')} — сам цей
              стан у гострому періоді. В одному випадку вони не поєднуються:
              або лікували гострий стан, або його наслідки.`, 'МКХ-10, том 2, п. 4.5.2, кодування наслідків'));
          } else if (other.length) {
            out.push(note('warn', `<b>${esc(s)} — наслідки ${esc(rule.what)} — поруч із гострим
              ${other.map(esc).join(', ')}.</b> Це можливо, якщо йдеться про
              наслідки <i>попереднього</i> епізоду, а не поточного. Тоді так і має
              бути записано в документації: інакше перевірка прочитає це як
              подвійне кодування того самого стану.`));
          }
        }
      }
      return out;
    }

    // ── хрестик і зірочка ────────────────────────────────────────────────
    function dual(code) {
      const d = dualOf(code);
      if (!d || !d.manif || !d.manif.length) return [];
      const codes = d.manif.flatMap((m) => m.codes || []).join(', ');
      return [note('warn', `Це <b>код прояву</b>: у назві стоїть
        хрестик при ${esc(codes)}${d.at !== code ? ` (позначку успадковано від ${esc(d.at)})` : ''}.
        За МКХ-10 первинним є код основного захворювання. Водночас пункт 3.1.3 тому 2
        допускає зворотний порядок для кодування захворюваності, коли лікували саме
        прояв, — тож сам по собі цей факт ще не робить кодування помилковим.`,
        'МКХ-10, том 2, п. 3.1.3, система «хрестик і зірочка»')];
    }

    // ── вік і стать ──────────────────────────────────────────────────────
    /* Правила ключовані на кодах МКХ-10-АМ, які подекуди на знак довші за НК 025 (P07.30 проти P07.3):
       якщо точного коду немає, дивимось підкоди і застосовуємо правило, лише коли ВСІ кажуть одне. */
    function lookupRule(map, code) {
      if (map.has(code)) return { v: map.get(code), via: 'exact' };
      const vals = new Set();
      const pref = code + '.';
      for (const [k, v] of map) {
        if (k.startsWith(code) && (k.length > code.length) &&
            (k.startsWith(pref) || /^\d$/.test(k[code.length]))) vals.add(v);
      }
      return vals.size === 1 ? { v: [...vals][0], via: 'subcodes' } : null;
    }
    const viaSrc = (r) => (r.via === 'subcodes' ? 'правило стоїть на підкодах цього коду' : '');

    /* Межі категорій віку: мітка → [min років, max років або null, чи max виключний]. */
    function ageFits(cat, years, days) {
      const b = VAL.ageBounds && VAL.ageBounds[cat];
      if (!b) return true;
      const y = years != null ? Number(years) : days != null ? Number(days) / 365 : null;
      if (y == null) return true;
      const [lo, hi, excl] = b;
      if (y < lo) return false;
      if (hi != null && (excl ? y >= hi : y > hi)) return false;
      return true;
    }

    let maps = null;
    const M = () => maps || (maps = {
      age: new Map(VAL.ageDx), sexDx: new Map(VAL.sexDx), sexIv: new Map(VAL.sexIv),
      obst: new Set(VAL.obstIv), uncond: new Set(VAL.exclUncond),
    });
    const catUa = (lb) => (VAL.ageUa && VAL.ageUa[lb]) || [lb, ''];

    /* opts.noUncond — не казати про виключення з моделі складності (Кодер показує це в рядку коду). */
    function flags(dxCodes, ivCodes, age, days, sex, opts) {
      if (!VAL) return [];
      const m = M(), out = [];
      const want = sex ? SEX[sex] : null;
      dxCodes.forEach((c) => {
        const ar = lookupRule(m.age, c);
        if (ar && (age != null || days != null)) {
          const [ua, range] = catUa(ar.v);
          if (!ageFits(ar.v, age, days)) {
            out.push(note('no', `<b>${esc(c)}</b> — конфлікт віку:
              код призначений для категорії <b>${esc(ua)}</b>${range ? ` (${esc(range)})` : ''},
              а вказано ${age != null ? esc(String(age)) + ' р.' : esc(String(days)) + ' дн.'}`, viaSrc(ar)));
          }
        }
        const sr = lookupRule(m.sexDx, c);
        if (sr && want && sr.v !== want) {
          out.push(note('no', `<b>${esc(c)}</b> — конфлікт статі:
            код застосовний лише для статі ${sexUa(sr.v)}.`, viaSrc(sr)));
        }
        /* Виключення з моделі складності — про роль коду як СУПУТНЬОГО стану; на одинокому коді — довідка. */
        if (m.uncond.has(c) && dxCodes.length === 1 && !(opts && opts.noUncond)) {
          out.push(note('warn', `<b>${esc(c)}</b> — код беззастережно
            виключений з моделі клінічної складності: супутнім станом він тяжкість
            випадку не підвищує.`));
        }
      });
      for (const c of ivCodes) {
        const s = m.sexIv.get(c);
        if (s && want && s !== want) {
          out.push(note('no', `<b>${esc(c)}</b> — втручання
            застосовне лише для статі ${sexUa(s)}.`));
        }
        if (m.obst.has(c) && sex === 'M') {
          out.push(note('no', `<b>${esc(c)}</b> — акушерське
            втручання при чоловічій статі пацієнта.`));
        }
      }
      return out;
    }

    /* Суперечності між кодами одного випадку — без віку й статі. Якщо вік чи стать указано,
       те саме вже скаже flags() точніше, тож inner() кличуть лише без них. */
    function inner(dxCodes, ivCodes) {
      if (!VAL) return [];
      const m = M(), out = [];
      const bySex = { FEML: [], MALE: [] };
      for (const c of dxCodes) { const r = lookupRule(m.sexDx, c); if (r) bySex[r.v].push(c); }
      for (const c of ivCodes) { const s = m.sexIv.get(c); if (s) bySex[s].push(c); }
      if (bySex.FEML.length && bySex.MALE.length) {
        out.push(note('no', `<b>У випадку поєднано коди для різної статі.</b>
          <b>${bySex.FEML.map(esc).join(', ')}</b> — ${sexOnly('FEML')},
          <b>${bySex.MALE.map(esc).join(', ')}</b> — ${sexOnly('MALE')}. В одному випадку так не буває:
          один із кодів набрано з помилкою.`, 'додаток D AR-DRG, обмеження за статтю'));
      }
      const obst = ivCodes.filter((c) => m.obst.has(c));
      if (obst.length && bySex.MALE.length && !bySex.FEML.length) {
        out.push(note('no', `<b>Акушерське втручання ${obst.map(esc).join(', ')}</b> поруч із кодом
          ${sexOnly('MALE')} — <b>${bySex.MALE.map(esc).join(', ')}</b>.`, 'додаток D AR-DRG'));
      }
      /* Вік: два діагнози з категоріями, межі яких не перетинаються (неонатальний і «від 15 років»). */
      const withAge = dxCodes.map((c) => ({ c, r: lookupRule(m.age, c) })).filter((x) => x.r && VAL.ageBounds && VAL.ageBounds[x.r.v]);
      for (let i = 0; i < withAge.length; i++) {
        for (let j = i + 1; j < withAge.length; j++) {
          const [a, b] = [withAge[i], withAge[j]];
          const [lo1, hi1, ex1] = VAL.ageBounds[a.r.v], [lo2, hi2, ex2] = VAL.ageBounds[b.r.v];
          const below = (hi, ex, lo) => hi != null && (ex ? hi <= lo : hi < lo);
          if (below(hi1, ex1, lo2) || below(hi2, ex2, lo1)) {
            out.push(note('no', `<b>${esc(a.c)} і ${esc(b.c)} — коди для різного віку.</b>
              ${esc(a.c)} — ${esc(catUa(a.r.v)[0])}${catUa(a.r.v)[1] ? ` (${esc(catUa(a.r.v)[1])})` : ''},
              ${esc(b.c)} — ${esc(catUa(b.r.v)[0])}${catUa(b.r.v)[1] ? ` (${esc(catUa(b.r.v)[1])})` : ''}.
              В одному випадку ці межі не сходяться.`, 'додаток D AR-DRG, обмеження за віком'));
          }
        }
      }
      return out;
    }

    return { mb, sequelae, dual, flags, inner, dualOf, ageFits, lookupRule };
  }

  root.PMG_CASE_NOTES = { create, SEQ_RULES };
})(typeof window !== 'undefined' ? window : globalThis);
