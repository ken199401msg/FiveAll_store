/* 年終核對：師傅為欄、月份為列。月獎金＝業績達 90,000 發 500，每多 10,000 加 500。
   資料由 RPC year_end_data 取得（整年完整，不受「資料起始日」截斷）。 */
(function () {
  'use strict';
  const { h, mount, shell, sb } = APP;
  const L = LIB;
  const BASE = 90000, STEP = 10000, UNIT = 500;
    let sel = null, seq = 0;

  APP.pages.yearend = render;

  async function render() {
    const my = ++seq;
    const stores = L.myStores();
    const opts = stores.length > 1 ? [...stores, '匯總'] : stores.slice();
    if (!sel) sel = { y: L.todayTW().y, store: opts[0] };
    if (!opts.includes(sel.store)) sel.store = opts[0];
    if (!opts.length) { mount(...shell('yearend', h('h2', {}, '年終核對'), h('div', { class: 'msg info' }, '尚未授權任何店別，請聯絡管理員。'))); return; }
    const body = h('div', {}, h('p', { class: 'meta' }, '載入中…'));
    const storeSel = h('select', { onchange: (e) => { sel.store = e.target.value; render(); } }, opts.map((s) => h('option', { value: s, selected: s === sel.store }, s)));
    const picker = h('div', { class: 'row' }, storeSel,
      h('button', { onclick: () => { sel.y--; render(); } }, '◀'), h('b', { style: 'padding:0 10px' }, sel.y + ' 年'), h('button', { onclick: () => { sel.y++; render(); } }, '▶'),
      h('button', { onclick: () => { sel.y = L.todayTW().y; render(); } }, '今年'));
    mount(...shell('yearend', h('h2', {}, '年終核對'), picker, body));
    try {
      const [ths, res, fl] = await Promise.all([L.therapists(), sb.rpc('year_end_data', { p_year: sel.y, p_store: sel.store === '匯總' ? null : sel.store }),
        sb.from('yearend_flags').select('alias,paid').eq('year', sel.y)]);
      if (my !== seq) return;
      if (res.error) throw new Error(res.error.message);
      const flags = {}; (fl.data || []).forEach((f) => { flags[f.alias] = f.paid; });
      body.replaceChildren(...build(ths, res.data || [], flags));
    } catch (e) { if (my === seq) body.replaceChildren(h('div', { class: 'msg err' }, '讀取失敗：' + e.message)); }
  }

  function build(ths, rows, flags) {
    const title = `${sel.store} ${sel.y}年 年終核對`;
    const bn = {}; const by = {}; // bn：獎金（依兩店合併業績計算）；alias -> month(1-12) -> amount
    rows.forEach((r) => { const m = Number(String(r.ym).slice(5, 7)); ((by[r.alias] = by[r.alias] || {})[m] = Number(r.amount || 0)); (bn[r.alias] = bn[r.alias] || {})[m] = Number(r.bonus || 0); });
    const order = new Map(ths.map((t, i) => [t.alias, i]));
    const nameOf = (a) => { const t = ths.find((x) => x.alias === a); return t ? t.name : a; };
    const yr = (a) => Object.values(by[a]).reduce((n, v) => n + v, 0);
    const aliases = Object.keys(by).sort((a, b) => yr(b) - yr(a)); // 年總業績高→低
    if (!aliases.length) return [h('p', { class: 'meta' }, `${sel.y} 年尚無日報資料。`)];
    const amt = (a, m) => (by[a][m] || 0);
    const bonus = (a, m) => (bn[a] && bn[a][m]) || 0;
    const tot = {};
    aliases.forEach((a) => {
      let sum = 0, bon = 0, ok = 0;
      for (let m = 1; m <= 12; m++) { const v = amt(a, m); sum += v; const b = bonus(a, m); bon += b; if (b > 0) ok++; }
      tot[a] = { sum, bon, ok };
    });
    const mon = Array.from({ length: 12 }, (_, i) => i + 1);
    const cell = (v, b) => {
      if (!v) return h('td', { class: 'sm' }, '—');
      return h('td', {}, h('div', { style: 'font-size:18px;font-weight:800;color:' + (b ? '#1a7f4b' : '#98a2b3') }, b ? L.num(b) : '未達標'), h('div', { style: 'font-size:11px;color:#667085;font-weight:400' }, L.num(v)));
    };
    const head = h('tr', {}, h('th', {}, '師傅'), mon.map((m) => h('th', {}, m + ' 月')), ['年總業績', '年終獎金合計'].map((t) => h('th', { }, t)));
    const paidOf = (a) => flags[a] !== false;
    const canSet = APP.canEdit();
    const setPaid = async (a, v, box) => {
      box.disabled = true;
      const { error } = await sb.rpc('yearend_flag_save', { p_year: sel.y, p_alias: a, p_paid: v });
      if (error) { box.disabled = false; box.checked = !v; alert('儲存失敗：' + error.message); return; }
      flags[a] = v; render();
    };
    const nameCell = (a) => h('td', { class: 'l' }, nameOf(a),
      canSet ? h('label', { class: 'noexp', style: 'display:block;font-size:11px;font-weight:400;color:#667085;white-space:nowrap' },
        (() => { const c = h('input', { type: 'checkbox', checked: paidOf(a) }); c.onchange = () => setPaid(a, c.checked, c); return c; })(), ' 核發') : '');
    const rowOf = (a) => { const t = tot[a];
      return h('tr', {}, nameCell(a), mon.map((m) => cell(amt(a, m), bonus(a, m))), h('td', {}, L.num(t.sum)), h('td', { style: 'font-weight:800;font-size:16px' }, L.num(t.bon))); };
    // 全年業績為 0 或獎金合計為 0 的不顯示（不核發區只要有業績就顯示）
    const payList = aliases.filter((a) => paidOf(a) && tot[a].sum > 0 && tot[a].bon > 0);
    const hidden = aliases.filter((a) => paidOf(a) && !(tot[a].sum > 0 && tot[a].bon > 0));
    const noList = aliases.filter((a) => !paidOf(a) && tot[a].sum > 0);
    const mtot = (m) => payList.reduce((n, a) => n + amt(a, m), 0);
    const mbon = (m) => payList.reduce((n, a) => n + bonus(a, m), 0);
    const foot = [
      h('tr', { class: 'tot' }, h('td', { class: 'l' }, '業績合計'), mon.map((m) => h('td', {}, L.num(mtot(m)))), h('td', {}, L.num(payList.reduce((n, a) => n + tot[a].sum, 0))), h('td', {}, L.num(payList.reduce((n, a) => n + tot[a].bon, 0))), ),
      h('tr', {}, h('td', { class: 'l' }, '當月獎金合計'), mon.map((m) => h('td', {}, L.num(mbon(m)))), ),
      h('tr', {}, h('td', { class: 'l' }, '當月達標人數'), mon.map((m) => h('td', {}, payList.filter((a) => bonus(a, m) > 0).length + ' 人')), )
    ];
    const tables = [h('h4', {}, `核發名單（${payList.length} 人）`),
      payList.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, head), h('tbody', {}, payList.map(rowOf)), h('tfoot', {}, foot))) : h('p', { class: 'meta' }, '目前沒有需核發的師傅。')];
    if (noList.length) tables.push(h('h4', { style: 'margin-top:18px' }, `不核發（離職等，${noList.length} 人）`),
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, head), h('tbody', {}, noList.map(rowOf)))));
    if (hidden.length && canSet) tables.push(h('p', { class: 'meta noexp' }, `已隱藏 ${hidden.length} 位全年獎金為 0 的師傅：${hidden.map(nameOf).join('、')}（勾選區不顯示，不影響合計）。`));
    const sheet = h('div', { class: 'sheet' }, h('h3', {}, title),
      h('div', {}, tables),
      h('p', { class: 'meta' }, '月獎金：當月業績達 90,000 發 500，每多 10,000 加 500，未達標為 0。單店歸單店：獎金依各店自己的當月業績計算；「匯總」是兩店獎金相加。本頁為整年完整資料，不受「資料起始日」影響。'));
    return [L.exportBar(() => sheet, () => title, () => ({ page: 'yearend', store: sel.store, year: sel.y })), sheet];
  }
})();
