/* pmg-focus.js — кнопка «Лише …» біля заголовка розділу (з 16.12.2026).
 *
 * Згортає шапку й підказки розділу, робоча частина розтягується на весь екран; вибір
 * запам'ятовується окремо для кожного розділу. Кнопка — баклажанна, з повільним пульсом
 * (той самий тон, що й «Увійти в кімнату» у «Справах»).
 *
 * Розмітка (звичайний <script defer> після неї):
 *   <div class="pmg-focus-row">
 *     <h1>Кадри</h1>
 *     <button class="pmg-focus-btn" type="button" data-focus="kadry-focus"
 *             data-on="⤡ Показати шапку" data-off="⤢ Лише Кадри"></button>
 *   </div>
 * Що ховати — або позначки в розмітці (без власних стилів розділу):
 *   pmg-focus-hide — сховати; pmg-focus-wide — зняти max-width; pmg-focus-compact — стиснути шапку,
 * або правила `body.pmg-focus …` у стилях розділу, якщо треба більше (висота колонок тощо).
 * Модуль перемикає клас `pmg-focus` на <body> і прокручує до рядка заголовка.
 *
 * Необов'язково: data-title-on / data-title-off — підказки при наведенні; data-scroll-to — селектор
 * того, що має стати вгорі екрана (типово — рядок заголовка), напр. смуга вкладок над заголовком.
 * Використовують навігатор пакетів, паспорт пакета, Кодер, Кадри, Обладнання, НК 025, НК 026,
 * Таблиця співставлення, Правила кодування. Новий розділ
 * підключає цей модуль, а не копіює кнопку.
 */
(function () {
  'use strict';

  const CSS = `
.pmg-focus-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
.pmg-focus-row h1 { margin-bottom: 0; }
.pmg-focus-btn {
  --focus-glow: 108, 52, 96; --focus-bg: #6c3460; --focus-bg-h: #7d3f70;
  padding: 8px 16px; border: 1px solid rgba(var(--focus-glow), .9); border-radius: 999px;
  color: #fff; background: var(--focus-bg); font: inherit; font-size: 14px; font-weight: 600;
  line-height: 1.3; cursor: pointer; white-space: nowrap;
  animation: pmg-focus-glow 3s ease-in-out infinite;
}
:root.dark-theme .pmg-focus-btn { --focus-glow: 192, 120, 176; --focus-bg: #7a3d6d; --focus-bg-h: #8d4a7f; }
.pmg-focus-btn:hover { background: var(--focus-bg-h); }
@keyframes pmg-focus-glow {
  0%, 100% { box-shadow: inset 0 0 4px rgba(255, 255, 255, .12), 0 0 0 0 rgba(var(--focus-glow), .35); }
  50% { box-shadow: inset 0 0 12px rgba(255, 255, 255, .28), 0 0 0 5px rgba(var(--focus-glow), .18), 0 0 14px rgba(var(--focus-glow), .45); }
}
@media (prefers-reduced-motion: reduce) {
  .pmg-focus-btn { animation: none; box-shadow: 0 0 0 3px rgba(var(--focus-glow), .25), 0 0 10px rgba(var(--focus-glow), .35); }
}
body.pmg-focus .pmg-focus-row h1 { font-size: 22px; }
body.pmg-focus .pmg-focus-hide { display: none !important; }
body.pmg-focus .pmg-focus-wide { max-width: none !important; }
body.pmg-focus .pmg-focus-compact { padding-top: 10px !important; padding-bottom: 10px !important; gap: 0 !important; }
`;

  function injectStyle() {
    if (document.getElementById('pmg-focus-style')) return;
    const st = document.createElement('style');
    st.id = 'pmg-focus-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function init(btn) {
    if (!btn || btn.dataset.focusReady) return;
    btn.dataset.focusReady = '1';
    const key = btn.dataset.focus;
    const labelOn = btn.dataset.on || '⤡ Показати шапку';
    const labelOff = btn.dataset.off || '⤢ На весь екран';
    const apply = (on, scroll) => {
      document.body.classList.toggle('pmg-focus', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.textContent = on ? labelOn : labelOff;
      btn.title = on ? (btn.dataset.titleOn || 'Повернути шапку й підказки')
        : (btn.dataset.titleOff || 'Згорнути шапку й підказки, розділ на весь екран');
      if (!scroll) return;
      const row = (btn.dataset.scrollTo && document.querySelector(btn.dataset.scrollTo))
        || btn.closest('.pmg-focus-row') || btn;
      if (on) window.scrollTo({ top: row.getBoundingClientRect().top + window.scrollY - 8, behavior: 'smooth' });
      else window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    let on = false;
    try { on = localStorage.getItem(key) === '1'; } catch (e) { /* без сховища */ }
    apply(on, false);
    btn.addEventListener('click', () => {
      on = !on;
      try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* без сховища */ }
      apply(on, true);
    });
  }

  function boot() {
    injectStyle();
    document.querySelectorAll('.pmg-focus-btn[data-focus]').forEach(init);
  }

  window.PMG_FOCUS = { init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
