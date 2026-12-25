/* Алгоритм належності до пакета «за пакетом / за кодом» (PMG_PKG_RULES), з 18.12.2026.
   Одне джерело для «Кодування випадку» і Кодера: до того весь доступ до таблиць pmg_rules і
   pmg_rule_dicts жив усередині koduvannia.js, і Кодер не міг відповісти, до якого пакета віднесе
   випадок алгоритм НСЗУ. Без DOM: дані, підписи полів і текст умов. Розмітку малює сторінка.

   Свого клієнта Supabase НЕ заводимо: другий GoTrueClient на той самий ключ сховища дає два
   паралельні оновлення токена. Беремо готовий токен сесії, яку поклав auth-v2.js, і ходимо
   звичайним fetch. Замок справжній: дані в таблицях під RLS, без токена сервер не віддасть рядків. */
(function (root) {
  'use strict';
  const SB_URL = 'https://qdqtkvyvhtjgxpxnvblk.supabase.co';
  const SB_KEY = 'sb_publishable_YXDm02hDBzLQmsUuVnZ_Og_IxQ60VCz';
  const BOOT_KEY = 'portal-boot-v1';
  const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

  /* Чи користувач узагалі увійшов — зі знімка, який кладе auth-v2.js. */
  function user() {
    try {
      const s = JSON.parse((store() && store().getItem(BOOT_KEY)) || 'null');
      return s && s.uid ? s : null;
    } catch (e) { return null; }
  }

  /* Токен — зі сховища бібліотеки, формат якого плаває: один ключ; той самий, розрізаний на
     «.0», «.1»; значення в обгортці «base64-». Перебираємо всі варіанти. */
  function token() {
    try {
      const ls = store();
      if (!ls) return null;
      const keys = Object.keys(ls)
        .filter((k) => /^sb-.+-auth-token(\.\d+)?$/.test(k))
        .sort((a, b) => {
          const n = (k) => { const m = k.match(/\.(\d+)$/); return m ? +m[1] : -1; };
          return n(a) - n(b);
        });
      if (!keys.length) return null;
      let raw = keys.map((k) => ls.getItem(k) || '').join('');
      if (raw.startsWith('base64-')) {
        const bin = atob(raw.slice(7));
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        raw = new TextDecoder('utf-8').decode(bytes);
      }
      const s = JSON.parse(raw);
      return (s && (s.access_token ||
                    (s.currentSession && s.currentSession.access_token))) || null;
    } catch (e) { return null; }
  }

  /* PostgREST віддає щонайбільше 1000 рядків за запит, і limit цієї стелі не піднімає.
     Перелік діагнозів до однієї умови буває на 3 376 кодів — ходимо сторінками через Range. */
  const PAGE = 1000;
  async function get(path, paged = false) {
    const t = token();
    if (!t) throw new Error('немає сесії');
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const headers = { apikey: SB_KEY, Authorization: `Bearer ${t}` };
      if (paged) headers.Range = `${from}-${from + PAGE - 1}`;
      const r = await fetch(`${SB_URL}/rest/v1/${path}`, { headers });
      if (r.status === 401 || r.status === 403) throw new Error('сесія застаріла — увійдіть у портал ще раз');
      if (!r.ok && r.status !== 206) throw new Error(`Supabase ${r.status}`);
      const chunk = await r.json();
      if (!paged) return chunk;
      out.push(...chunk);
      if (chunk.length < PAGE || out.length > 40000) return out;
    }
  }

  let RULES = null, SMALLVALS = null;
  const dictCache = new Map(), codeCache = new Map();

  async function rules() {
    if (!RULES) RULES = await get('pmg_rules?select=*&order=pkg,sort_order&limit=2000');
    return RULES;
  }

  function dict(d, tab) {
    const key = `${d}|${tab}`;
    if (!dictCache.has(key)) {
      dictCache.set(key, get(`pmg_rule_dicts?select=code,name,min_bound,max_bound` +
        `&dict=eq.${encodeURIComponent(d)}&tab=eq.${encodeURIComponent(tab)}&order=code`, true));
    }
    return dictCache.get(key);
  }

  /* Документ написаний назвами полів ЕСОЗ. «encounter_type: 4» людині не читається: підпис
     українською, технічна назва — дрібним, для звірки з самою системою. */
  const FIELD_UA = {
    class: 'Умови надання',
    service_code: 'Код послуги',
    requester_position: 'Посада того, хто направив',
    episode_type: 'Тип епізоду',
    encounter_type: 'Тип взаємодії',
    performer_position: 'Посада виконавця',
    performer_position_copy: 'Посада виконавця (додатковий перелік)',
    sr_id: 'Електронне направлення',
    paper_referral_edrpou: 'Паперове направлення',
    priority_code: 'Код пріоритетності',
    principal_diagnosis: 'Основний діагноз',
    principal_diagnosis_copy: 'Основний діагноз (додатковий перелік)',
    pdx_clinical_status: 'Клінічний статус основного діагнозу',
    add_diagnoses: 'Супутні діагнози',
    declaration_employee_id: 'Декларація з лікарем',
    action_references: 'Втручання',
    action_references_2: 'Втручання, друга умова',
    action_references_3: 'Втручання, третя умова',
    adrg: 'Діагностично-споріднена група',
    admission_source: 'Джерело госпіталізації',
    admission_weight: 'Вага при народженні',
    person_gender: 'Стать',
    age_years: 'Вік, років',
    age_days: 'Вік, днів',
    add_req: 'Додаткові вимоги',
    has_contract: 'Чинний договір за пакетом',
    has_narco: 'Ліцензія на обіг наркотичних засобів',
  };

  const VALUE_UA = {
    INPATIENT: 'стаціонар', AMB: 'амбулаторно', PHC: 'первинна медична допомога',
    TREATMENT: 'лікування', PREVENTION: 'профілактика', DG: 'діагностика',
    PALLIATIVE_CARE: 'паліативна допомога', REHAB: 'реабілітація',
    discharge: 'виписка', service_delivery_location: 'за місцем надання послуг',
    virtual: 'дистанційно', home: 'удома', field: 'виїзд',
    system_referral: 'електронне направлення', blank_referral: 'паперове направлення',
    transfer: 'переведення з іншого закладу', transfer_in_LE: 'переведення в межах закладу',
    born_in_LE: 'народжений у закладі', third_party: 'третя сторона',
    'self_сonvers': 'самозвернення', emergency: 'екстрено',
    FEMALE: 'жіноча', MALE: 'чоловіча',
    active: 'активний', remission: 'ремісія', recurrence: 'рецидив', resolved: 'вирішений',
  };

  const fieldUa = (k) => FIELD_UA[k] || k;
  const valueUa = (v) => VALUE_UA[v] || v;

  /* Поля, у яких значення умови — номер вкладки словника. Решта несе значення прямо. */
  const DICT_FIELDS = {
    requester_position: 'requester_position', episode_type: 'episode_type',
    encounter_type: 'encounter_type', performer_position: 'performer_position',
    performer_position_copy: 'performer_position_copy',
    principal_diagnosis: 'principal_diagnosis',
    principal_diagnosis_copy: 'principal_diagnosis_copy',
    pdx_clinical_status: 'pdx_clinical_status',
    action_references: 'action_references',
    // друга й третя умови на втручання посилаються на той самий словник
    action_references_2: 'action_references', action_references_3: 'action_references',
    adrg: 'adrg', admission_source: 'admission_source',
    admission_weight: 'admission_weight', person_gender: 'person_gender',
    age_years: 'age_years', age_days: 'age_days',
  };

  /* Дрібні переліки (вік, стать, тип епізоду…) показуємо одразу текстом; великі (діагнози,
     втручання, ДСГ) — під кнопкою: там тисячі кодів. */
  const SMALL = ['episode_type', 'encounter_type', 'admission_source', 'person_gender',
                 'pdx_clinical_status', 'age_years', 'age_days', 'admission_weight'];

  async function loadSmall() {
    if (SMALLVALS) return;
    const rows = await get('pmg_rule_dicts?select=dict,tab,code,min_bound,max_bound' +
      `&dict=in.(${SMALL.join(',')})`, true);
    SMALLVALS = new Map();
    for (const r of rows) {
      const k = `${r.dict}|${r.tab}`;
      if (!SMALLVALS.has(k)) SMALLVALS.set(k, []);
      SMALLVALS.get(k).push(r);
    }
  }

  function rangeUa(r, unit) {
    const lo = r.min_bound, hi = r.max_bound;
    if (hi === 'inf' || hi === null || hi === undefined || hi === '') return `від ${lo} ${unit}`;
    if (lo === '0' || lo === 0) return `до ${hi} ${unit}`;
    return `${lo}–${hi} ${unit}`;
  }

  function smallText(field, tab) {
    const d = DICT_FIELDS[field];
    const rows = (SMALLVALS && SMALLVALS.get(`${d}|${tab}`)) || [];
    if (!rows.length) return null;
    const unit = field === 'age_years' ? 'р.' : field === 'age_days' ? 'дн.' : 'г';
    const parts = rows.map((r) => r.code ? valueUa(r.code) : rangeUa(r, unit));
    return [...new Set(parts)].join(' · ');
  }

  /* Умови правила як дані: { key, label, known (є підпис), text | dict: {dict, tab} }.
     text — готове значення; dict — великий перелік, який сторінка відкриває кнопкою. */
  function conds(rule) {
    const out = [];
    for (const [k, v] of Object.entries((rule && rule.cond) || {})) {
      const c = { key: k, label: fieldUa(k), known: !!FIELD_UA[k], text: null, dict: null };
      if (v === 'так') c.text = 'потрібне';
      else if (k === 'has_contract') c.text = `пакет ${v}`;
      else if (!DICT_FIELDS[k]) c.text = valueUa(v);
      else {
        const inline = SMALL.includes(k) ? smallText(k, v) : null;
        if (inline !== null && inline !== undefined) c.text = inline;
        else c.dict = { dict: DICT_FIELDS[k], tab: v };
      }
      out.push(c);
    }
    return out;
  }

  /* Пакети, чиї правила посилаються на переліки з цим кодом (діагноз, втручання, посада…). Поле
     service_code правила — номер послуги в межах пакета («5.1»), а не код ЕСОЗ: за ним не шукаємо. */
  function byCode(code) {
    if (!codeCache.has(code)) {
      codeCache.set(code, (async () => {
        const R = await rules();
        const hits = await get('pmg_rule_dicts?select=dict,tab,name' +
          `&code=eq.${encodeURIComponent(code)}`, true);
        const where = [...new Set(hits.map((h) => `${h.dict}|${h.tab}`))];
        const ws = new Set(where);
        const rows = R.filter((r) => Object.entries(r.cond || {}).some(([k, v]) => ws.has(`${k}|${v}`)));
        const pkgs = new Map();
        for (const r of rows) {
          if (!pkgs.has(r.pkg)) pkgs.set(r.pkg, []);
          pkgs.get(r.pkg).push(r);
        }
        return { code, name: (hits[0] && hits[0].name) || '', where, pkgs, found: hits.length > 0 };
      })());
      codeCache.get(code).catch(() => codeCache.delete(code));
    }
    return codeCache.get(code);
  }

  async function byPkg(pkg) {
    const R = await rules();
    return R.filter((r) => !pkg || r.pkg === String(pkg));
  }

  async function packages() {
    const R = await rules();
    return [...new Set(R.map((r) => r.pkg))].sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
  }

  root.PMG_PKG_RULES = { url: SB_URL, key: SB_KEY, user, token, get, rules, dict, loadSmall, conds, byCode, byPkg, packages, fieldUa, valueUa,
    FIELD_UA, DICT_FIELDS, SMALL };
})(typeof window !== 'undefined' ? window : globalThis);
