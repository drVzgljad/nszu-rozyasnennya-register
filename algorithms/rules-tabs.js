/* «Правила кодування» — смуга вкладок: наказ № 377, наказ № 182, правила амбулаторки (пакет 9) і
 * правила МКХ-10 про основний стан (з 18.12.2026 — перенесено з «Кодування випадку»). У меню це один пункт; кожна вкладка — власна сторінка з тим самим
 * макетом, тому глибокі посилання (?q=, ?code=) з Кодера й роз'яснень працюють, як раніше.
 *
 * Перелік вкладок — тут і лише тут. Новий документ правил = рядок у TABS і сторінка з
 *   <nav class="rules-tabs" id="rulesTabs" aria-label="Правила кодування"></nav>
 *   <script src="rules-tabs.js?v=…"></script>
 * одразу за нею (звичайний скрипт, без defer: смуга має стояти до того, як auth-v2
 * сховає вкладки, закриті роллю, — він шукає елементи з data-role).
 *
 * Перехід на іншу вкладку переносить запит: код, уведений тут, одразу шукається там.
 */
(function () {
  'use strict';

  const TABS = [
    { id: '377', href: 'index.html', input: 'algorithmSearch', role: 'expert',
      title: 'Наказ № 377', sub: 'амбулаторно-асоційовані стани, правила обліку' },
    { id: '182', href: 'rehab.html', input: 'rehabSearch',
      title: 'Наказ № 182', sub: 'кодування реабілітації' },
    { id: 'amb', href: 'ambulatory.html', input: 'ambSearch', role: 'expert',
      title: 'Пакет 9', sub: 'кодування амбулаторки' },
    // довідка без пошуку: запит із сусідньої вкладки сюди не переноситься
    { id: 'mkh', href: 'mkh10.html', input: null,
      title: 'МКХ-10', sub: 'основний стан, MB1–MB5, хрестик і зірочка' },
  ];

  const nav = document.getElementById('rulesTabs');
  if (!nav) return;
  const page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const cur = (TABS.find((t) => t.href === page) || TABS[0]).id;

  nav.innerHTML = '<span class="rules-label">Правила кодування</span>' + TABS.map((t) =>
    `<a class="rules-tab${t.id === cur ? ' is-active' : ''}" href="${t.href}" data-tab="${t.id}"` +
    `${t.role ? ` data-role="${t.role}"` : ''}${t.id === cur ? ' aria-current="page"' : ''}>` +
    `<b>${t.title}</b><span>${t.sub}</span></a>`).join('');

  nav.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a.rules-tab');
    if (!a || a.dataset.tab === cur) return;
    const me = TABS.find((t) => t.id === cur);
    const box = me && me.input && document.getElementById(me.input);
    const q = box && box.value ? box.value.trim() : '';
    const base = a.getAttribute('href').split('?')[0];
    const to = TABS.find((t) => t.id === a.dataset.tab);
    a.setAttribute('href', q && to && to.input ? base + '?q=' + encodeURIComponent(q) : base);
  });
})();

/* Підсвічування знайденого — одне на всі вкладки правил: RULES_MARK(корінь, запит) обгортає збіги
 * в <mark> у тексті, який уже намальовано (картки, права панель). Спершу шукає запит цілком; якщо
 * так його немає (він збігся на стику полів: «a08.0 ротавірусний»), — кожне слово окремо.
 * Поля вводу, <textarea> і вже підсвічене не чіпає. */
(function () {
  'use strict';
  const SKIP = { MARK: 1, TEXTAREA: 1, SCRIPT: 1, STYLE: 1, SELECT: 1, INPUT: 1 };
  const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

  function pass(root, re) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        for (let el = node.parentNode; el && el !== root; el = el.parentNode) {
          if (SKIP[el.nodeName]) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let made = 0;
    nodes.forEach((node) => {
      const text = node.nodeValue;
      re.lastIndex = 0;
      let m, last = 0, frag = null;
      while ((m = re.exec(text))) {
        if (!m[0]) { re.lastIndex++; continue; }
        frag = frag || document.createDocumentFragment();
        frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const mark = document.createElement('mark');
        mark.textContent = m[0];
        frag.appendChild(mark);
        last = m.index + m[0].length;
        made++;
      }
      if (!frag) return;
      frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
    return made;
  }

  window.RULES_MARK = function (root, raw) {
    const query = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!root || query.length < 2) return 0;
    // пісочниця тестів без обходу дерева: підсвічування — лише в браузері
    if (typeof NodeFilter === 'undefined' || !document.createTreeWalker) return 0;
    const whole = pass(root, new RegExp(rx(query), 'gi'));
    if (whole) return whole;
    const words = query.split(' ').filter((w) => w.length >= 2);
    if (words.length < 2) return 0;
    words.sort((a, b) => b.length - a.length);
    return pass(root, new RegExp(words.map(rx).join('|'), 'gi'));
  };
})();
