/* 排班表與行事曆（共用同一份排班資料） */
(function () {
  'use strict';
  const { sb, h, mount, shell, showMsg } = APP;
  const L = LIB;
  let sel = null;
  const sels = { schedule: null, calendar: null };
  let seq = 0;

  APP.pages.schedule = () => page('schedule');
  APP.pages.calendar = () => page('calendar');
  // 手機畫面：班表用帳務名（簡稱），選單用「休／上」，格子更窄
  const PHONE = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width:720px)').matches;

  async function page(kind) {
    const my = ++seq;
    // 排班表預設本月；行事曆預設顯示下個月（M+1）。各自記住選擇
    sel = sels[kind];
    if (!sel || (sel.store && !L.myStores().includes(sel.store) && !(sel.store === '__pair' && APP.canPair()))) {
      sel = L.initialSel();
      if (kind === 'calendar') { const n = sel.m === 12 ? { y: sel.y + 1, m: 1 } : { y: sel.y, m: sel.m + 1 }; sel.y = n.y; sel.m = n.m; }
      sels[kind] = sel;
    }
    const title = kind === 'schedule' ? '排班表' : '行事曆';
    if (!sel.store) {
      mount(...shell(kind, h('h2', {}, title), h('div', { class: 'msg info' }, '尚未授權任何店別，請聯絡管理員。')));
      return;
    }
    const body = h('div', {}, h('p', { class: 'meta' }, '載入中…'));
    mount(...shell(kind, h('h2', {}, title), L.picker(sel, () => page(kind), kind === 'calendar' && APP.canPair() ? [['__pair', '兩店並排']] : null), body));
    try {
      if (kind === 'calendar' && sel.store === '__pair') { const nodes = await APP.calPair(sel.y, sel.m); if (my === seq) body.replaceChildren(...nodes); return; }
      const data = await load();
      if (my !== seq) return;
      const reload = () => page(kind);
      body.replaceChildren(...(kind === 'schedule' ? buildSchedule(data, reload) : buildCalendar(data, reload)));
    } catch (e) {
      if (my === seq) body.replaceChildren(h('div', { class: 'msg err' }, '讀取失敗：' + e.message));
    }
  }

  async function load() {
    const [sch, ths, support, partial] = await Promise.all([L.loadSchedule(sel.store, sel.y, sel.m), L.therapists(), L.loadSupport(sel.store, sel.y, sel.m).catch(() => []), L.loadPartial(sel.store, sel.y, sel.m).catch(() => [])]);
    let rosterDefault = false;
    if (!sch.settings.roster) { sch.settings.roster = await L.defaultRoster(sel.store); rosterDefault = true; }
    const byAlias = Object.fromEntries(ths.map((t) => [t.alias, t]));
    return { ...sch, support, partial, rosterDefault, ths, nameOf: (a) => (byAlias[a] ? byAlias[a].name : a) };
  }

  const dstr = (d) => `${sel.y}-${L.pad(sel.m)}-${L.pad(d)}`;
  const toggle = (arr, v, on) => { const i = arr.indexOf(v); if (on && i < 0) arr.push(v); if (!on && i >= 0) arr.splice(i, 1); };
  async function applyChunks(items) {
    for (let i = 0; i < items.length; i += 200) {
      const { error } = await sb.rpc('schedule_apply', { p_store: sel.store, p_entries: items.slice(i, i + 200) });
      if (error) throw new Error(error.message);
    }
  }
  async function saveSettings(st) {
    const { error } = await sb.rpc('schedule_save_settings', { p_store: sel.store, p_settings: st });
    if (error) throw new Error(error.message);
  }


  /* ---------- 支援／調店 ---------- */
  const dowOf = (date) => new Date(date + 'T00:00:00').getDay();
  const tmOf = (s) => (s.start_time || s.end_time ? `${s.start_time || ''}–${s.end_time || ''}` : '');
  function supportTools(data) {
    const out = data.support.filter((s) => s.home_store === sel.store), inn = data.support.filter((s) => s.to_store === sel.store);
    const match = (list, date, a) => {
      const dw = dowOf(date); let weekly = null, once = null;
      list.forEach((s) => { if (a && s.alias !== a) return; if (s.kind === 'weekly' && (s.dows || []).includes(dw)) weekly = weekly || s; if (s.kind === 'once' && s.work_date === date) once = once || s; });
      return { weekly, once };
    };
    return { out, inn, outAt: (date, a) => match(out, date, a), inAt: (date, a) => { const m = match(inn, date, a); return m.weekly || m.once; } };
  }

  /* ---------- 設定面板：師傅名單、兼職、固定週休、人數 ---------- */
  function settingsPanel(data, reload) {
    const st = JSON.parse(JSON.stringify(data.settings));
    const box = h('div');
    const msg = h('div');
    const cb = (checked, fn) => h('input', { type: 'checkbox', checked, onchange: (e) => fn(e.target.checked) });
    const move = (i, j) => { [st.roster[i], st.roster[j]] = [st.roster[j], st.roster[i]]; paint(); };
    function paint() {
      const candidates = data.ths.filter((t) => !st.roster.includes(t.alias));
      const addSel = h('select', {}, h('option', { value: '' }, '選擇師傅…'), candidates.map((t) => h('option', { value: t.alias }, t.name)));
      const num = (key) => h('input', { type: 'number', min: 0, max: 20, value: st[key] || 0, style: 'width:70px;padding:8px', onchange: (e) => { st[key] = Math.max(0, Number(e.target.value) || 0); } });
      box.replaceChildren(
        data.rosterDefault ? h('p', { class: 'meta' }, '尚未儲存過師傅名單，目前依近 60 天日報帶入，確認後請按「儲存設定」。') : null,
        h('div', { class: 'tw' }, h('table', {},
          h('thead', {}, h('tr', {}, ['師傅', '兼職', '週日', '週一', '週二', '週三', '週四', '週五', '週六', '順序', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, st.roster.map((a, i) => h('tr', {},
            h('td', { class: 'l' }, data.nameOf(a)),
            h('td', {}, cb(st.parttime.includes(a), (v) => toggle(st.parttime, a, v))),
            [0, 1, 2, 3, 4, 5, 6].map((w) => h('td', {}, cb((st.week_off[a] || []).includes(w), (v) => { const arr = st.week_off[a] || (st.week_off[a] = []); toggle(arr, w, v); }))),
            h('td', {}, h('button', { class: 'small', disabled: i === 0, onclick: () => move(i, i - 1) }, '▲'), ' ', h('button', { class: 'small', disabled: i === st.roster.length - 1, onclick: () => move(i, i + 1) }, '▼')),
            h('td', {}, h('button', { class: 'small', onclick: () => { st.roster.splice(i, 1); paint(); } }, '移除'))))))),
        h('div', { class: 'row' }, addSel, h('button', { class: 'small', onclick: () => { if (addSel.value) { st.roster.push(addSel.value); paint(); } } }, '加入師傅')),
        h('div', { class: 'row' }, h('label', {}, '平日最少上班人數', num('weekday_staff')), h('label', {}, '假日最少上班人數', num('weekend_staff'))),
        h('p', { class: 'meta' }, '勾選的「固定週休」會在按「一鍵帶入休假」時填入排班表；兼職師傅預設不上班，需手動標示上班。人數不足時，排班表會以紅字提醒。'));
    }
    paint();
    const save = h('button', {
      class: 'small', onclick: async () => {
        save.disabled = true; msg.replaceChildren();
        try { await saveSettings(st); reload(); } catch (e) { showMsg(msg, '儲存失敗：' + e.message, 'err'); save.disabled = false; }
      }
    }, '儲存設定');
    return h('details', {}, h('summary', {}, '師傅名單、固定週休與人數設定'), box, h('div', { class: 'row' }, save), msg);
  }


  /* ---------- 時段請假（當天仍上班，行事曆註記不在的時段）---------- */
  function partialPanel(data, reload) {
    const can = APP.canEditCal();
    const msg = h('div');
    const rows = (data.partial || []).map((r) => h('tr', {}, h('td', { class: 'l' }, data.nameOf(r.alias)), h('td', {}, r.work_date.slice(5).replace('-', '/')), h('td', {}, `${r.start_time}–${r.end_time}`),
      h('td', {}, can ? h('button', { class: 'small', onclick: async () => {
        if (!confirm('確定刪除這筆時段請假？')) return;
        const { error } = await sb.rpc('partial_leave_delete', { p_id: r.id });
        if (error) showMsg(msg, '刪除失敗：' + error.message, 'err'); else reload();
      } }, '刪除') : '')));
    const box = h('div', {}, rows.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['師傅', '日期', '請假時段', ''].map((t) => h('th', {}, t)))), h('tbody', {}, rows))) : h('p', { class: 'meta' }, '本月沒有時段請假。'));
    if (can) {
      const who = h('select', {}, data.settings.roster.map((a) => h('option', { value: a }, data.nameOf(a))));
      const date = h('input', { type: 'date', value: `${sel.y}-${L.pad(sel.m)}-01` });
      const st = h('input', { type: 'time' }), en = h('input', { type: 'time' });
      const add = h('button', { class: 'small', onclick: async () => {
        if (!date.value || !st.value || !en.value) { showMsg(msg, '請填日期、開始與結束時間', 'err'); return; }
        add.disabled = true;
        const { error } = await sb.rpc('partial_leave_save', { p_store: sel.store, p_alias: who.value, p_date: date.value, p_start: st.value, p_end: en.value });
        if (error) { showMsg(msg, '新增失敗：' + error.message, 'err'); add.disabled = false; } else reload();
      } }, '新增');
      box.append(h('div', { class: 'row' }, h('label', {}, '師傅', who), h('label', {}, '日期', date), h('label', {}, '開始', st), h('label', {}, '結束', en), add),
        h('p', { class: 'meta' }, '師傅當天仍算上班（人數不扣），行事曆「上班」欄會在名字旁用小字註記請假時段。整天請假請直接在班表選「休假」。'));
    }
    return h('details', {}, h('summary', {}, `時段請假（${(data.partial || []).length}）`), box, msg);
  }

  /* ---------- 支援與調店設定 ---------- */
  function supportPanel(data, reload) {
    const { out, inn } = supportTools(data);
    const can = APP.canEditCal();
    const box = h('div'), msg = h('div');
    const otherStores = CONFIG.STORES.filter((x) => x !== sel.store);
    const desc = (s) => (s.kind === 'weekly' ? `每週${(s.dows || []).slice().sort().map((w) => L.WEEK[w]).join('、')} 固定` : `${s.work_date.slice(5).replace('-', '/')} 臨時`) + (tmOf(s) ? ` ${tmOf(s)}` : '') + (s.note ? `（${s.note}）` : '');
    const del = (s) => h('button', { class: 'small', onclick: async () => {
      if (!confirm('確定刪除這筆支援紀錄？')) return;
      const { error } = await sb.rpc('support_delete', { p_id: s.id });
      if (error) showMsg(msg, '刪除失敗：' + error.message, 'err'); else reload();
    } }, '刪除');
    const rows = [
      ...out.map((s) => h('tr', {}, h('td', { class: 'l' }, data.nameOf(s.alias)), h('td', {}, `${s.home_store} → ${s.to_store}`), h('td', { class: 'l' }, desc(s)), h('td', {}, can ? del(s) : ''))),
      ...inn.map((s) => h('tr', {}, h('td', { class: 'l' }, data.nameOf(s.alias)), h('td', {}, `${s.home_store} → ${s.to_store}（來本店）`), h('td', { class: 'l' }, desc(s)), h('td', {})))
    ];
    box.append(rows.length ? h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['師傅', '調動', '內容', ''].map((t) => h('th', {}, t)))), h('tbody', {}, rows))) : h('p', { class: 'meta' }, '尚無支援或調店紀錄。'));
    if (can && otherStores.length) {
      const who = h('select', {}, data.settings.roster.map((a) => h('option', { value: a }, data.nameOf(a))));
      const to = h('select', {}, otherStores.map((x) => h('option', { value: x }, x)));
      const kind = h('select', {}, h('option', { value: 'once' }, '臨時支援（某天幾個小時，之後回原店）'), h('option', { value: 'weekly' }, '每週固定調店（整天在支援店）'));
      const date = h('input', { type: 'date', value: `${sel.y}-${L.pad(sel.m)}-01` });
      const st = h('input', { type: 'time' }), en = h('input', { type: 'time' });
      const note = h('input', { type: 'text', maxlength: 40, placeholder: '備註（選填）' });
      const dows = [0, 1, 2, 3, 4, 5, 6].map((w) => h('label', { class: 'inl', style: 'margin:0 8px 0 0' }, h('input', { type: 'checkbox', value: w }), '週' + L.WEEK[w]));
      const onceBox = h('div', { class: 'row' }, h('label', {}, '日期', date), h('label', {}, '開始', st), h('label', {}, '結束', en));
      const weekBox = h('div', { class: 'row', style: 'display:none' }, dows);
      kind.onchange = () => { onceBox.style.display = kind.value === 'once' ? '' : 'none'; weekBox.style.display = kind.value === 'weekly' ? '' : 'none'; };
      const add = h('button', { class: 'small', onclick: async () => {
        const wd = dows.map((l) => l.firstChild).filter((c) => c.checked).map((c) => Number(c.value));
        if (kind.value === 'weekly' && !wd.length) { showMsg(msg, '請勾選星期', 'err'); return; }
        if (kind.value === 'once' && !date.value) { showMsg(msg, '請選日期', 'err'); return; }
        add.disabled = true;
        const { error } = await sb.rpc('support_save', { p_id: null, p_kind: kind.value, p_home: sel.store, p_to: to.value, p_alias: who.value, p_date: kind.value === 'once' ? date.value : null, p_dows: kind.value === 'weekly' ? wd : null, p_start: kind.value === 'once' ? st.value : '', p_end: kind.value === 'once' ? en.value : '', p_note: note.value });
        if (error) { showMsg(msg, '新增失敗：' + error.message, 'err'); add.disabled = false; } else reload();
      } }, '新增');
      box.append(h('div', { class: 'row' }, h('label', {}, '師傅（本店）', who), h('label', {}, '支援店', to), h('label', {}, '類型', kind)), onceBox, weekBox, h('div', { class: 'row' }, note, add),
        h('p', { class: 'meta' }, '臨時支援：師傅仍算本店上班，班表與行事曆會註記去哪一店、幾點到幾點。每週固定調店：該星期不計入本店上班人數，改計入支援店（支援店班表多出一欄「支援」），可在班表格子改選「休假」覆蓋。'));
    }
    return h('details', {}, h('summary', {}, `支援與調店（${out.length + inn.length}）`), box, msg);
  }

  /* ---------- 排班表 ---------- */
  function buildSchedule(data, reload) {
    const { settings, entries, nameOf } = data;
    const roster = settings.roster;
    const { last } = L.monthRange(sel.y, sel.m);
    const isPart = (a) => settings.parttime.includes(a);
    const sup = supportTools(data);
    const inAliases = [...new Set(sup.inn.map((x) => x.alias))].filter((a) => !roster.includes(a));
    const working = (date, a) => { const k = entries.get(`${date}|${a}`); if (isPart(a)) return k === 'work'; if (k === 'leave') return false; if (!k && sup.outAt(date, a).weekly) return false; return true; };
    const label = (k, a) => (k === 'leave' ? '休假' : k === 'work' ? (isPart(a) ? '上班(兼職)' : '上班') : '');
    const cls = (k) => (k === 'leave' ? 'lvc' : k === 'work' ? 'wkc' : '');
    const title = `${sel.store} ${sel.y}年${sel.m}月 排班表`;

    const countTds = [];
    const footWork = {}, footLeave = {};
    const dateTd = {};
    const sumEl = h('div', { class: 'staffsum' });
    function recalc() {
      let short = 0;
      countTds.forEach(({ d, dow, td }) => {
        const date = dstr(d);
        const n = roster.filter((a) => working(date, a)).length + inAliases.filter((a) => sup.inAt(date, a)).length;
        const need = dow === 0 || dow === 6 || HOL.is(date) ? settings.weekend_staff : settings.weekday_staff;
        td.textContent = need > 0 ? `${n}／${need}` : String(n);
        td.className = 'cnt' + (need > 0 && n < need ? ' low' : '');
        if (dateTd[d]) dateTd[d].classList.toggle('low', need > 0 && n < need);
        if (n < need) short++;
      });
      roster.forEach((a) => {
        let w = 0, lv = 0;
        for (let d = 1; d <= last; d++) { if (working(dstr(d), a)) w++; if (entries.get(`${dstr(d)}|${a}`) === 'leave') lv++; }
        footWork[a].textContent = String(w); footLeave[a].textContent = String(lv);
      });
      const part = roster.filter(isPart).length;
      sumEl.replaceChildren(
        h('span', {}, `店內師傅 ${roster.length} 人，兼職 ${part} 人 → 全職 ${roster.length - part} 人`),
        h('span', {}, `平日維持 ${settings.weekday_staff || '—'} 人`), h('span', {}, `假日／國定假日維持 ${settings.weekend_staff || '—'} 人`),
        short ? h('span', { class: 'bad' }, `人數不足 ${short} 天（紅色）`) : (settings.weekday_staff || settings.weekend_staff ? h('span', { class: 'okk' }, '人數皆達標') : null));
    }

    function cell(d, a, we) {
      const key = `${dstr(d)}|${a}`;
      const cur = entries.get(key) || '';
      const o = sup.outAt(dstr(d), a);
      const wkLab = o.weekly ? '→' + o.weekly.to_store : '';
      const lab = (k) => (k ? label(k, a) : wkLab);
      const tcls = (k) => (we + ' ' + cls(k) + (!k && o.weekly ? ' supc' : '')).trim();
      const td = h('td', { class: tcls(cur) });
      const eo = h('span', { class: 'eo' }, lab(cur));
      const note = o.once ? h('div', { class: 'supn' }, `→${o.once.to_store} ${tmOf(o.once)}`.trim()) : null;
      const opts = [['', wkLab], ['leave', PHONE ? '休' : '休假'], ['work', PHONE ? '上' : (isPart(a) ? '上班(兼職)' : '上班')]];
      const s = h('select', {
        class: 'noexp cs', onchange: async () => {
          const k = s.value;
          s.disabled = true;
          const { error } = await sb.rpc('schedule_apply', { p_store: sel.store, p_entries: [{ d: dstr(d), a, k: k || null }] });
          s.disabled = false;
          if (error) { s.value = entries.get(key) || ''; alert('儲存失敗：' + error.message); return; }
          if (k) entries.set(key, k); else entries.delete(key);
          eo.textContent = lab(k);
          td.className = tcls(k);
          recalc();
        }
      }, opts.map(([v, t]) => h('option', { value: v, selected: v === cur }, t)));
      td.append(eo, s);
      if (note) td.append(note);
      return td;
    }

    const head = h('tr', {}, h('th', { class: 'l stk' }, '日期'), h('th', {}, '國定假日'),
      roster.map((a) => h('th', PHONE ? { title: nameOf(a) } : {}, PHONE ? (a + (isPart(a) ? '兼' : '')) : nameOf(a) + (isPart(a) ? '（兼）' : ''))), inAliases.map((a) => h('th', { class: 'supc' }, (PHONE ? a : nameOf(a)) + '（支援）')), h('th', {}, PHONE ? '人數' : '當日上班人數'));
    const rows = [];
    for (let d = 1; d <= last; d++) {
      const dow = new Date(sel.y, sel.m - 1, d).getDay();
      const we = dow === 0 || dow === 6 ? 'we' : '';
      const cnt = h('td', {});
      countTds.push({ d, dow, td: cnt });
      const hn = HOL.name(dstr(d));
      const dtd = h('td', { class: ('stk ' + we).trim() }, `${sel.m}/${d} 週${L.WEEK[dow]}`);
      dateTd[d] = dtd;
      rows.push(h('tr', {}, dtd, h('td', { class: 'holc' }, hn), roster.map((a) => cell(d, a, we)), inAliases.map((a) => { const m = sup.inAt(dstr(d), a); return h('td', { class: (we + (m ? ' supc' : '')).trim() }, m ? ('支援 ' + tmOf(m)).trim() : ''); }), cnt));
    }
    const fw = h('tr', { class: 'tot' }, h('td', { class: 'stk' }, '上班天數'), h('td', {}), roster.map((a) => (footWork[a] = h('td', {}))), inAliases.map(() => h('td', {})), h('td', {}));
    const fl = h('tr', { class: 'tot' }, h('td', { class: 'stk' }, '休假天數'), h('td', {}), roster.map((a) => (footLeave[a] = h('td', {}))), inAliases.map(() => h('td', {})), h('td', {}));
    recalc();

    const msg = h('div');
    const fill = h('button', {
      onclick: async () => {
        const items = [];
        for (const a of roster) {
          if (isPart(a)) continue;
          const wk = settings.week_off[a] || [];
          for (let d = 1; d <= last; d++) {
            const dow = new Date(sel.y, sel.m - 1, d).getDay();
            if (wk.includes(dow) && !entries.has(`${dstr(d)}|${a}`)) items.push({ d: dstr(d), a, k: 'leave' });
          }
        }
        if (!items.length) { showMsg(msg, '沒有需要帶入的休假（可能已帶入，或尚未設定固定週休）。', 'info'); return; }
        fill.disabled = true;
        try { await applyChunks(items); reload(); } catch (e) { showMsg(msg, '帶入失敗：' + e.message, 'err'); fill.disabled = false; }
      }
    }, '一鍵帶入休假');
    const clear = h('button', {
      onclick: async () => {
        if (!confirm(`確定要清除 ${sel.store} ${sel.y} 年 ${sel.m} 月的全部排班嗎？`)) return;
        clear.disabled = true;
        const { error } = await sb.rpc('schedule_clear_month', { p_store: sel.store, p_ym: `${sel.y}-${L.pad(sel.m)}` });
        if (error) { showMsg(msg, '清除失敗：' + error.message, 'err'); clear.disabled = false; } else reload();
      }
    }, '全部清除');

    const sheet = h('div', { class: 'sheet' }, h('h3', {}, title), sumEl,
      h('div', { class: 'tw' }, h('table', {}, h('thead', {}, head), h('tbody', {}, rows), h('tfoot', {}, fw, fl))));
    const exp = L.exportBar(() => sheet, () => title, () => ({ page: 'schedule', store: sel.store, month: `${sel.y}-${L.pad(sel.m)}` }));
    return [settingsPanel(data, reload), supportPanel(data, reload), partialPanel(data, reload), h('div', { class: 'act' }, fill, clear), msg, exp, sheet];
  }

  /* ---------- 日曆訂閱連結（Apple／Google 日曆） ---------- */
  function subscribePanel() {
    const box = h('div');
    const msg = h('div');
    let token = null, notes = false;
    const base = `${CONFIG.SUPABASE_URL}/functions/v1/calendar-feed`;
    const url = () => `${base}?store=${encodeURIComponent(sel.store)}&token=${token}${notes ? '&notes=1' : ''}`;
    async function fetchToken(fn, ask) {
      if (ask && !confirm('重新產生後，舊的訂閱連結會立即失效，已加入日曆的人需要重新訂閱。確定嗎？')) return;
      msg.replaceChildren();
      const { data, error } = await sb.rpc(fn, { p_store: sel.store });
      if (error) { showMsg(msg, '失敗：' + error.message, 'err'); return; }
      token = data; APP.logAction(fn === 'calendar_token_reset' ? 'calendar_link_reset' : 'calendar_link_view', { store: sel.store });
      paint();
    }
    function paint() {
      if (!token) {
        box.replaceChildren(h('button', { class: 'small', onclick: () => fetchToken('calendar_token_get') }, '顯示訂閱連結'));
        return;
      }
      const input = h('input', { type: 'text', readonly: true, value: url(), onfocus: (e) => e.target.select() });
      const copyMsg = h('span', { class: 'meta' });
      box.replaceChildren(
        h('label', { style: 'margin-top:0' }, h('input', { type: 'checkbox', checked: notes, onchange: (e) => { notes = e.target.checked; paint(); } }), ' 同時包含日帳記事（可能含客訴等內容，請謹慎）'),
        input,
        h('div', { class: 'row' },
          h('button', { class: 'small', onclick: async () => { try { await navigator.clipboard.writeText(input.value); copyMsg.textContent = '已複製'; } catch (e) { input.select(); copyMsg.textContent = '請長按連結後選「拷貝」'; } } }, '複製連結'),
          h('a', { href: url().replace(/^https:/, 'webcal:'), class: 'small', style: 'padding:7px 12px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:var(--ink);font-size:14px' }, '加到 Apple 日曆'),
          h('button', { class: 'small', onclick: () => fetchToken('calendar_token_reset', true) }, '重新產生連結'), copyMsg),
        h('p', { class: 'meta' }, 'Apple 日曆：點「加到 Apple 日曆」按訂閱。Google 日曆：到網頁版 Google 日曆，左側「其他日曆」旁的「＋」→「透過網址新增」，貼上上方連結（Google 約每半天到一天才更新一次）。'));
    }
    paint();
    return h('details', {}, h('summary', {}, '加入手機日曆（訂閱連結）'),
      h('p', { class: 'meta' }, `訂閱後，${sel.store} 的休假、兼職上班與早班師傅會顯示在手機日曆，排班修改後自動更新。拿到連結的人都能看到該店排班，請勿公開轉貼；外流時按「重新產生連結」。`),
      box, msg);
  }

  /* ---------- 行事曆 ---------- */
  function buildCalendar(data, reload, readonly) {
    const canE = !readonly && APP.canEditCal();
    const { settings, entries, nameOf } = data;
    const roster = settings.roster;
    const { last } = L.monthRange(sel.y, sel.m);
    const title = `${sel.store} ${sel.y}年${sel.m}月 休假日曆`;
    const orderOf = (a) => { const i = roster.indexOf(a); return i < 0 ? 999 : i; };
    const byDate = new Map();
    for (const [key, kind] of entries) {
      const [date, alias] = key.split('|');
      const o = byDate.get(date) || { leave: [], work: [] };
      o[kind].push(alias); byDate.set(date, o);
    }
    byDate.forEach((o) => { o.leave.sort((a, b) => orderOf(a) - orderOf(b)); o.work.sort((a, b) => orderOf(a) - orderOf(b)); });

    const sizes = settings.name_size || {};
    const nmEl = (a) => (sizes[a] && sizes[a] !== 100 ? h('span', { style: `font-size:${sizes[a]}%` }, nameOf(a)) : nameOf(a));
    // 時段請假與支援：名字紅字＋※標記，同樣內容只在底下備註寫一次
    const partAll = (date) => (data.partial || []).filter((r) => r.work_date === date && entries.get(`${date}|${r.alias}`) !== 'leave');
    const sup = supportTools(data);
    const inAl = [...new Set(sup.inn.map((x) => x.alias))];
    const tmTxt = (y) => (tmOf(y) ? ' ' + tmOf(y) : '');
    function itemsOf(date) { // 這一天每筆註記：{ a: 師傅代號, key: 去重用, text: 備註文字 }
      const r = [];
      partAll(date).forEach((p) => r.push({ a: p.alias, key: `L|${p.alias}|${p.start_time}|${p.end_time}`, text: `${nameOf(p.alias)} ${p.start_time}–${p.end_time} 請假` }));
      const seen = new Set();
      sup.out.forEach((x) => {
        if (seen.has(x.alias)) return;
        const m = sup.outAt(date, x.alias), y = m.once || m.weekly;
        if (!y) return;
        seen.add(x.alias);
        r.push(y.kind === 'once' ? { a: x.alias, key: `O|${x.alias}|${y.to_store}|${y.start_time}|${y.end_time}`, text: `${nameOf(x.alias)} 前往${y.to_store}支援${tmTxt(y)}` }
          : { a: x.alias, key: `W|${x.alias}|${y.to_store}`, text: `${nameOf(x.alias)} 固定調${y.to_store}（整天）` });
      });
      inAl.forEach((a) => {
        const y = sup.inAt(date, a);
        if (!y) return;
        r.push(y.kind === 'once' ? { a, key: `I|${a}|${y.home_store}|${y.start_time}|${y.end_time}`, text: `${nameOf(a)} 來自${y.home_store}支援${tmTxt(y)}` }
          : { a, key: `V|${a}|${y.home_store}`, text: `${nameOf(a)} 固定由${y.home_store}來支援（整天）` });
      });
      return r;
    }
    const noteKeys = [], noteText = {};
    for (let d = 1; d <= last; d++) itemsOf(dstr(d)).forEach((it) => { if (!noteKeys.includes(it.key)) { noteKeys.push(it.key); noteText[it.key] = it.text; } });
    const markOf = (it) => (noteKeys.length > 1 ? `※${noteKeys.indexOf(it.key) + 1}` : '※');
    const nameRed = (a, marks) => h('span', { class: 'ptred' }, nmEl(a), h('span', { class: 'ptmk' }, marks.join('')));
    const marksOf = (date, a) => itemsOf(date).filter((it) => it.a === a).map(markOf);
    const extraOf = (date) => { // 不在「上班」名單內、但有註記的人（全職師傅時段請假、支援）
      const wk = (byDate.get(date) || { work: [] }).work, out = [], seen = new Set();
      itemsOf(date).forEach((it) => { if (wk.includes(it.a) || seen.has(it.a)) return; seen.add(it.a); out.push({ a: it.a, marks: marksOf(date, it.a) }); });
      return out;
    };
    const first = new Date(sel.y, sel.m - 1, 1).getDay();
    const weeks = Math.ceil((first + last) / 7);
    const rows = [];
    for (let w = 0; w < weeks; w++) {
      const days = [0, 1, 2, 3, 4, 5, 6].map((c) => { const d = w * 7 + c - first + 1; return d >= 1 && d <= last ? d : null; });
      const tdc = (c) => (c === 0 || c === 6 ? 'we' : '');
      rows.push(
        h('tr', { class: 'wkstart' }, h('th', { class: 'rl' }, '日期'), days.map((d, c) => h('td', { class: ('dl ' + tdc(c)).trim() }, d ? `${sel.m}/${d}` : ''))),
        h('tr', {}, h('th', { class: 'rl' }, '休假'), days.map((d, c) => h('td', { class: ('nm ' + tdc(c)).trim() }, d ? ((byDate.get(dstr(d)) || { leave: [] }).leave.map((a) => h('div', {}, nmEl(a)))) : ''))),
        h('tr', {}, h('th', { class: 'rl' }, '上班'), days.map((d, c) => h('td', { class: ('nm wk ' + tdc(c)).trim() }, d ? [((byDate.get(dstr(d)) || { work: [] }).work.map((a) => h('div', {}, marksOf(dstr(d), a).length ? nameRed(a, marksOf(dstr(d), a)) : nmEl(a)))), extraOf(dstr(d)).map((q) => h('div', {}, nameRed(q.a, q.marks))), HOL.is(dstr(d)) ? h('div', { class: 'holt' }, HOL.name(dstr(d))) : null] : '')))
      );
    }
    const head = h('tr', {}, h('th', { class: 'rl' }, ''), L.WEEK.map((t, c) => h('th', { class: c === 0 || c === 6 ? 'we' : '' }, '週' + t)));

    // 早班師傅（每週固定）：選擇後立即儲存
    const msg = h('div');
    const early = Object.assign({}, settings.early);
    const saveEarly = async (extra) => {
      try { await saveSettings({ ...settings, early, ...extra }); msg.replaceChildren(); } catch (e) { showMsg(msg, '儲存失敗：' + e.message, 'err'); }
    };
    const earlyCells = [0, 1, 2, 3, 4, 5, 6].map((c) => {
      const eo = h('span', { class: 'eo' }, early[c] ? nameOf(early[c]) : '無早班');
      const szOf = (a) => (a && sizes[a] && sizes[a] !== 100 ? sizes[a] + '%' : '');
      eo.style.fontSize = szOf(early[c]);
      const s = h('select', {
        class: 'noexp cs', onchange: () => { early[c] = s.value; eo.textContent = s.value ? nameOf(s.value) : '無早班'; eo.style.fontSize = szOf(s.value); saveEarly(); }
      }, h('option', { value: '' }, '無早班'), roster.map((a) => h('option', { value: a, selected: early[c] === a }, nameOf(a))));
      return h('td', { class: ('nm ' + (c === 0 || c === 6 ? 'we' : '')).trim() }, eo, canE ? s : null);
    });
    const labelEo = h('span', { class: 'eo early-t' }, settings.early_label);
    const labelIn = h('input', { type: 'text', class: 'noexp', value: settings.early_label, maxlength: 40, onchange: () => { labelEo.textContent = labelIn.value; saveEarly({ early_label: labelIn.value }); } });
    rows.push(
      h('tr', { class: 'earlylab' }, h('td', { colspan: 8, class: 'early-t' }, labelEo, canE ? labelIn : null)),
      h('tr', {}, h('th', { class: 'rl' }, ''), L.WEEK.map((t, c) => h('th', { class: c === 0 || c === 6 ? 'we' : '' }, '週' + t))),
      h('tr', {}, h('th', { class: 'rl' }, '早班'), earlyCells));
    if (noteKeys.length) {
      rows.push(h('tr', { class: 'noterow' }, h('td', { colspan: 8, class: 'ptnote' }, h('b', {}, '備註：'),
        noteKeys.map((k, i) => h('span', { class: 'ptitem' }, h('span', { class: 'ptred' }, noteKeys.length > 1 ? `※${i + 1}` : '※'), ' ' + noteText[k])))));
    }

    const sheet = h('div', { class: 'sheet cal' }, h('h3', {}, title),
      h('div', { class: 'tw' }, h('table', { class: 'calt' }, h('thead', {}, head), h('tbody', {}, rows))));

    /* 客製化：勾選師傅後設定名字大小（存在該店設定，行事曆與輸出都套用） */
    function sizePanel() {
      const msgS = h('div');
      const SZ = [[70, '特小 70%'], [85, '小 85%'], [100, '標準 100%'], [120, '大 120%'], [140, '特大 140%'], [160, '超大 160%']];
      const cbs = roster.map((a) => h('label', { class: 'inl', style: 'margin:4px 14px 4px 0' }, h('input', { type: 'checkbox', value: a }), nameOf(a), h('span', { class: 'meta' }, ` ${sizes[a] || 100}%`)));
      const pick = h('select', { style: 'width:auto' }, SZ.map(([v, t]) => h('option', { value: v, selected: v === 100 }, t)));
      const save = async (next) => { try { await saveSettings({ ...settings, name_size: next }); reload(); } catch (e) { showMsg(msgS, '儲存失敗：' + e.message, 'err'); } };
      const apply = h('button', { class: 'small', onclick: () => {
        const sel2 = cbs.map((l) => l.firstChild).filter((c) => c.checked).map((c) => c.value);
        if (!sel2.length) { showMsg(msgS, '請先勾選師傅', 'err'); return; }
        const next = { ...sizes };
        sel2.forEach((a) => { if (Number(pick.value) === 100) delete next[a]; else next[a] = Number(pick.value); });
        save(next);
      } }, '套用到勾選的師傅');
      const all = h('button', { class: 'small', onclick: () => save({}) }, '全部還原標準');
      return h('details', {}, h('summary', {}, '名字大小（客製化）'),
        h('p', { class: 'meta' }, '勾選師傅，選大小後按套用。只改行事曆上的名字大小（含早班、支援），每家店各自儲存。'),
        h('div', {}, cbs), h('div', { class: 'row' }, pick, apply, all), msgS);
    }

    const exp = L.exportBar(() => sheet, () => title, () => ({ page: 'calendar', store: sel.store, month: `${sel.y}-${L.pad(sel.m)}` }));
    return [h('p', { class: 'meta' }, APP.canEditCal() ? '行事曆內容來自「排班表」；早班師傅選擇後會自動儲存。' : '行事曆內容來自「排班表」（唯讀）。'), canE ? subscribePanel() : null, canE ? sizePanel() : null, exp, sheet, msg].filter(Boolean);
  }
  /* 唯讀的單店行事曆（給「兩店行事曆」並排顯示用） */
  APP.calSheet = async (store, y, m) => {
    const prev = sel;
    try {
      sel = { store, y, m };
      const data = await load();
      const nodes = buildCalendar(data, () => {}, true);
      return nodes.find((n) => n && /\bsheet\b/.test(n.className || ''));
    } finally { sel = prev; }
  };
})();
