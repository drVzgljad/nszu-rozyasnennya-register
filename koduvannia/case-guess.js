/* Ймовірна група випадку без входу в портал — одне ядро на весь портал (з 18.12.2026).

   Діагноз + втручання → кандидати ADRG у межах класу діагнозу (наші групи і рядки AR-DRG
   Таблиці співставлення) → розвилки рівнів усередині кореня → комбінації кодів епізоду
   (core.combo: F05/F06 за катетеризацією, кратність артропластики, Pre-MDC) → черга за
   ієрархією AR-DRG. Це апроксимація: точну групу дає grouper.js (правила під замком).

   До 18.12.2026 це ядро жило лише в «Кодуванні випадку», а Кодер без входу показував самий
   перелік груп за Таблицею: та сама пара кодів давала на двох сторінках різну відповідь.
   Тепер обидві сторінки беруть групу звідси. Зміна правила вибору — правка ОДНОГО файла.

   Без DOM і без залежностей, працює й у Node (tools/check_scenarios.js):
     const E = PMG_CASE.create({ core, dx, iv, sum });   // sum(group, state) → calcCase або null
     E.buildCase(dxCode, ivCodes, state) → { roots, order, top, comboNotes, branch, mdcSet, PRE }
   top.win.g — група, top.root — ADRG, top.comboBy / countWin / pick — чим доведено вибір.
   comboNotes — готова розмітка для «Кодування випадку» (класи kd-flag). */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g,
    (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

  function create(ctx) {
    const CORE = ctx.core, DX = ctx.dx, IV = ctx.iv;
    const sumOf = (g, state) => ((g.k && g.k[0]) ? ctx.sum(g, state) : null);
    const gAt = (ref) => CORE.groups[ref < 0 ? -ref - 1 : ref];
    const isCond = (ref) => ref < 0;
    /* Індекси MDC, які відповідають нашим ОДК діагнозу. */
    function mdcIdxOf(odkIdxs) {
      const s = new Set();
      for (const i of odkIdxs) {
        const m = CORE.odk[i].mdc;
        const k = CORE.mdc.indexOf(m);
        if (k >= 0) s.add(k);
      }
      return s;
    }

    // ── ADRG і рівні всередині нього ────────────────────────────────────────
    /* Ієрархія втручань AR-DRG (Technical Specifications V10.0, розділ 5) сортує
       ADRG за вартістю від високої до низької — тому вибір найдорожчого КОРЕНЯ
       методологічно виправданий. А от рівень УСЕРЕДИНІ кореня вартістю не
       визначається ніколи: там вирішує або конкретне втручання, або обсяг
       закладу, або тривалість. Раніше ми міряли грішми обидва рівні відразу й
       тому завжди показували найдорожчий рівень — при тому, що 3 525 із 4 283
       втручань ведуть більш ніж в один рівень одного кореня. */

    const wOf = (g) => (g.k && g.k[0]) || 0;
    /* Умову рівня автори записали в дужках у самій назві: «Висока складність
       (встановлення штучного кришталика)». */
    const parenOf = (t) => { const m = /\(([^)]{6,})\)/.exec(t || ''); return m ? m[1] : null; };
    const HOURS = /(\d+\s*годин|до\s*24|доб[аи])/i;

    /** Що саме розводить рівні всередині кореня. */
    function splitKind(gs) {
      if (gs.length < 2) return { kind: 'single' };
      if (new Set(gs.map((x) => wOf(x.g))).size === 1) return { kind: 'same' };
      /* Порядок перевірок — за силою впливу на суму: обсяг закладу міняє набір
         коефіцієнтів цілком, втручання множить вагу втричі, тривалість зазвичай
         не міняє нічого. Корінь C16 має ознаки і другого, і третього типу
         (C16A «встановлення штучного кришталика» і C16-01 «до 24 годин»), і
         називати його розвилку тривалістю було б неправдою. */
      if (gs.some((x) => x.g.a === 'appendix-2')) {
        return { kind: 'volume', q: 'обсяг втручань самого закладу',
          note: `Рівень усередині цього кореня визначає не випадок, а надавач.
            Коефіцієнти додатка 2 застосовуються, якщо заклад <b>з 1 квітня по
            30 вересня 2025 р.</b> провів 50 і більше втручань за ДСГ F03, F04,
            F05, F06, F07, F09, F10, F19, F24 <b>та/або</b> 30 і більше втручань
            з відновлення кровотоку в коронарних артеріях. Період фіксований і
            історичний — поточні обсяги на це не впливають. Хто порогу не досяг,
            рахується за додатком 1. <span class="kd-src">підпункт 15 пункту 38</span>` };
      }
      const cond = gs.map((x) => parenOf(x.g.t)).find(Boolean);
      if (cond) {
        return { kind: 'intervention', q: 'наявність конкретного втручання', cond,
          note: `Вищий рівень цього кореня — це не тяжчий пацієнт, а інше
            втручання: ${esc(cond)}.` };
      }
      if (gs.some((x) => HOURS.test(x.g.t || ''))) {
        return { kind: 'duration', q: 'тривалість випадку',
          note: `Рівні цього кореня розведені тривалістю, а не складністю.
            З кодів вона не видна — її беруть з даних про випадок.` };
      }
      return { kind: 'unknown', q: 'ознака, якої немає ні в кодах, ні в назвах груп',
        note: `Чим саме розведені рівні цього кореня, ні постанова, ні Таблиця
          співставлення не кажуть. Вибрати за нас — означало б вигадати правило.` };
    }

    /* Базовий рівень кореня — той, що представляє ADRG у додатку 1. Саме його
       вартістю коректно міряти ієрархію: інакше корінь із дорогим «А»-рівнем
       обійшов би в черзі корінь, який насправді дорожчий по суті. */
    function baseOf(gs) {
      return gs.find((x) => !x.g.sfx)
          || gs.find((x) => !/[A-ZА-Я]$/.test(x.g.sfx || ''))
          || gs.slice().sort((a, b) => wOf(a.g) - wOf(b.g))[0];
    }

    /* Рівень, доказовий з кодів епізоду — тільки для розвилок, які вмикає саме
       втручання. Перелік груп коду в Таблиці співставлення і є переліком того,
       куди цей код може потрапити: 42563-00 (просте видалення кришталика) веде
       в C16 і не веде в C16A, а 42701-00 (введення інтраокулярної лінзи) веде
       в обидва — бо саме він і є «встановленням штучного кришталика» з назви
       рівня. Тому доказ — це наявність серед уведених кодів такого, що досяжний
       у дорожчому рівні; вимагати ще й недосяжності в базовому було б надто
       строго, і тоді жодна з 71 розвилки не розв'язалася б ніколи. */
    function levelByCodes(gs, kind) {
      if (kind !== 'intervention') return null;
      const marked = gs.filter((x) => x.via && x.via.size);
      if (marked.length < 2) return null;
      const hi = marked.reduce((a, b) => (wOf(b.g) > wOf(a.g) ? b : a));
      const lo = marked.reduce((a, b) => (wOf(b.g) < wOf(a.g) ? b : a));
      if (wOf(hi.g) <= wOf(lo.g)) return null;
      return { g: hi, by: [...hi.via] };
    }

    /* Комбінації втручань: пари ADRG, які розводить не окремий код, а набір
       кодів епізоду. F05 від F06 відрізняє лише те, чи є у випадку катетеризація
       або коронарографія, — і в Таблиці співставлення ця різниця не відображена
       взагалі: усі 65 втручань шунтування ведуть в обидва ADRG. Набори кодів
       рахує білдер і кладе в core.combo. */
    function applyCombo(roots, ivCodes) {
      const cb = CORE.combo;
      if (!cb || !cb.rules) return [];
      const notes = [];

      /* Спершу відсуваємо корені, відкриті ТІЛЬКИ кодом-маркером. Катетеризація
         веде і в F03, і в F04, і в F05, і в F06, і в F41 — але не як операція, а
         як ознака «з інвазивним обстеженням». Без цього кроку коронарографія при
         шунтуванні відкривала б F03 «операції на клапанах серця» й вигравала за
         вартістю, а F41 «захворювання з інвазивним обстеженням» — за вузькістю:
         епізоду приписали б або операцію, якої не було, або взагалі відсутність
         операції. Відсунуті вони лише тоді, коли є кандидат, відкритий справжнім
         втручанням: якщо в епізоді сама діагностика, F41 — правильна відповідь,
         і черга лишається за ним. */
      /* Маркерні набори — лише ті, що позначають ознаку епізоду (invcard, cpb).
         Набір кратності (multijoint) сюди не входить: артропластика — це
         справжня операція, і оголосивши її маркером, ми відсунули б корінь,
         який вона законно відкриває. */
      const markerSets = new Set(cb.rules.filter((r) => r.kind !== 'count').map((r) => r.set));
      const markers = new Set(Object.entries(cb.sets || {})
        .filter(([k]) => markerSets.has(k)).flatMap(([, v]) => v));
      for (const R of roots.values()) {
        const via = new Set();
        for (const x of R.gs) for (const c of x.via) via.add(c);
        if (via.size && [...via].every((c) => markers.has(c))) {
          R.markerOnly = { codes: [...via] };
        }
      }
      if ([...roots.values()].every((R) => R.markerOnly)) {
        for (const R of roots.values()) R.markerOnly = null;
      }

      /* Кратність: «кілька значущих процедур» AR-DRG. I01 «Двосторонні та
         множинні операції на великих суглобах нижньої кінцівки» правильний, коли
         або є код, що вмикає його поодинці (двостороння чи ревізійна
         артропластика), або в епізоді два різні втручання з набору. Одна
         одностороння операція в I01 не потрапляє — і без цього правила туди б
         ішла, бо I01 удвічі дорожча за I03 і I04. */
      for (const r of cb.rules.filter((x) => x.kind === 'count')) {
        const R = roots.get(r.with);
        if (!R) continue;
        const set = new Set(cb.sets[r.set] || []);
        const solo = new Set(r.solo || []);
        const hit = ivCodes.filter((c) => set.has(c));
        const alone = hit.filter((c) => solo.has(c));
        if (alone.length || hit.length >= (r.min || 2)) {
          R.countWin = { label: r.label, hit, alone };
          notes.push(`<div class="kd-flag kd-flag-ok">
            <b>${esc(r.with)} — це ${esc(r.label)}.</b>
            ${alone.length
              ? `Код <b>${alone.map(esc).join(', ')}</b> вмикає цю групу сам:
                 ${esc(r.why)}.`
              : `У випадку ${hit.length} таких втручання — <b>${hit.map(esc).join(', ')}</b>.`}</div>`);
        } else if (hit.length) {
          R.beaten = { by: 'одиничне втручання', label: r.label, hit };
          notes.push(`<div class="kd-flag kd-flag-ok">
            <b>${esc(r.with)} відкинуто: втручання одне.</b> Ця група призначена
            для випадків, де є ${esc(r.why)}. Одна одностороння операція в неї не
            потрапляє, хоча за Таблицею співставлення код туди й веде.</div>`);
        }
      }

      for (const r of cb.rules.filter((x) => x.kind !== 'count')) {
        const yes = roots.get(r.with), no = roots.get(r.without);
        if (!yes || !no) continue;              // розвилки немає — нічого вирішувати
        if (yes.markerOnly && no.markerOnly) continue;   // операції з цієї пари в епізоді немає
        const set = new Set(cb.sets[r.set] || []);
        const hit = ivCodes.filter((c) => set.has(c));
        const win = hit.length ? yes : no;
        const lose = hit.length ? no : yes;
        lose.beaten = { by: win.root, label: r.label, hit };
        win.comboBy = { label: r.label, why: r.why, hit, other: lose.root };
        notes.push(`<div class="kd-flag kd-flag-ok">
          <b>Розвилку ${esc(r.with)} / ${esc(r.without)} вирішено комбінацією кодів.</b>
          Ці два ADRG розрізняє ${esc(r.label)}: ${esc(r.why)}.
          ${hit.length
            ? `У випадку є <b>${hit.map(esc).join(', ')}</b> — отже <b>${esc(r.with)}</b>.`
            : `Жодного такого коду у випадку немає — отже <b>${esc(r.without)}</b>.`}
          За Таблицею співставлення обидва ADRG досяжні з тих самих втручань, тож
          без цього правила вибір робився б за сумою.</div>`);
      }
      return notes;
    }

    // ── випадок: діагноз + втручання ────────────────────────────────────────
    /* Ядро групування без жодного HTML. Винесене окремо, бо той самий випадок
       доводиться перераховувати з іншим основним діагнозом — саме цього
       вимагають правила перевибору основного стану MB1–MB5. */
    function buildCase(dxCode, ivCodes, state) {
      const rec = DX[dxCode];
      if (!rec) return null;
      const mdcSet = mdcIdxOf(rec[0]);

      /* 1. Кандидати. Один код групи приходить від кількох втручань — збираємо
         всі, бо саме перелік «через що досяжна» потім і доводить, яке втручання
         вмикає вищий рівень кореня. */
      const hits = new Map();
      let anyGi = false;
      const add = (g, code, cond, src) => {
        if (!hits.has(g.c)) hits.set(g.c, { g, via: new Set(), cond: true, ours: false });
        const h = hits.get(g.c);
        h.via.add(code);
        if (!cond) h.cond = false;          // безумовною група стає від першого ж
        if (src === 'our') h.ours = true;
      };
      /* Pre-MDC — тривала інвазивна вентиляція, трахеостомія, ЕКМО — в AR-DRG
         визначається ДО класу основного діагнозу. У наших даних ці групи лежать
         в ОДК 0, якого не буває в жодного діагнозу, тож фільтр за класом зрізав
         їх завжди: випадок із трахеостомією і ШВЛ понад 96 годин рахувався як
         звичайна краніотомія. Тому для них клас не перевіряємо взагалі. */
      const PRE = new Set(CORE.preMdc || []);
      const preIdx = CORE.mdc.indexOf('00');
      for (const code of ivCodes) {
        const r = IV[code];
        if (!r) continue;
        const [arRows, ourIvG, gi] = r;
        if (gi) anyGi = true;
        for (const ref of ourIvG) {
          const g = gAt(ref);
          if (PRE.has(g.c) || (g.mdc && g.mdc.some((m) => mdcSet.has(m)))) add(g, code, isCond(ref), 'our');
        }
        for (const [m, gl] of arRows) {
          const isPreRow = m === preIdx;
          if (!mdcSet.has(m) && !isPreRow) continue;
          for (const ref of gl) {
            const g = gAt(ref);
            // у рядку Pre-MDC є ще й «помилкові» 961/963 — вони не група оплати
            if (isPreRow && !PRE.has(g.c)) continue;
            add(g, code, isCond(ref), 'ar');
          }
        }
      }
      let branch = 'втручання в межах класу діагнозу';
      if (!hits.size && anyGi) {
        const g801 = CORE.groups.find((g) => g.c === '801');
        if (g801) hits.set('801', { g: g801, via: new Set(ivCodes), cond: false, ours: true });
        branch = 'група 801 — загальне втручання, не пов’язане з основним діагнозом';
      }
      for (const h of hits.values()) h.t = sumOf(h.g, state);

      /* 2. Корені (ADRG). Рівні всередині кореня — не конкуренти між собою,
         а розвилка: вони описують той самий випадок з різною ознакою. */
      const roots = new Map();
      for (const h of hits.values()) {
        const r = h.g.root || h.g.c;
        if (!roots.has(r)) roots.set(r, { root: r, gs: [] });
        roots.get(r).gs.push(h);
      }
      /* Рівні кореня — властивість класифікації, а не досяжності через код:
         групи додатка 2 (F05A, F05B…) у Таблиці співставлення до втручань не
         прив'язані взагалі, тому з самих кандидатів розвилку не було б видно
         ніколи. Добудовуємо корінь із класифікації, лишаючи `via` порожнім —
         саме порожнеча й означає «цей рівень кодами не доводиться». */
      for (const R of roots.values()) {
        for (const g of CORE.groups) {
          if ((g.root || g.c) !== R.root || R.gs.some((x) => x.g.c === g.c)) continue;
          R.gs.push({ g, via: new Set(), cond: false, ours: false, t: sumOf(g, state) });
        }
      }
      for (const R of roots.values()) {
        R.gs.sort((a, b) => wOf(a.g) - wOf(b.g));
        /* Рівень бере участь у розвилці, якщо він досяжний уведеними кодами або
           якщо це додаток 2: там рівень вмикає обсяг закладу, і в Таблиці
           співставлення таких прив'язок до втручань немає взагалі. Решта
           добудованих рівнів лишається в таблиці як довідка — інакше діапазон
           роздувала б, наприклад, кератопластика C01A у випадку, де жоден код
           на неї не вказує. */
        for (const x of R.gs) x.reach = x.via.size > 0 || x.g.a === 'appendix-2';
        R.lv = R.gs.filter((x) => x.reach);
        if (!R.lv.length) R.lv = R.gs.slice();
        R.base = baseOf(R.lv);
        R.cond = R.lv.filter((x) => x.via.size).every((x) => x.cond);
        R.split = splitKind(R.lv);
        R.pick = levelByCodes(R.lv, R.split.kind);
        R.one = R.lv.length === 1 || R.split.kind === 'same' || !!R.pick;
        R.win = R.pick ? R.pick.g : (R.lv.length === 1 ? R.lv[0] : R.base);
        R.t = R.win.t;
      }

      /* 3. Вибір ADRG. Спершу — комбінації: там, де пара ADRG розрізняється
         набором кодів епізоду, вибір робить правило, а не черга за сумою.
         Решту шикуємо за вартістю базового рівня (Technical Specifications
         V10.0, розділ 5, критерій 1). Умовні кандидати поступаються безумовним
         незалежно від суми, а відкинуті правилом — усім іншим. */
      const comboNotes = applyCombo(roots, ivCodes);
      /* Специфічність перед вартістю — це другий критерій ієрархії IHACPA, і він
         прямо названий таким, що може перекривати перший. Міряємо його шириною
         ADRG: скільки різних втручань у нього ведуть. У MDC 02 це вирішує все —
         C01 «проникаюча травма ока» зібрала 274 втручання, C16 «операції на
         кришталику» 15, тож катаракта з видаленням кришталика більше не тікає
         в травму лише тому, що та дорожча. Корзина логарифмічна: близькі за
         шириною ADRG (F05 і F03 — 65 і 63) лишаються рівними, і між ними, як і
         раніше, вирішує вартість. */
      const breadthOf = (R) => Math.max(0, ...R.gs.map((x) => x.g.ni || 0));
      const bucket = (R) => {
        if (R.root === '801') return 99;      // 801 стоїть у кінці партиції втручань
        const n = breadthOf(R);
        return n ? Math.round(Math.log2(n)) : 98;
      };
      const out = (R) => (R.beaten || R.markerOnly ? 1 : 0);
      /* Pre-MDC іде поперед усього: у моделі AR-DRG це окремий крок ДО ієрархії
         втручань, а не найдорожчий кандидат у ній. */
      const pre = (R) => (PRE.has(R.root) ? 0 : 1);
      const order = [...roots.values()].sort((a, b) =>
        out(a) - out(b)
        || pre(a) - pre(b)
        || (a.cond ? 1 : 0) - (b.cond ? 1 : 0)
        || (a.countWin ? 0 : 1) - (b.countWin ? 0 : 1)
        || bucket(a) - bucket(b)
        || (b.base.t ? b.base.t.total : -1) - (a.base.t ? a.base.t.total : -1));
      const top = order.find((R) => R.t) || null;
      return { roots, order, top, comboNotes, branch, mdcSet, PRE };
    }
    return { buildCase, mdcIdxOf, splitKind, baseOf, wOf };
  }

  root.PMG_CASE = { create };
})(typeof window !== 'undefined' ? window : globalThis);
