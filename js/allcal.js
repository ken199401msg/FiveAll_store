/* 兩店調配：兩家店每天的上班人數、休假、支援放在同一張表（僅超級管理員、同時授權兩店的店長） */
(function () {
  'use strict';
  const { sb, h, mount, shell } = APP;
  const L = LIB;
  let sel = null, seq = 0;

  APP.pages.allcal = async () => {
    const my = ++seq;
    if (!sel) { const t = L.todayTW(); sel = t.m === 12 ? { y: t.y + 1, m: 1 } : { y: t.y, m: t.m + 1 }; }
    const body = h('div', {}, h('p', { class: 'meta' }, '載入中…'));
    const label = h('span', { class: 'mo' }, `${sel.y} 年 ${sel.m} 月`);
    const go = (d) => { const n = sel.m + d; sel = n < 1 ? { y: sel.y - 1, m: 12 } : n > 12 ? { y: sel.y + 1, m: 1 } : { y: sel.y, m: n }; APP.pages.allcal(); };
    const bar = h('div', { class: 'bar' }, h('button', { onclick: () => go(-1) }, '◀'), label, h('button', { onclick: () => go(1) }, '▶'),
      h('button', { onclick: () => { const t = L.todayTW(); sel = { y: t.y, m: t.m }; APP.pages.allcal(); } }, '本月'),
      h('button', { onclick: () => { const t = L.todayTW(); sel = t.m === 12 ? { y: t.y + 1, m: 1 } : { y: t.y, m: t.m + 1 }; APP.pages.allcal(); } }, '下個月'));
    mount(...shell('allcal', h('h2', {}, '兩店調配'), bar, body));
    try {
      const nodes = await build();
      if (my === seq) body.replaceChildren(...nodes);
    } catch (e) { if (my === seq) body.replaceChildren(h('div', { class: 'msg err' }, '讀取失敗：' + e.message)); }
  };

  const dstr = (d) => `${sel.y}-${L.pad(sel.m)}-${L.pad(d)}`;
  const tmOf = (s) => (s.start_time || s.end_time ? `${s.start_time || ''}–${s.end_time || ''}` : '');

  async function build() {
    const stores = CONFIG.STORES.slice();
    const [ths, ...per] = await Promise.all([L.therapists(), ...stores.map((s) => L.loadSchedule(s, sel.y, sel.m)), ...stores.map((s) => L.loadSupport(s, sel.y, sel.m).catch(() => []))]);
    const scheds = per.slice(0, stores.length), supLists = per.slice(stores.length);
    const byAlias = Object.fromEntries(ths.map((t) => [t.alias, t]));
    const nm = (a) => (byAlias[a] ? byAlias[a].name : a);
    for (let i = 0; i < stores.length; i++) if (!scheds[i].settings.roster) scheds[i].settings.roster = await L.defaultRoster(stores[i]);
    const seen = new Set(), support = [];
    supLists.flat().forEach((s) => { if (!seen.has(s.id)) { seen.add(s.id); support.push(s); } });
    const { last } = L.monthRange(sel.y, sel.m);
    const dow = (d) => new Date(sel.y, sel.m - 1, d).getDay();
    const match = (s, date) => {
      if (s.kind === 'weekly') { // 原店當天排休就不算調店
        const hi = stores.indexOf(s.home_store);
        if (hi >= 0 && scheds[hi].entries.get(`${date}|${s.alias}`) === 'leave') return false;
        return (s.dows || []).includes(new Date(date + 'T00:00:00').getDay());
      }
      return s.work_date === date;
    };

    // 每店每天：人數、休假、支援
    function day(si, d) {
      const store = stores[si], { settings, entries } = scheds[si], date = dstr(d), roster = settings.roster;
      const isPart = (a) => settings.parttime.includes(a);
      const outs = support.filter((s) => s.home_store === store && match(s, date));
      const ins = support.filter((s) => s.to_store === store && match(s, date));
      const outW = (a) => outs.find((s) => s.alias === a && s.kind === 'weekly');
      let n = 0; const leave = [], notes = [];
      roster.forEach((a) => {
        const k = entries.get(`${date}|${a}`);
        if (k === 'leave') { leave.push(nm(a)); return; }
        if (isPart(a)) { if (k === 'work') n++; return; }
        if (!k && outW(a)) return;
        n++;
      });
      outs.forEach((s) => notes.push(`${nm(s.alias)} →${s.to_store}${s.kind === 'once' ? ' ' + tmOf(s) : '（調）'}`.trim()));
      const inAl = new Set();
      ins.forEach((s) => { if (inAl.has(s.alias)) return; inAl.add(s.alias); if (!roster.includes(s.alias)) n++; notes.push(`${nm(s.alias)} 來支援${s.kind === 'once' ? ' ' + tmOf(s) : ''}`.trim()); });
      const w = dow(d), need = w === 0 || w === 6 || HOL.is(date) ? settings.weekend_staff : settings.weekday_staff;
      return { n, need, leave, notes };
    }

    const short = stores.map(() => 0);
    const head1 = h('tr', {}, h('th', { class: 'l stk', rowspan: 2 }, '日期'), h('th', { rowspan: 2 }, '國定假日'), stores.map((s) => h('th', { colspan: 3 }, s)));
    const head2 = h('tr', {}, stores.map(() => [h('th', {}, '人數'), h('th', {}, '休假'), h('th', {}, '支援')]));
    const rows = [];
    for (let d = 1; d <= last; d++) {
      const w = dow(d), we = w === 0 || w === 6 ? 'we' : '';
      const cells = stores.map((s, si) => {
        const r = day(si, d), low = r.need > 0 && r.n < r.need;
        if (low) short[si]++;
        return [h('td', { class: 'cnt' + (low ? ' low' : '') }, r.need > 0 ? `${r.n}／${r.need}` : String(r.n)),
          h('td', { class: 'l sm' }, r.leave.join('、')), h('td', { class: 'l sm supt' }, r.notes.map((t) => h('div', {}, t)))];
      });
      rows.push(h('tr', {}, h('td', { class: ('stk ' + we).trim() }, `${sel.m}/${d} 週${L.WEEK[w]}`), h('td', { class: 'holc' }, HOL.name(dstr(d))), cells));
    }
    const title = `兩店調配 ${sel.y}年${sel.m}月`;
    const sum = h('div', { class: 'staffsum' }, stores.map((s, si) => (short[si] ? h('span', { class: 'bad' }, `${s} 人數不足 ${short[si]} 天（紅色）`) : (scheds[si].settings.weekday_staff || scheds[si].settings.weekend_staff ? h('span', { class: 'okk' }, `${s} 人數皆達標`) : h('span', {}, `${s} 尚未設定維持人數`)))));
    const sheet = h('div', { class: 'sheet allcal' }, h('h3', {}, title), sum,
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, head1, head2), h('tbody', {}, rows))));
    const exp = L.exportBar(() => sheet, () => title, () => ({ page: 'allcal', month: `${sel.y}-${L.pad(sel.m)}` }));
    return [h('p', { class: 'meta' }, '資料來自兩店的「排班表」與「支援與調店」。人數＝上班人數／維持人數；每週固定調店的師傅不計入原店，改計入支援店；臨時支援仍算原店。'), exp, sheet];
  }
})();
