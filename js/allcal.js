/* 兩店行事曆並排（唯讀）：由「行事曆」頁的店別選單「兩店並排」使用；僅超級管理員、同時授權兩店的店長 */
(function () {
  'use strict';
  const { h } = APP;
  const L = LIB;
  APP.calPair = async (y, m) => {
    const sheets = [];
    for (const s of CONFIG.STORES) sheets.push(await APP.calSheet(s, y, m)); // 依序讀取，避免互相覆蓋
    const title = `兩店行事曆 ${y}年${m}月`;
    const pair = h('div', { class: 'sheet cal pair' }, h('div', { class: 'pairgrid' }, sheets));
    const exp = L.exportBar(() => pair, () => title, () => ({ page: 'calendar', store: 'pair', month: `${y}-${L.pad(m)}` }));
    return [h('p', { class: 'meta' }, '兩家店的行事曆並排顯示（唯讀）。內容來自各店「排班表」；要修改請切換到單一店別。'), exp, pair];
  };
})();
