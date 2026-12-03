/* Ретранслятор: панель асистента у вкладці Teams (tools/zustrich/panel.js) шле сюди картки через postMessage,
   це вікно пише їх у Supabase (zustrich_live) від імені співробітника, який увійшов на портал.
   Сторінка «Наживо» (live.html) їх показує. Вікно відкриває кнопка 📡 на панелі - лише справжнім кліком. */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const sb = window.__pmgSb || (window.__pmgSb = createClient('https://qdqtkvyvhtjgxpxnvblk.supabase.co', 'sb_publishable_YXDm02hDBzLQmsUuVnZ_Og_IxQ60VCz'));
const ORIGIN_OK = /^https:\/\/([a-z0-9-]+\.)*(teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const $st = document.getElementById('st');
const sent = new Map();          // card_no -> підпис уже надісланого
let user = null, nCards = 0, lastErr = '', queue = null, busy = false;

const say = (txt, err) => { $st.textContent = txt; $st.className = err ? 'err' : ''; };
const reply = (src, origin, extra) => { try { src.postMessage({ type: 'zz-relay', ok: !lastErr && !!user, n: nCards, err: lastErr, ...extra }, origin); } catch (e) { /* вікно Teams закрито */ } };

async function init() {
  const { data } = await sb.auth.getSession();
  user = data.session && data.session.user;
  if (!user) { say('Ви не увійшли на портал. Увійдіть на rpe-pmg.org.ua у цьому браузері й натисніть 📡 ще раз.', true); return; }
  say('готово, чекаю на картки з Teams…');
  if (window.opener) window.opener.postMessage({ type: 'zz-relay', ok: true, n: 0, hello: true }, '*');
}

async function flush() {
  if (busy || !queue) return;
  busy = true;
  const { msg, src, origin } = queue; queue = null;
  try {
    const rows = [];
    for (const c of msg.cards) {
      const row = { meet_date: msg.date, card_no: c.no, t: c.t || '', zoz: c.zoz || '', q: c.q || '', say: c.say || '', src: c.src || '',
        more: c.more || '', nszu: c.nszu || '', alert: !!c.alert, mine: !!c.mine };
      const sig = JSON.stringify(row);
      if (sent.get(c.no) !== sig) { rows.push(row); sent.set(c.no, sig); }
    }
    if (rows.length) {
      const { error } = await sb.from('zustrich_live').upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })));
      if (error) { for (const r of rows) sent.delete(r.card_no); throw error; }
    }
    nCards = msg.cards.filter((c) => c.no > 0).length; lastErr = '';
    say(`транслюю: ${nCards} карток · ${new Date().toTimeString().slice(0, 8)}. Вікно не закривайте.`);
  } catch (e) {
    lastErr = String(e.message || e);
    say('помилка запису: ' + lastErr + (/relation|does not exist|schema cache/.test(lastErr) ? ' (таблицю zustrich_live ще не створено - міграція)' : ''), true);
  }
  reply(src, origin);
  busy = false;
  if (queue) flush();
}

addEventListener('message', (ev) => {
  if (!ORIGIN_OK.test(ev.origin) || !ev.data || ev.data.type !== 'zz-live' || !Array.isArray(ev.data.cards)) return;
  if (!user) { reply(ev.source, ev.origin, { err: 'не увійшли на портал' }); return; }
  queue = { msg: ev.data, src: ev.source, origin: ev.origin };   // лише найсвіжіший знімок
  flush();
});

init();
