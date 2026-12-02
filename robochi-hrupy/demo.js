/* Вигадані дані для ?demo=1: перевірка верстки без бази. Справжнього вмісту груп тут немає й бути не повинно. */
export function demoDb() {
  const now = Date.now();
  const iso = (days) => new Date(now + days * 864e5).toISOString().slice(0, 10);
  const G = 'g-demo';
  const groups = [
    { id: G, title: 'Демонстраційна робоча група з прикладом довгої назви', short: 'Демо-група', description: 'Вигадана група для перевірки верстки розділу.', chat_name: 'Демо-чат', last_sync_at: new Date(now).toISOString() },
    { id: 'g-2', title: 'Друга група', short: 'Друга', description: '' },
  ];
  const items = [
    { id: 'f1', group_id: G, kind: 'facility', title: 'КНП «Вигадана обласна клінічна лікарня» Зразкової обласної ради', status: 'voting',
      meta: { city: 'Зразків', age: 'дорослі', edrpou: '00000000', directions: '+ напрям перший\n? напрям другий | 8 пацієнтів у документах, 16 зі слів закладу\n- напрям третій\nнапрям четвертий' },
      body: 'Учасник А. — проти другого напряму.\nУчасниця Б. — підтримує за умови додаткових даних.' },
    { id: 'f2', group_id: G, kind: 'facility', title: 'ДУ «Вигаданий науковий центр»', status: 'review', meta: { city: 'Київ', directions: 'напрям п\'ятий' }, body: '' },
    { id: 'f3', group_id: G, kind: 'facility', title: 'КП «Зразкове обласне медичне об\'єднання»', status: 'approved', meta: { age: 'діти' }, body: '' },
    { id: 'd1', group_id: G, kind: 'doc', title: 'Додаток 2 (доопрацьований).docx', item_date: iso(-20), author: 'Секретар групи', facility_id: 'f1', url: 'https://example.org/doc', body: 'Перелік напрямів і кількість пацієнтів за нозологіями.' },
    { id: 'd2', group_id: G, kind: 'doc', title: 'Лист закладу.pdf', item_date: iso(-25), author: 'Секретар групи', facility_id: 'f1' },
    { id: 'n1', group_id: G, kind: 'note', item_date: iso(-1), author: 'Учасниця В.', title: 'Питає, коли надійдуть документи закладу, подані у вересні', body: '', facility_id: 'f2' },
    { id: 'n2', group_id: G, kind: 'note', item_date: iso(-30), author: 'Секретар групи', title: 'Проголосували 13 із 24, просить решту терміново заповнити форму', body: 'Строк — до кінця дня.', facility_id: 'f1' },
    { id: 'n3', group_id: G, kind: 'note', item_date: iso(-30), author: 'Учасник А.', title: 'Проголосував минулого тижня', facility_id: 'f1' },
    { id: 'q1', group_id: G, kind: 'question', title: 'Проголосувати у формі щодо вигаданої лікарні', due_date: iso(1), status: 'open', facility_id: 'f1', body: 'Перевірити, чи мій голос зараховано.' },
    { id: 'q2', group_id: G, kind: 'question', title: 'Надати пропозиції до пакета документів', due_date: iso(-3), status: 'open', facility_id: 'f2' },
    { id: 'q3', group_id: G, kind: 'question', title: 'Дочекатися результату голосування', status: 'open' },
    { id: 'q4', group_id: G, kind: 'question', title: 'Переглянути перший пакет', status: 'done', due_date: iso(-40) },
  ];
  const meetings = [
    { id: 'm1', group_id: G, title: 'Засідання групи: розгляд вигаданої лікарні', starts_at: new Date(now + 26 * 36e5).toISOString(), duration_min: 90, place: 'Teams', link: 'https://example.org/meet', agenda: '1. Напрями закладу.\n2. Результати голосування.', remind_min: 30 },
    { id: 'm0', group_id: G, title: 'Презентація закладу', starts_at: new Date(now - 40 * 864e5).toISOString(), duration_min: 60, place: 'Teams', summary: 'Домовилися запросити додаткові дані за двома напрямами.', remind_min: 30 },
  ];
  let n = 0;
  const table = (t) => (t === 'wg_groups' ? groups : t === 'wg_meetings' ? meetings : items);
  return {
    async groups() { return groups.slice(); },
    async load(gid) { return { items: items.filter((i) => i.group_id === gid), meetings: meetings.filter((m) => m.group_id === gid).sort((a, b) => a.starts_at.localeCompare(b.starts_at)) }; },
    async save(t, row) {
      const list = table(t);
      const old = list.find((x) => x.id === row.id);
      if (old) return Object.assign(old, row, { updated_at: new Date().toISOString() });
      const fresh = { id: 'new-' + (++n), created_at: new Date().toISOString(), meta: {}, ...row };
      list.push(fresh);
      return fresh;
    },
    async remove(t, id) { const list = table(t); const i = list.findIndex((x) => x.id === id); if (i >= 0) list.splice(i, 1); },
    async upload() { throw new Error('У демо-режимі файли не зберігаються.'); },
    async download() { return new Blob(['демо']); },
    async unlink() {},
  };
}
