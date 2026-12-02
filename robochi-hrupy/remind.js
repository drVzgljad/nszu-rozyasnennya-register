/* Нагадування про зустрічі й строки робочих груп — на будь-якій сторінці порталу.
   Вантажить auth-v2.js для власника розділу. Читає wg_meetings / wg_items (RLS віддає лише свої рядки).
   Кожне нагадування показується один раз: позначка в localStorage. Помилки тихі — розділ особистий,
   і в решти користувачів запит просто нічого не повертає. */
const CHECK_EVERY = 10 * 60 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '');
const timers = new Map();
let prefix = './';

function seen(key) {
  try {
    if (localStorage.getItem(key)) return true;
    localStorage.setItem(key, '1');
  } catch (_) { /* приватний режим: покажемо ще раз */ }
  return false;
}

function box() {
  let el = document.getElementById('wg-remind');
  if (el) return el;
  const css = document.createElement('style');
  css.textContent = `
#wg-remind{position:fixed;right:18px;bottom:84px;z-index:9000;width:min(380px,calc(100vw - 24px));display:grid;gap:8px}
#wg-remind .wgr{display:grid;gap:6px;padding:12px 14px;border-radius:12px;border:1px solid var(--line,#d7e3ec);
  border-left:5px solid var(--accent,#2f6b9e);background:var(--surface,#fff);color:var(--ink,#1c2b39);
  box-shadow:0 10px 30px rgba(0,0,0,.22);font:14px/1.4 inherit}
#wg-remind .wgr.soon{border-left-color:#d98a00}
#wg-remind .wgr b{font-size:15px}
#wg-remind .wgr span{color:var(--muted,#647688);font-size:13px}
#wg-remind .wgr div{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
#wg-remind a,#wg-remind button{padding:6px 12px;border-radius:8px;border:1px solid var(--line,#d7e3ec);background:var(--surface,#fff);
  color:var(--ink,#1c2b39);font:inherit;font-size:13px;font-weight:600;text-decoration:none;cursor:pointer}
#wg-remind a.go{background:var(--accent,#2f6b9e);border-color:var(--accent,#2f6b9e);color:#fff}
@media (max-width:980px){#wg-remind{right:12px;bottom:150px}}`;
  document.head.appendChild(css);
  el = document.createElement('div');
  el.id = 'wg-remind';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  document.body.appendChild(el);
  return el;
}

function toast({ title, sub, link, soon, tab }) {
  const card = document.createElement('div');
  card.className = 'wgr' + (soon ? ' soon' : '');
  const b = document.createElement('b');
  b.textContent = title;
  const s = document.createElement('span');
  s.textContent = sub;
  const row = document.createElement('div');
  if (link) {
    const a = document.createElement('a');
    a.className = 'go'; a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Приєднатися';
    row.appendChild(a);
  }
  const open = document.createElement('a');
  open.href = `${prefix}robochi-hrupy/index.html?tab=${tab}`;
  open.textContent = 'Відкрити групу';
  if (!link) open.className = 'go';
  const x = document.createElement('button');
  x.type = 'button'; x.textContent = 'Зрозуміло';
  x.addEventListener('click', () => card.remove());
  row.append(open, x);
  card.append(b, s, row);
  box().appendChild(card);
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body: sub, icon: prefix + 'assets/nszu-shield.svg', tag: 'wg-' + title }); } catch (_) { /* не критично */ }
  }
}

function meetingSoon(m) {
  if (seen(`wg-rem:${m.id}:soon:${m.starts_at}`)) return;
  const t = new Date(m.starts_at);
  const mins = Math.round((t - Date.now()) / 60000);
  toast({
    title: mins > 0 ? `Через ${mins} хв — ${m.title}` : `Уже триває — ${m.title}`,
    sub: `Початок о ${hm(t)}${m.place ? ' · ' + m.place : ''}`,
    link: safeUrl(m.link), soon: true, tab: 'meetings',
  });
}

async function check(sb) {
  const now = new Date();
  const from = new Date(now.getTime() - 3 * 36e5).toISOString();
  const to = new Date(now.getTime() + 36 * 36e5).toISOString();
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 864e5));

  const { data: meetings, error } = await sb.from('wg_meetings')
    .select('id,title,starts_at,duration_min,place,link,remind_min').gte('starts_at', from).lte('starts_at', to).order('starts_at');
  if (error) return;
  for (const m of meetings || []) {
    const t = new Date(m.starts_at);
    const end = t.getTime() + (m.duration_min || 60) * 60000;
    if (end < Date.now()) continue;
    const day = dayKey(t);
    const fireAt = m.remind_min ? t.getTime() - m.remind_min * 60000 : null;
    // Якщо «за N хв» уже настало, денне нагадування зайве: покажемо одне
    if ((day === today || day === tomorrow) && t > now && !(fireAt && fireAt <= Date.now())
        && !seen(`wg-rem:${m.id}:day:${today}`)) {
      toast({
        title: `${day === today ? 'Сьогодні' : 'Завтра'} о ${hm(t)} — ${m.title}`,
        sub: `Зустріч робочої групи${m.place ? ' · ' + m.place : ''}`,
        link: day === today ? safeUrl(m.link) : '', tab: 'meetings',
      });
    }
    if (!fireAt) continue;
    if (fireAt <= Date.now()) meetingSoon(m);
    else if (fireAt - Date.now() < 12 * 36e5 && timers.get(m.id) !== m.starts_at) {
      timers.set(m.id, m.starts_at);
      setTimeout(() => meetingSoon(m), fireAt - Date.now());
    }
  }

  if (seen(`wg-rem:due:${today}`)) return;
  const { data: due } = await sb.from('wg_items').select('id,title,due_date')
    .eq('kind', 'question').neq('status', 'done').lte('due_date', tomorrow).order('due_date');
  if (due && due.length) {
    const first = due[0];
    const d = String(first.due_date).split('-').reverse().join('.');
    toast({
      title: due.length === 1 ? `Строк ${d}: ${first.title}` : `Строки робочих груп: ${due.length}`,
      sub: due.length === 1 ? 'Питання робочої групи ще відкрите' : `Найближчий — ${d}: ${first.title}`,
      tab: 'questions',
    });
  }
}

let started = false;
export function start(sb, pathPrefix) {
  if (started || !sb) return;
  started = true;
  prefix = pathPrefix || './';
  const run = () => check(sb).catch(() => {});
  run();
  setInterval(run, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
}
