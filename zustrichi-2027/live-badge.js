/* «Нарада наживо»: коли трансляція йде (оновлення в zustrich_live за сьогодні не старші за 5 хв,
   те саме правило, що «наживо» в live.js), елементи [data-zm-live] отримують клас is-on, і по рамці
   біжить фіолетовий вогник (live-glow.css). Елемент з атрибутом hidden (кнопка на головній) показується
   лише на час трансляції; .zm-live-state усередині - мітка «йде зараз». Без входу RLS нічого не віддасть. */
const sb = window.__pmgSb;
const els = [...document.querySelectorAll('[data-zm-live]')];
const hide = els.map((e) => e.hidden);
const d0 = new Date();
const DATE = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
let lastAt = 0;

function paint() {
  const on = lastAt && Date.now() - lastAt < 5 * 60 * 1000;
  els.forEach((e, i) => {
    e.classList.toggle('is-on', !!on);
    if (hide[i]) e.hidden = !on;
    const st = e.querySelector('.zm-live-state'); if (st) st.hidden = !on;
  });
}

async function check() {
  const { data, error } = await sb.from('zustrich_live').select('updated_at')
    .eq('meet_date', DATE).order('updated_at', { ascending: false }).limit(1);
  if (!error && data && data[0]) lastAt = Math.max(lastAt, Date.parse(data[0].updated_at));
  paint();
}

async function start() {
  if (!sb || !els.length) return;
  const { data } = await sb.auth.getSession();
  if (!data.session) return;
  await check();
  sb.channel('zustrich-live-badge-' + DATE)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'zustrich_live', filter: `meet_date=eq.${DATE}` },
      (p) => { if (p.new && p.new.updated_at) { lastAt = Math.max(lastAt, Date.parse(p.new.updated_at)); paint(); } })
    .subscribe();
  setInterval(check, 60000); // запас, якщо Realtime обірветься
  setInterval(paint, 15000); // вогник гасне, коли оновлень понад 5 хв немає
}

start();
