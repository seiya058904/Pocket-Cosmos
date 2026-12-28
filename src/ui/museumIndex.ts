import type { CollectionEntry } from '../stage/kits';
import { h, icon, ICONS } from './dom';
import { formatNumber, GRADE_NAMES } from './widgets';

const PAGE = 6;
const SORTS = ['最近收藏', '品级', '估值'];
const FAMILIES = { terrestrial: '行星', giant: '巨星', star: '恒星', anomaly: '奇观 异象', structure: '奇观 巨构' };

function normalize(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[-－—]/gu, '');
}

/** A transient view of the collection. Never sort or mutate the save. */
export function buildMuseumIndex(items: readonly CollectionEntry[]) {
  const records = items.map(item => ({
    item,
    terms: normalize([item.code, item.name, item.appraisal.kind, GRADE_NAMES[item.grade], FAMILIES[item.spec.family],
      item.grade >= 3 ? '奇观' : '', ...item.appraisal.traits.map(t => t.name), ...item.appraisal.resources].join(' ')),
  }));
  return (query: string, order: number) => {
    const words = normalize(query).split(/\s+/u).filter(Boolean);
    return records.filter(r => words.every(w => r.terms.includes(w)))
      .map(r => r.item)
      .sort((a, b) => (order === 1 ? b.grade - a.grade : order === 2 ? b.value - a.value : 0)
        || b.acquiredAt - a.acquiredAt);
  };
}

export function museumIndex(items: readonly CollectionEntry[], current: string | undefined,
  select: (id: string) => void, close: () => void) {
  const search = buildMuseumIndex(items);
  const query = h('input', { type: 'search', 'aria-label': '查找藏品', placeholder: '名称、编号、类别或特质', autocomplete: 'off', maxlength: 100 });
  const list = h('div', { class: 'index-list' });
  list.style.setProperty('--rows', String(Math.min(PAGE, Math.max(1, items.length))));
  const total = h('span', { class: 'index-total num', role: 'status' });
  const prev = h('button', { class: 'icon-btn', 'aria-label': '上一页', onclick: () => turn(-1) }, icon(ICONS.prev));
  const next = h('button', { class: 'icon-btn', 'aria-label': '下一页', onclick: () => turn(1) }, icon(ICONS.next));
  const sort = SORTS.map((name,i) => h('button', { class: 'text-btn', 'aria-pressed': String(i === 0), text: name,
    onclick: () => {
      order = i;
      sort.forEach((b,j) => b.setAttribute('aria-pressed', String(j === i)));
      refresh();
    },
  }));
  const panel = h('div', { class: 'panel index-panel interactive', role: 'dialog', 'aria-modal': 'true', 'aria-label': '馆藏索引', tabindex: '-1' },
    h('div', { class: 'index-head' }, h('h2', { text: '馆藏索引' }), h('button', { class: 'text-btn', text: '关闭', onclick: close })),
    h('label', { class: 'index-query' }, icon(ICONS.search), query),
    h('div', { class: 'index-sort', role: 'group', 'aria-label': '排序' }, ...sort),
    list, h('footer', { class: 'index-nav' }, prev, total, next));
  const sheet = h('div', { class: 'sheet interactive', onclick: (e: Event) => e.target === sheet && close() }, panel);

  let order = 0, start = 0, rows = search('', order);
  function refresh() {
    rows = search(query.value, order);
    start = 0;
    draw();
  }
  function turn(dir: number) {
    const offset = start + dir * PAGE;
    if (offset < 0 || offset >= rows.length) return;
    start = offset;
    draw();
    if (document.activeElement === document.body) query.focus({ preventScroll: true });
  }
  function draw() {
    const visible = rows.slice(start, start + PAGE);
    list.replaceChildren(...visible.map(it =>
      h('button', { class: 'index-row', 'aria-current': it.id === current ? 'true' : undefined,
        style: '--accent: var(--g' + it.grade + ')', onclick: () => select(it.id) },
        h('span', { class: 'index-grade', text: GRADE_NAMES[it.grade] }),
        h('span', { class: 'index-identity' }, h('span', { class: 'body-name', text: it.name }),
          h('span', { class: 'index-kind' }, h('span', { class: 'num', text: it.code }), ' · ', it.appraisal.kind)),
        h('span', { class: 'index-value num', text: '✦ ' + formatNumber(it.value) }), icon(ICONS.next))));
    if (!visible.length) list.append(h('p', { text: '没有找到匹配的藏品' }));
    total.textContent = rows.length ? `${start + 1}–${start + visible.length}　共 ${rows.length} 件` : '0 件';
    prev.disabled = start === 0;
    next.disabled = start + PAGE >= rows.length;
  }
  query.addEventListener('input', refresh);
  panel.addEventListener('keydown', e => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' && e.target === query) {
      e.preventDefault();
      if (rows[start]) select(rows[start].id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const buttons = [...list.querySelectorAll('button')];
      const down = e.key === 'ArrowDown';
      const index = buttons.indexOf(e.target as HTMLButtonElement);
      if (index < 0 && e.target !== query) return;
      e.preventDefault();
      if (e.target === query) buttons[down ? 0 : buttons.length - 1]?.focus();
      else if (buttons[index + (down ? 1 : -1)]) buttons[index + (down ? 1 : -1)].focus();
      else if (down ? !next.disabled : !prev.disabled) {
        turn(down ? 1 : -1);
        const entries = list.querySelectorAll('button');
        entries[down ? 0 : entries.length - 1]?.focus();
      } else query.focus();
    }
  });
  draw();
  return { panel, sheet, query };
}
