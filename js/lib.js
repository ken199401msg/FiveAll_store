/* 共用：資料讀取、統計、月份與店別選擇、PDF／圖片輸出 */
(function () {
  'use strict';
  const { sb, h, state } = APP;

  const STATUS = { work: '上班', off: '休假', sick: '病假', annual: '特休', personal: '事假', typhoon: '颱風假', bereavement: '喪假', holiday: '國定假日' };
  const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
  const pad = (n) => String(n).padStart(2, '0');
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) + '%' : '—');
  const div = (a, b) => (b > 0 ? Math.round(a / b) : 0);

  function todayTW() {
    const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
  }
  function monthRange(y, m) {
    const last = new Date(y, m, 0).getDate();
    return { start: `${y}-${pad(m)}-01`, end: `${y}-${pad(m)}-${pad(last)}`, last };
  }
  function shiftMonth(y, m, delta) {
    const d = new Date(y, m - 1 + delta, 1);
    return { y: d.getFullYear(), m: d.getMonth() + 1 };
  }

  /* 可選店別：超級管理員、帳務為全部；店長為被授權的店 */
  function myStores() {
    // 超級管理員（本人視角）看全部；店長、帳務只看被授權的店（資料庫端同樣限制）
    return CONFIG.STORES.filter((s) => state.stores.includes(s));
  }

  let therapistCache = null;
  async function therapists() {
    if (therapistCache) return therapistCache;
    const { data, error } = await sb.from('therapists').select('id,name,alias').order('id');
    if (error) throw new Error(error.message);
    therapistCache = data;
    return data;
  }

  /* 讀取某店某月的日報（含明細）並統計 */
  async function loadMonth(store, y, m) {
    const { start, end, last } = monthRange(y, m);
    const ym = `${y}-${pad(m)}`;
    const [{ data: reports, error }, ths, ord] = await Promise.all([
      sb.from('daily_reports')
        .select('id,report_date,daily_report_items(name,status,amount,total_count,unfulfilled)')
        .eq('store', store).gte('report_date', start).lte('report_date', end).order('report_date'),
      therapists(),
      sb.from('therapist_order').select('ym,aliases,hidden').eq('store', store).lte('ym', ym).order('ym', { ascending: false }).limit(1)
    ]);
    if (error) throw new Error(error.message);
    const byAlias = Object.fromEntries(ths.map((t) => [t.alias, t]));
    const days = [];
    for (let d = 1; d <= last; d++) {
      const date = `${y}-${pad(m)}-${pad(d)}`;
      days.push({ date, d, dow: new Date(y, m - 1, d).getDay(), cells: {}, has: false, amount: 0, count: 0, walkin: 0 });
    }
    const dayIdx = Object.fromEntries(days.map((x) => [x.date, x]));
    for (const r of reports) {
      const day = dayIdx[r.report_date];
      if (!day) continue;
      day.has = true;
      for (const it of r.daily_report_items) {
        const a = Number(it.amount || 0), c = Number(it.total_count || 0), w = Number(it.unfulfilled || 0);
        day.cells[it.name] = { status: it.status, amount: a, count: c, walkin: w, designated: c - w };
        if (it.status === 'work') { day.amount += a; day.count += c; day.walkin += w; }
      }
    }
    // 店休日不計入師傅工作日與休假
    // 店休＝店業績為 0，且當日有師傅狀態為颱風假／國定假日（店休、春節、中秋等）；一般個人休假不算
    days.forEach((x) => {
      const st = Object.values(x.cells).map((c) => c.status);
      x.closed = x.has && x.amount === 0 && x.count === 0 && st.some((v) => v === 'typhoon' || v === 'holiday');
      x.closedType = st.includes('typhoon') ? 'typhoon' : 'holiday';
    });
    const tot = {};
    for (const day of days) {
      if (day.closed) continue;
      for (const [name, c] of Object.entries(day.cells)) {
        const t = tot[name] || (tot[name] = { amount: 0, count: 0, walkin: 0, designated: 0, work: 0, leave: [] });
        if (c.status === 'work') { t.amount += c.amount; t.count += c.count; t.walkin += c.walkin; t.designated += c.designated; t.work += 1; }
        else t.leave.push({ date: day.date, status: c.status });
      }
    }
    // 師傅欄位順序：依師傅編號；沒有對應者排最後
    const order = (alias) => (byAlias[alias] ? byAlias[alias].id : 9999);
    let aliases = Object.keys(tot).filter((a) => tot[a].work > 0 || tot[a].leave.length).sort((a, b) => order(a) - order(b));
    // 套用已儲存的排序（沿用最近一次；未在排序中的師傅排在最後）
    const saved = ord && ord.data && ord.data[0] ? ord.data[0] : null;
    if (saved) {
      const idx = new Map(saved.aliases.map((a, i) => [a, i]));
      const pos = (a) => (idx.has(a) ? idx.get(a) : 1000 + order(a));
      aliases = aliases.sort((a, b) => pos(a) - pos(b));
    }
    // 已隱藏的師傅：只是不顯示欄位，店合計仍包含其業績
    const hiddenAll = saved && saved.hidden ? saved.hidden : [];
    const hidden = hiddenAll.filter((a) => tot[a]);
    aliases = aliases.filter((a) => !hidden.includes(a));
    const nameOf = (alias) => (byAlias[alias] ? byAlias[alias].name : alias);
    const store_t = days.reduce((s, x) => ({ amount: s.amount + x.amount, count: s.count + x.count, walkin: s.walkin + x.walkin, days: s.days + (x.has && !x.closed ? 1 : 0) }), { amount: 0, count: 0, walkin: 0, days: 0 });
    store_t.designated = store_t.count - store_t.walkin;
    return { days, aliases, tot, nameOf, store: store_t, y, m, range: { start, end, last }, orderYm: saved ? saved.ym : null, hidden, tot_all: tot };
  }

  /* 店別＋月份選擇列。onChange(store,y,m) */
  function picker(sel, onChange, extra) {
    const stores = myStores();
    const storeSel = h('select', { onchange: () => { sel.store = storeSel.value; onChange(); } },
      stores.map((s) => h('option', { value: s, selected: s === sel.store }, s)), (extra || []).map(([v, t]) => h('option', { value: v, selected: v === sel.store }, t)));
    const label = h('span', { class: 'mo' }, `${sel.y} 年 ${sel.m} 月`);
    const go = (d) => { const n = shiftMonth(sel.y, sel.m, d); sel.y = n.y; sel.m = n.m; onChange(); };
    return h('div', { class: 'bar' },
      storeSel, h('button', { onclick: () => go(-1) }, '◀'), label, h('button', { onclick: () => go(1) }, '▶'),
      h('button', { onclick: () => { const t = todayTW(); sel.y = t.y; sel.m = t.m; onChange(); } }, '本月'));
  }
  function initialSel() {
    const t = todayTW();
    return { store: myStores()[0], y: t.y, m: t.m };
  }

  /* ---------- 排班設定與紀錄 ---------- */
  const SCHED_DEFAULT = { roster: null, week_off: {}, parttime: [], early: {}, early_label: '早班上班師傅 09:30～下班', weekday_staff: 0, weekend_staff: 0 };
  async function loadSchedule(store, y, m) {
    const { start, end } = monthRange(y, m);
    const [a, b] = await Promise.all([
      sb.from('schedule_settings').select('settings').eq('store', store).maybeSingle(),
      sb.from('schedule_entries').select('work_date,alias,kind').eq('store', store).gte('work_date', start).lte('work_date', end)
    ]);
    if (a.error) throw new Error(a.error.message);
    if (b.error) throw new Error(b.error.message);
    const settings = Object.assign({}, SCHED_DEFAULT, a.data ? a.data.settings : {});
    settings.week_off = settings.week_off || {}; settings.parttime = settings.parttime || []; settings.early = settings.early || {};
    const entries = new Map(b.data.map((r) => [`${r.work_date}|${r.alias}`, r.kind]));
    return { settings, saved: !!a.data, entries };
  }
  /* 支援／調店：本店外出（home_store）與來本店支援（to_store） */
  async function loadSupport(store, y, m) {
    const { start, end } = monthRange(y, m);
    const { data, error } = await sb.from('schedule_support').select('*').or(`home_store.eq.${store},to_store.eq.${store}`);
    if (error) throw new Error(error.message);
    return (data || []).filter((s) => s.kind === 'weekly' || (s.work_date >= start && s.work_date <= end));
  }
  /* 時段請假（當天仍上班，只註記不在的時段） */
  async function loadPartial(store, y, m) {
    const { start, end } = monthRange(y, m);
    const { data, error } = await sb.from('schedule_partial_leave').select('*').eq('store', store).gte('work_date', start).lte('work_date', end).order('work_date').order('start_time');
    if (error) throw new Error(error.message);
    return data || [];
  }
  /* 尚未儲存名單時：依近 60 天日報有上班的師傅帶入 */
  async function defaultRoster(store) {
    const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
    const { data } = await sb.from('daily_reports').select('daily_report_items(name,status)').eq('store', store).gte('report_date', since);
    const set = new Set();
    (data || []).forEach((r) => r.daily_report_items.forEach((i) => { if (i.status === 'work') set.add(i.name); }));
    const ths = await therapists();
    const idx = new Map(ths.map((t, i) => [t.alias, i]));
    return [...set].sort((a, b) => (idx.has(a) ? idx.get(a) : 999) - (idx.has(b) ? idx.get(b) : 999));
  }

  /* ---------- 師傅排序（依店別＋月份儲存） ---------- */
  function orderPanel(d, store, y, m, onSaved) {
    const ym = `${y}-${pad(m)}`;
    let list = d.aliases.slice();
    let hid = (d.hidden || []).slice();
    const box = h('div');
    const msg = h('div');
    const note = d.orderYm ? (d.orderYm === ym ? '本月已儲存排序。' : `目前沿用 ${d.orderYm} 的排序，儲存後會成為本月排序。`) : '目前為預設排序。';
    function swap(i, j) { [list[i], list[j]] = [list[j], list[i]]; paint(); }
    function paint() {
      box.replaceChildren(...list.map((a, i) => h('div', { class: 'ord' },
        h('span', {}, `${i + 1}. ${d.nameOf(a)}`),
        h('span', {},
          h('button', { class: 'small', disabled: i === 0, onclick: () => swap(i, i - 1) }, '▲'), ' ',
          h('button', { class: 'small', disabled: i === list.length - 1, onclick: () => swap(i, i + 1) }, '▼'), ' ',
          h('button', {
            class: 'small',
            onclick: () => {
              const w = d.tot_all[a] && d.tot_all[a].work;
              if (w > 0 && !confirm(`${d.nameOf(a)} 本月有 ${w} 天上班紀錄。隱藏後表格不會顯示他的欄位，但店合計仍包含他的業績。確定隱藏？`)) return;
              list.splice(i, 1); hid.push(a); paint();
            }
          }, '隱藏')))),
        ...(hid.length ? [h('div', { class: 'ord' }, h('span', { class: 'meta' }, '已隱藏（不顯示在表格）：'),
          h('span', {}, hid.map((a) => h('button', { class: 'small', style: 'margin-left:6px', onclick: () => { hid = hid.filter((x) => x !== a); list.push(a); paint(); } }, `${d.nameOf(a)} 還原`))))] : []));
    }
    paint();
    const run = (fn, okText) => async (e) => {
      e.target.disabled = true; msg.replaceChildren();
      const { error } = await fn();
      e.target.disabled = false;
      if (error) { APP.showMsg(msg, '失敗：' + error.message, 'err'); return; }
      APP.showMsg(msg, okText, 'ok'); onSaved();
    };
    return h('details', {},
      h('summary', {}, '調整師傅順序'),
      h('p', { class: 'meta' }, `${store} ${y} 年 ${m} 月。${note}日帳明細與月結表共用同一份排序。「隱藏」只是不顯示該師傅的欄位，不會刪除資料，店合計仍包含其業績。`),
      box,
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: run(() => sb.rpc('set_therapist_order', { p_store: store, p_ym: ym, p_order: list, p_hidden: hid }), '已儲存排序') }, '儲存排序'),
        h('button', { class: 'small', onclick: run(() => sb.rpc('reset_therapist_order', { p_store: store, p_ym: ym }), '已還原為預設排序') }, '還原預設')),
      msg);
  }

  /* ---------- 輸出：PDF／圖片 ---------- */
  const LIBS = {
    html2canvas: 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
    jspdf: 'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js'
  };
  const loading = {};
  function loadLib(name, check) {
    if (check()) return Promise.resolve();
    if (loading[name]) return loading[name];
    loading[name] = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = LIBS[name]; s.onload = res; s.onerror = () => { delete loading[name]; rej(new Error('輸出元件載入失敗，請檢查網路')); };
      document.head.append(s);
    });
    return loading[name];
  }
  /* ★ 行事曆輸出規格（已定案，請勿更動；日後改版必須維持）★
     - 分享圖片、輸出 PDF、分享 PDF 一律是 A4 比例（長:寬 = √2），兩家店尺寸一致
     - 內容高寬比 ≥ 0.9 用直向，否則橫向
     - 內容比 A4 短：表格列自動拉高撐滿；比 A4 長：整張縮小置中、兩側留白
     - PDF 一律單頁（四邊 20pt 邊界）；圖片四周留白 3%
     - 行事曆輸出不加浮水印；提示、勾選等 .noexp 元素不輸出 */
  const CAL_EXPORT = Object.freeze({ ratio: Math.SQRT2, portraitAt: 0.9, imgPad: 0.03, pdfMargin: 20, singlePage: true });
  const isCal = (el) => !!(el.classList && el.classList.contains('cal'));
  /* 行事曆輸出：在輸出樣式下量尺寸，必要時把表格拉高到 A4 比例（直向或橫向依內容），回傳還原函式 */
  function stretchA4(el) {
    const w = el.offsetWidth, hgt = el.offsetHeight;
    if (!w) return null;
    const portrait = hgt / w >= CAL_EXPORT.portraitAt;
    const target = w * (portrait ? CAL_EXPORT.ratio : 1 / CAL_EXPORT.ratio);
    const tb = [...el.querySelectorAll('table')].sort((x, y) => y.offsetHeight - x.offsetHeight)[0];
    if (!tb || hgt >= target) return null;
    const old = tb.style.height;
    tb.style.height = (tb.offsetHeight + (target - hgt)) + 'px';
    return () => { tb.style.height = old; };
  }
  /* 貼到 A4 比例的白底畫布（內容縮放置中），讓分享的圖片也是 A4 */
  function toA4Canvas(c) {
    const portrait = c.height / c.width >= CAL_EXPORT.portraitAt, r = portrait ? CAL_EXPORT.ratio : 1 / CAL_EXPORT.ratio;
    const pad = CAL_EXPORT.imgPad;
    let W = c.width * (1 + pad * 2), H = W * r;
    if (H < c.height * (1 + pad * 2)) { H = c.height * (1 + pad * 2); W = H / r; }
    const o = document.createElement('canvas'); o.width = Math.round(W); o.height = Math.round(H);
    const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height);
    g.drawImage(c, Math.round((o.width - c.width) / 2), Math.round((o.height - c.height) / 2));
    return o;
  }
  async function capture(el, a4) {
    await loadLib('html2canvas', () => window.html2canvas);
    const wraps = [el, ...el.querySelectorAll('.tw')];
    const saved = wraps.map((w) => w.style.overflow);
    wraps.forEach((w) => { w.style.overflow = 'visible'; });
    const rootSt = document.documentElement.style; // 輸出時還原字體大小，確保輸出樣式固定
    const fsPrev = rootSt.getPropertyValue('--fs');
    rootSt.setProperty('--fs', '1');
    const hidden = [...el.querySelectorAll('.noexp')];
    hidden.forEach((x) => { x.style.display = 'none'; });
    el.classList.add('exporting'); // 緊湊大字、不換行、寬度依內容
    const noWm = / cal\b/.test(' ' + el.className); // 行事曆輸出不加浮水印
    const unmark = APP.protect && !noWm ? APP.protect.attach(el) : () => {};
    let undoA4 = null;
    try {
      await new Promise((r) => setTimeout(r, 50));
      undoA4 = a4 ? stretchA4(el) : null;
      if (undoA4) await new Promise((r) => setTimeout(r, 30));
      return await window.html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    } finally {
      if (undoA4) undoA4();
      unmark();
      rootSt.setProperty('--fs', fsPrev || '1');
      el.classList.remove('exporting');
      hidden.forEach((x) => { x.style.display = ''; });
      wraps.forEach((w, i) => { w.style.overflow = saved[i]; });
    }
  }
  async function buildPdf(el) {
    const M = CAL_EXPORT.pdfMargin, A4W = 595.28, A4H = 841.89;
    const one = isCal(el); // 行事曆：撐滿一張 A4
    const c = await capture(el, one);
    await loadLib('jspdf', () => window.jspdf);
    const { jsPDF } = window.jspdf;
    const fit = (W, H) => Math.min((W - 2 * M) / c.width, (H - 2 * M) / c.height);
    const sl = fit(A4H, A4W), sp = fit(A4W, A4H); // 橫向、直向各自能放大的倍率
    const s = Math.max(sl, sp);
    if (one || s * 2 >= 0.55) { // 放得下一頁且字夠大：縮放到單頁、置中
      const pdf = new jsPDF({ orientation: sl >= sp ? 'l' : 'p', unit: 'pt', format: 'a4' });
      const W = pdf.internal.pageSize.getWidth();
      const w = c.width * s, hh = c.height * s;
      pdf.addImage(c.toDataURL('image/jpeg', 0.95), 'JPEG', (W - w) / 2, M, w, hh);
      return pdf;
    }
    // 內容太長：依寬度縮放並分頁
    const pdf = new jsPDF({ orientation: c.width >= c.height ? 'l' : 'p', unit: 'pt', format: 'a4' });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
    const k = (W - M * 2) / c.width;
    const sliceH = Math.floor((H - M * 2) / k);
    for (let y = 0, page = 0; y < c.height; y += sliceH, page++) {
      const part = document.createElement('canvas');
      part.width = c.width; part.height = Math.min(sliceH, c.height - y);
      part.getContext('2d').drawImage(c, 0, y, c.width, part.height, 0, 0, c.width, part.height);
      if (page > 0) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', M, M, c.width * k, part.height * k);
    }
    return pdf;
  }
  async function toPdf(el, name) { (await buildPdf(el)).save(name + '.pdf'); }
  async function toImage(el, name) {
    const cal = isCal(el);
    let c = await capture(el, cal);
    if (cal) c = toA4Canvas(c);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const file = new File([blob], name + '.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name + '.png'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function sharePdf(el, name) {
    const pdf = await buildPdf(el);
    const file = new File([pdf.output('blob')], name + '.pdf', { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name + '.pdf'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  /* 輸出按鈕列：getEl 回傳要輸出的區塊 */
  function exportBar(getEl, name, meta) {
    const msg = h('span', { class: 'meta' });
    const run = (kind, fn) => async () => {
      msg.textContent = '產生中…';
      try { await fn(getEl(), name()); msg.textContent = ''; APP.logAction(kind, meta()); }
      catch (e) { msg.textContent = '失敗：' + e.message; }
    };
    return h('div', { class: 'act' },
      h('button', { onclick: run('export_pdf', toPdf) }, '輸出 PDF'),
      h('button', { onclick: run('share_image', toImage) }, '分享圖片'),
      h('button', { onclick: run('share_pdf', sharePdf) }, '分享 PDF'), msg);
  }

  window.LIB = { STATUS, WEEK, pad, num, pct, div, todayTW, monthRange, myStores, loadMonth, picker, initialSel, exportBar, buildPdf, orderPanel, therapists, loadSchedule, loadSupport, loadPartial, defaultRoster };
})();
