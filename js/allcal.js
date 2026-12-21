/* 兩店行事曆：兩家店的行事曆並排顯示（唯讀）；僅超級管理員、同時授權兩店的店長 */
(function () {
  'use strict';
  const { h, mount, shell } = APP;
  const L = LIB;
  let sel = null, seq = 0;

  APP.pages.allcal = async () => {
    const my = ++seq;
    if (!sel) { const t = L.todayTW(); sel = t.m === 12 ? { y: t.y + 1, m: 1 } : { y: t.y, m: t.m + 1 }; }
    const go = (d) => { const n = sel.m + d; sel = n < 1 ? { y: sel.y - 1, m: 12 } : n > 12 ? { y: sel.y + 1, m: 1 } : { y: sel.y, m: n }; APP.pages.allcal(); };
    const bar = h('div', { class: 'bar' }, h('button', { onclick: () => go(-1) }, '◀'), h('span', { class: 'mo' }, `${sel.y} 年 ${sel.m} 月`), h('button', { onclick: () => go(1) }, '▶'),
      h('button', { onclick: () => { const t = L.todayTW(); sel = { y: t.y, m: t.m }; APP.pages.allcal(); } }, '本月'),
      h('button', { onclick: () => { const t = L.todayTW(); sel = t.m === 12 ? { y: t.y + 1, m: 1 } : { y: t.y, m: t.m + 1 }; APP.pages.allcal(); } }, '下個月'));
    const body = h('div', {}, h('p', { class: 'meta' }, '載入中…'));
    mount(...shell('allcal', h('h2', {}, '兩店行事曆'), bar, body));
    try {
      const sheets = [];
      for (const s of CONFIG.STORES) sheets.push(await APP.calSheet(s, sel.y, sel.m)); // 依序讀取，避免互相覆蓋
      if (my !== seq) return;
      const title = `兩店行事曆 ${sel.y}年${sel.m}月`;
      const pair = h('div', { class: 'sheet cal pair' }, h('div', { class: 'pairgrid' }, sheets));
      const exp = L.exportBar(() => pair, () => title, () => ({ page: 'allcal', month: `${sel.y}-${L.pad(sel.m)}` }));
      body.replaceChildren(h('p', { class: 'meta' }, '兩家店的行事曆並排顯示（唯讀）。內容來自各店「排班表」；要修改請到各店的排班表或行事曆。'), exp, pair);
    } catch (e) { if (my === seq) body.replaceChildren(h('div', { class: 'msg err' }, '讀取失敗：' + e.message)); }
  };
})();
