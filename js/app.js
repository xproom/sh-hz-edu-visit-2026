/* 여행모아 v2 – 모바일 우선 · Supabase 즉시 저장 */
(function () {
  'use strict';
  const T = window.TRIP;
  const EAT = window.EAT || { list: [], current: {}, phase: () => 'now' };
  // 보관(archived)·초안(미리보기) 여행은 읽기 전용
  const RO = T._status === 'archived' || T._status === 'draft';
  const CFG = window.SB_CONFIG || {};
  const READY = !!(CFG.url && CFG.key);
  const BASE = (CFG.url || '').replace(/\/+$/, '');
  const BUCKET = 'trip-photos';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nl2br = s => esc(s).replace(/\n/g, '<br>');
  const pad = n => String(n).padStart(2, '0');
  const hhmm = (d = new Date()) => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const app = $('#app');
  const WD = '일월화수목금토';
  const dOf = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  const mdS = (s, sp = '') => { const d = dOf(s); return d ? `${d.getMonth() + 1}.${sp}${d.getDate()}.(${WD[d.getDay()]})` : ''; };
  const ymdS = (s, sp = '') => { const d = dOf(s); return d ? `${d.getFullYear()}.${sp}${mdS(s, sp)}` : ''; };
  const rangeShort = () => T.start ? `${ymdS(T.start)} ~ ${mdS(T.end)}` : '';          // 2026.11.29.(일) ~ 12.3.(목)
  const rangeDoc = () => T.start ? `${ymdS(T.start, ' ')} ~ ${mdS(T.end, ' ')}` : '';  // 2026. 11. 29.(일) ~ 12. 3.(목)
  const L = (a) => Array.isArray(a) ? a : [];
  const CUR = T.currency || (T.rate ? { name: '위안', rate: T.rate } : null);
  const flightLine = f => f ? `${esc(f.from)} ${esc(f.dep)} 출발 → ${esc(f.to)} ${esc(f.arr)} 도착${f.airline ? ` (${esc(f.airline)}${f.no ? ' ' + esc(f.no) : ''})` : ''}` : '';

  let HEADER = null; // 한글 파일 서식 (처음 만들 때 한 번 받아 둠)
  const ETC = { id: 'etc', no: '+', name: '문화체험 · 기타', cn: '', en: '', time: '일정 중 자유 기록', city: '', day: null, desc: [], q: [] };
  T.orgs = L(T.orgs); T.days = L(T.days); T.hotels = L(T.hotels); T.flights = L(T.flights); T.members = L(T.members);
  const ORGS = T.orgs.concat([ETC]);
  const orgById = id => ORGS.find(o => o.id === id);

  /* ---------- 로컬 보관 (끊겨도 기록이 사라지지 않도록) ---------- */
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 용량 초과 등 무시 */ } }
  };
  const myName = () => { try { return localStorage.getItem('tm-name') || ''; } catch (e) { return ''; } };

  /* ---------- Supabase REST ---------- */
  function headers(extra) {
    const h = { apikey: CFG.key };
    if (/^eyJ/.test(CFG.key)) h.Authorization = 'Bearer ' + CFG.key; // 예전 anon(JWT) 키
    return Object.assign(h, extra || {});
  }
  async function sb(path, opt = {}) {
    const r = await fetch(BASE + path, Object.assign({}, opt, { headers: headers(Object.assign({ 'Content-Type': 'application/json' }, opt.headers)) }));
    if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 200));
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  const photoUrl = p => `${BASE}/storage/v1/object/public/${BUCKET}/${p.path}`;

  /* ---------- 상태 ---------- */
  const okKey = k => /^[A-Za-z0-9_:.-]{1,120}$/.test(k);
  let E = Object.fromEntries(Object.entries(ls.get('tm2-cache-' + T.id, {}) || {}).filter(([k]) => okKey(k)));      // key -> {value, author, updated_at}
  const okPhoto = p => !!p && /^[A-Za-z0-9_-]{1,64}$/.test(p.id) && /^[A-Za-z0-9_./-]{1,200}$/.test(p.path || '') && !/\.\./.test(p.path);
  let PH = L(ls.get('tm2-photos-' + T.id, [])).filter(okPhoto);    // 사진 목록
  let OB = ls.get('tm2-outbox-' + T.id, {});    // 아직 서버에 못 보낸 기록
  let online = null;
  const v = k => (E[k] && E[k].value) || '';
  const saveLocal = () => { ls.set('tm2-cache-' + T.id, E); ls.set('tm2-outbox-' + T.id, OB); };

  function setSync(msg, kind) {
    const el = $('#sync'); el.textContent = msg; el.className = 'sync ' + (kind || '');
  }
  function syncStatus() {
    const n = Object.keys(OB).length;
    if (!READY) setSync('⚠ 저장 서버 미설정', 'warn');
    else if (n) setSync(`⏳ 대기 ${n}건 · 연결되면 자동 저장`, 'warn');
    else if (online === false) setSync('⚠ 오프라인 · 휴대폰에 보관 중', 'warn');
    else setSync('✓ 저장됨 ' + hhmm(), 'ok');
  }

  // 서버에서 최신 기록·사진을 받아옴. 내용이 바뀌었을 때만 true (불필요한 다시 그리기 방지)
  const sigOf = (rows, photos) => rows.map(r => r.key + r.updated_at).sort().join() + '|' + photos.map(p => p.id + p.caption).join();
  // 휴대폰에 저장된 내용 기준으로 시작 → 서버 내용이 같으면 다시 그리지 않음
  let lastSig = sigOf(Object.values(E).filter(r => !OB[r.key]), PH), pulling = null, lastPullAt = 0;
  function pull(force) {
    if (!READY) { syncStatus(); return Promise.resolve(false); }
    if (pulling) return pulling; // 동시에 여러 번 부르면 한 번만 요청
    if (!force && Date.now() - lastPullAt < 3000) return Promise.resolve(false); // 3초 안에 다시 부르면 생략
    pulling = (async () => {
      let changed = false;
      try {
        let [rows, photos] = await Promise.all([ // 기록과 사진 목록을 동시에 요청
          sb(`/rest/v1/entries?trip=eq.${T.id}&select=key,value,author,updated_at`),
          sb(`/rest/v1/photos?trip=eq.${T.id}&select=*&order=created_at.asc`)
        ]);
        lastPullAt = Date.now();
        // 안전장치: 기록 이름(key)·사진 번호·파일 경로는 정해진 글자만 허용 (화면 속성에 들어가므로)
        rows = L(rows).filter(r => r && okKey(r.key));
        photos = L(photos).filter(okPhoto);
        changed = sig !== lastSig; lastSig = sig;
        if (changed) {
          const fresh = {};
          rows.forEach(r => { fresh[r.key] = r; });
          Object.values(OB).forEach(r => { fresh[r.key] = r; }); // 미전송 내 기록이 우선
          E = fresh; PH = photos;
          ls.set('tm2-photos-' + T.id, PH); saveLocal();
        }
        online = true;
      } catch (e) { online = false; }
      syncStatus();
      pulling = null;
      return changed;
    })();
    return pulling;
  }

  function put(key, value) {
    if (RO) { toast(T._status === 'draft' ? '미리보기에서는 기록이 저장되지 않습니다' : '보관된 여행은 기록을 고칠 수 없습니다'); return; }
    const row = { trip: T.id, key, value, author: myName(), updated_at: new Date().toISOString() };
    E[key] = row; OB[key] = row; saveLocal();
    setSync('저장 중…', '');
    clearTimeout(put.t); put.t = setTimeout(push, 800);
  }
  let pushing = false;
  async function push(keepalive) {
    if (!READY || pushing) return;
    const rows = Object.values(OB);
    if (!rows.length) { syncStatus(); return; }
    pushing = true;
    try {
      await sb('/rest/v1/entries?on_conflict=trip,key', {
        method: 'POST', keepalive: !!keepalive,
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows)
      });
      rows.forEach(r => { if (OB[r.key] === r) delete OB[r.key]; });
      saveLocal(); online = true;
    } catch (e) { online = false; }
    pushing = false;
    // 보내는 동안 새로 적은 내용이 있으면 바로 이어서 전송
    if (online && Object.keys(OB).length) { setTimeout(push, 300); return; }
    syncStatus();
    if (online && !Object.keys(OB).length) { const s = $('#sync'); s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash'); }
  }
  setInterval(() => { if (Object.keys(OB).length) push(); }, 15000);
  window.addEventListener('online', () => push());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') push(true);
    else { refresh(); syncTrips(); }
  });
  const isTyping = () => { const a = document.activeElement; return a && /^(TEXTAREA|INPUT)$/.test(a.tagName); };

  /* ---------- 날짜 ---------- */
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dayIdxToday = () => T.days.findIndex(d => d.date === todayStr());
  const defaultDay = () => { const i = dayIdxToday(); return i >= 0 ? i + 1 : 1; };
  const toMin = s => { const m = /(\d{1,2}):(\d{2})/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  function currentItem(day) {
    if (day.date !== todayStr()) return -1;
    const d = new Date(), nm = d.getHours() * 60 + d.getMinutes();
    let idx = -1; day.items.forEach((it, i) => { const st = toMin(it.t); if (st != null && st <= nm) idx = i; });
    return idx;
  }
  const ddays = () => Math.round((new Date(T.start + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);
  const fmtTs = ts => { if (!ts) return ''; const d = new Date(ts); return (d.getMonth() + 1) + '.' + d.getDate() + '. ' + hhmm(d); };

  /* ---------- 공통 UI ---------- */
  let toastT;
  function toast(msg, ms = 2400) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
  const tel = s => s.replace(/[^+\d]/g, '');
  // 기록자 표시: 내용 바로 아래 "✍️ 이름 · 시각"
  const writerText = k => E[k] && (E[k].value || '').trim() ? `✍️ ${E[k].author || '이름 없음'} · ${fmtTs(E[k].updated_at)}` : '';
  // 보고서·공유용: 내용 뒤에 (성명)
  function area(key, label, ph, rows = 4) {
    return `<label class="f">${label}<textarea class="inp" rows="${rows}" data-key="${key}"${RO ? ' readonly' : ''} placeholder="${esc(ph || '')}">${esc(v(key))}</textarea></label><div class="writer" data-w="${key}">${esc(writerText(key))}</div>`;
  }
  // 접이식 카드: 아이콘 배지 + 제목 + 한 줄 미리보기 + 회전 화살표 (sub는 이미 안전한 문자열)
  const fold = (ico, tone, title, sub, body) => `<details class="card fold"><summary>
      <span class="f-ico ${tone}" aria-hidden="true">${ico}</span>
      <span class="f-txt"><b>${title}</b><small>${sub}</small></span>
      <span class="f-chev" aria-hidden="true"></span></summary><div class="fold-body">${body}</div></details>`;
  const dayTabs = (sel, base) => `<div class="day-tabs">${T.days.map(x => `<button data-act="go" data-to="${base}/${x.n}" class="${x.n === sel ? 'on' : ''} ${x.date === todayStr() ? 'today' : ''}">${x.n}일차<small>${x.label}</small></button>`).join('')}</div>`;

  function questions(org) {
    // 준비 질문: 고친 문장(qt:키)이 있으면 그것을, 없으면 원래 질문을 사용
    const seed = L(org.q).map((q, i) => {
      const id = `seed-${org.id}-${i}`, key = `qt:${id}`, edited = v(key).trim();
      return { id, q: edited || q, orig: q, edited: !!edited, custom: false, key };
    });
    // 현장 추가 질문: 추가한 순서대로 (고쳐도 순서가 바뀌지 않음)
    const custom = Object.keys(E).filter(k => k.startsWith(`qx:${org.id}:`) && v(k).trim())
      .sort((a, b) => parseInt(a.split(':')[2], 36) - parseInt(b.split(':')[2], 36))
      .map(k => ({ id: k.split(':')[2], q: v(k), custom: true, key: k }));
    return seed.concat(custom);
  }
  function orgProgress(o) {
    const qs = questions(o);
    return { q: qs.length, a: qs.filter(x => v(`qa:${x.id}:a`).trim()).length, memo: !!v(`note:${o.id}:summary`).trim(), ph: PH.filter(p => p.org === o.id).length };
  }

  /* =================== 페이지 =================== */
  const pages = {};

  /* --- 일정 (홈) --- */
  pages.home = p => {
    if (!T.days.length) return `<div class="card"><h3>📭 아직 일정이 등록되지 않았습니다</h3><p>관리자 메뉴에서 일정을 입력하면 여기에 표시됩니다.</p></div>`;
    const sel = Math.min(T.days.length, Math.max(1, +p || defaultDay()));
    const d = T.days[sel - 1];
    const dd = ddays(), di = dayIdxToday();
    const chip = di >= 0 ? `오늘은 ${di + 1}일차` : dd > 0 ? `출발까지 D-${dd}` : '출장 완료 · 보고서를 작성하세요';
    const f0 = T.flights[0], fBack = T.flights.filter(f => /귀국|복귀/.test(f.type || '')).pop() || (T.flights.length > 1 ? T.flights[T.flights.length - 1] : null);
    const cur = currentItem(d);
    const h = d.hotel != null ? T.hotels[d.hotel] : null;
    return `${banners()}<div class="hero-s"><b>${esc(T.title)}</b><span>${rangeShort()}${T.region ? ' · ' + esc(T.region) : ''}</span><span class="dday">${chip}</span></div>
    ${noticeCard()}
    ${dd > 0 && sel === 1 && (T.meet && T.meet.time || f0) ? `<div class="card accent">${T.meet && T.meet.time ? `<b>🧳 ${esc(T.days[0].label || mdS(T.start))} ${esc(T.meet.time)} 집결</b><br>${esc(T.meet.place || '')}<br>` : ''}${flightLine(f0)}</div>` : ''}
    ${dayTabs(sel, 'home')}
    <div class="card"><h3>${d.n}일차 · ${d.label} <span class="tag">${esc(d.city)}</span></h3>
      <ul class="timeline">${d.items.map((it, i) => {
        const link = it.org ? `#org/${it.org}` : '';
        return `<li class="${it.org ? 'visit' : ''} ${i === cur ? 'now' : ''}"><span class="tm">${esc(it.t)}</span><div>${link ? `<a class="what" href="${link}">${i === cur ? '▶ ' : ''}${esc(it.what)} <span class="go">기록 ›</span></a>` : `<span class="what">${i === cur ? '▶ ' : ''}${esc(it.what)}</span>`}${it.note ? `<span class="note">${esc(it.note)}</span>` : ''}</div></li>`;
      }).join('')}</ul></div>
    ${h ? `<div class="card"><h3>🏨 오늘 숙소</h3><p class="big" style="margin:0">${esc(h.ko)}</p><p class="muted">${esc(h.name)}</p>
      <div class="btn-row"><a class="btn" href="tel:${tel(h.tel)}">📞 전화</a><button class="btn orange" data-act="taxi" data-kind="hotel" data-i="${d.hotel}">🚕 기사에게 보여주기</button></div></div>`
      : (sel === T.days.length && fBack ? `<div class="card"><h3>🛫 귀국</h3><p>${flightLine(fBack)}</p></div>` : '')}
    <div class="fold-group">
    ${T.flights.length || T.hotels.length ? fold('✈️', 'c1', '항공 · 차량 · 숙소', esc(T.flights.map(f => `${f.type || ''} ${f.date || ''} ${f.dep || ''}`.trim()).join(' · ') + (T.hotels.length ? ` · 호텔 ${T.hotels.length}곳` : '')),
      T.flights.map(f => `<p><b>${f.type} ${esc(f.date)}</b> ${esc(f.airline)}${f.no ? ` <b>${esc(f.no)}</b>` : ''}<br>${esc(f.from)} ${f.dep} → ${esc(f.to)} ${f.arr}</p>`).join('') +
      (T.vehicle && T.vehicle.title ? `<p><b>차량</b> ${esc(T.vehicle.title)}${L(T.vehicle.lines).length ? ` (${L(T.vehicle.lines).map(esc).join(', ')})` : ''}</p>` : '') +
      T.hotels.map((x, i) => `<p><b>${esc(x.city)}</b> ${esc(x.nights)}<br>${esc(x.ko)}<br><span class="muted">${esc(x.addr)}</span><br>${x.tel ? `<a href="tel:${tel(x.tel)}">📞 ${esc(x.tel)}</a>` : ''}${x.cn || x.cnAddr ? ` · <a href="#" data-act="taxi" data-kind="hotel" data-i="${i}">🚕 현지어 주소</a>` : ''}</p>`).join('')) : ''}
    ${L(T.emergency).length ? fold('🚨', 'c2', '비상 연락처', esc(L(T.emergency).slice(0, 3).map(e => (e.k || '').replace(/\(.*?\)/g, '').trim()).join(' · ')),
      L(T.emergency).map(e => `<p class="em"><span>${esc(e.k)}</span><a class="btn small line" href="tel:${tel(e.v)}">📞 ${esc(e.v)}</a></p>`).join('')) : ''}
    ${CUR || L(T.weather).length || (T.tz && T.tz.diff) ? fold('💱', 'c3', '환율 · 날씨 · 시차', esc([CUR ? `1${CUR.name} ≈ ${CUR.rate}원` : '', T.tz && T.tz.diff ? T.tz.diff : ''].filter(Boolean).join(' · ') || '날씨 정보'),
      (CUR ? `<p>1${esc(CUR.name)} = <b>${esc(CUR.rate)}원</b>${CUR.asOf ? ` (${esc(CUR.asOf)} 기준)` : ''}</p>
      <label class="f">${esc(CUR.name)} → 원<input class="inp" id="cny" inputmode="decimal" placeholder="${esc(CUR.name)} 입력"></label><p class="big" id="krwOut"></p>` : '') +
      (T.tz && T.tz.diff ? `<p>🕒 ${esc(T.tz.diff)}</p>` : '') +
      L(T.weather).map(w => `<p>🌤️ ${esc(w.city)}: 평균 ${esc(w.low)}°~${esc(w.high)}°${w.rain ? `, 강수 ${esc(w.rain)}` : ''}</p>`).join('')) : ''}
    ${L(T.country).length ? fold('🌏', 'c1', '국가 · 지역 정보', esc(L(T.country).map(c => c.k).slice(0, 4).join(' · ')),
      L(T.country).map(c => `<p><b>${esc(c.k)}</b><br>${esc(c.v)}</p>`).join('')) : ''}
    ${T.edu && (L(T.edu.trends).length || T.edu.pisa) ? fold('📚', 'c4', `참고: ${T.tz && T.tz.name ? esc(T.tz.name) + ' ' : ''}교육 동향`, esc(L(T.edu.trends).map(t => t.t).slice(0, 2).join(' · ') || '교육 정보'),
      L(T.edu.trends).map((t, i) => `<p><b>${i + 1}. ${esc(t.t)}</b><br>${esc(t.d)}</p>`).join('') +
      L(T.edu.system).map(x => `<p><b>${esc(x.k)}</b> ${esc(x.v)}${x.hl ? ` <b>${esc(x.hl)}</b>` : ''}</p>`).join('') +
      (T.edu.pisa ? `<p>${esc(T.edu.pisa)}</p>` : '')) : ''}
    ${T.members.length ? fold('👥', 'c5', '업무분장', esc(T.members.map(m => (m.role || '').split('·')[0]).join(' · ')),
      T.members.map(m => `<p><b>${esc(m.role)}</b> ${esc(m.name)}<br><span class="muted">${L(m.duty).map(esc).join(' · ')}</span></p>`).join('')) : ''}
    </div>
    <footer class="org-foot"><img src="img/logo-wide.jpg" alt="부산광역시교육청" loading="lazy" decoding="async" width="600" height="162"><span>${esc(T.org || '')} · ${esc(T.title)}</span><span class="eat-sign">EAT · Education · Artificial Intelligence · Travel</span></footer>`;
  };

  /* --- 기관 기록 목록 --- */
  pages.orgs = () => `<h2 class="ph2">✏️ 기관 기록</h2><p class="muted">기관을 누르면 질의·답변, 메모, 사진을 바로 기록합니다.</p>
    <div class="org-list">${ORGS.map(o => {
      const g = orgProgress(o);
      return `<a href="#org/${o.id}" class="org-row"><span class="no">${o.no}</span><span class="nm"><b>${esc(o.name)}</b><small>${esc(o.time)}</small>
        <small class="st">${L(o.q).length ? `<span class="${g.a >= g.q ? 'ok' : ''}">답변 ${g.a}/${g.q}</span> · ` : ''}<span class="${g.memo ? 'ok' : ''}">메모 ${g.memo ? '✓' : '–'}</span> · 사진 ${g.ph}</small></span><span class="arr">›</span></a>`;
    }).join('')}</div>`;

  /* --- 기관 상세 (기록 화면) --- */
  pages.org = id => {
    const o = orgById(id); if (!o) return pages.orgs();
    const idx = ORGS.indexOf(o);
    const phs = PH.filter(p => p.org === o.id);
    return `<a class="back" href="#orgs">‹ 기관 목록</a>
    <div class="org-head"><span class="no">${o.no}</span><div><h2 class="ph2" style="margin:0">${esc(o.name)}</h2>
      <small class="muted">${esc(o.time)}${o.cn ? ` · <span class="cn">${esc(o.cn)}</span>` : ''}</small></div></div>
    ${o.cn ? `<div class="btn-row"><button class="btn line small" data-act="taxi" data-kind="org" data-id="${o.id}">🚕 기관명 크게 보기</button></div>` : ''}
    ${L(o.desc).length ? fold('ℹ️', 'c1', '기관 소개', `${esc(o.en)} · 사진과 주요 특징`, `${o.img ? `<img class="cover" src="${o.img}" alt="" loading="lazy" decoding="async">` : ''}<ul>${o.desc.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`) : ''}

    ${L(o.q).length || questions(o).length ? `<h3 class="sec">💬 질의 · 답변</h3>
    ${questions(o).map((x, i) => `<div class="qa-item ${v(`qa:${x.id}:a`).trim() ? 'done' : ''}">
      <div class="q-row"><div class="q"><span>Q${i + 1}</span><span class="q-text">${esc(x.q)}</span></div>
        <button class="q-edit" data-act="q-edit" data-key="${x.key}" aria-label="Q${i + 1} 질문 수정">✏️ 수정</button></div>
      <div class="q-editor" hidden>
        <textarea class="inp" rows="3" aria-label="질문 고치기">${esc(x.q)}</textarea>
        <div class="q-editor-btns"><button class="btn small" data-act="q-save" data-key="${x.key}">저장</button>
          <button class="btn small line" data-act="q-cancel">취소</button>
          ${x.edited ? `<button class="btn small line" data-act="q-restore" data-key="${x.key}">원래 질문으로</button>` : ''}</div>
        ${x.edited ? `<p class="q-orig">원래 질문: ${esc(x.orig)}</p>` : ''}
      </div>
      ${x.edited ? `<div class="writer">✏️ 질문 수정됨 · ${esc((E[x.key] && E[x.key].author) || '')}</div>` : ''}
      ${area(`qa:${x.id}:a`, '답변', '들은 답변을 적어 주세요', 3)}
      ${x.custom ? `<button class="link-del" data-act="q-del" data-key="${x.key}">이 질문 삭제</button>` : ''}</div>`).join('')}
    <div class="add-q"><textarea class="inp" rows="2" id="newq" placeholder="현장에서 나온 질문 추가"></textarea><button class="btn small" data-act="q-add" data-org="${o.id}">＋ 추가</button></div>` : ''}

    <h3 class="sec">📝 메모</h3>
    ${area(`note:${o.id}:summary`, '주요 내용', '설명·견학하며 보고 들은 내용', 5)}
    ${area(`note:${o.id}:insight`, '시사점 · 부산교육 적용', '배울 점, 우리 교육에 적용할 점', 4)}

    <h3 class="sec">📷 사진 <small class="muted">${phs.length}장</small></h3>
    ${RO ? '' : `<div class="upload-2">
      <label class="upload-zone"><span class="ico">📷</span><b>사진 찍기</b><small class="muted">카메라 바로 열기</small>
        <input type="file" accept="image/*" capture="environment" hidden data-upload="${o.id}"></label>
      <label class="upload-zone"><span class="ico">🖼️</span><b>앨범에서 올리기</b><small class="muted">여러 장 선택 가능</small>
        <input type="file" accept="image/*" multiple hidden data-upload="${o.id}"></label>
    </div>`}
    ${pendingHtml(o.id)}
    <div class="photo-grid">${phs.map(p => `<div class="ph"><img src="${photoUrl(p)}" alt="" loading="lazy" data-act="view">
      <input class="inp" data-photo="${p.id}" value="${esc(p.caption)}" placeholder="사진 설명">
      <div class="ph-meta"><span>${esc(p.author || '')}</span><button data-act="ph-del" data-id="${p.id}">삭제</button></div></div>`).join('')}</div>

    <div class="btn-row" style="margin-top:22px">${idx > 0 ? `<a class="btn line" href="#org/${ORGS[idx - 1].id}">‹ 이전</a>` : ''}${idx < ORGS.length - 1 ? `<a class="btn" href="#org/${ORGS[idx + 1].id}">다음 기관 ›</a>` : ''}</div>`;
  };

  /* --- 일일보고 --- */
  // '보고' 탭 안의 [일일보고 | 결과보고서] 전환
  const reportTabs = active => `<div class="seg no-print" role="tablist">
    <a href="#daily" role="tab" aria-selected="${active === 'daily'}" class="${active === 'daily' ? 'on' : ''}">📅 일일보고</a>
    <a href="#report" role="tab" aria-selected="${active === 'report'}" class="${active === 'report' ? 'on' : ''}">📄 결과보고서</a></div>`;
  const dayDone = n => !!(v(`daily:${n}:summary`).trim() || v(`daily:${n}:insight`).trim() || v(`daily:${n}:issue`).trim());
  const goesTo = t => `<span class="goes">→ 결과보고서 ${t}</span>`;
  pages.daily = p => {
    if (!T.days.length) return `${reportTabs('daily')}<div class="card"><p>등록된 일정이 없습니다.</p></div>`;
    const n = Math.min(T.days.length, Math.max(1, +p || defaultDay()));
    const d = T.days[n - 1];
    const visits = T.orgs.filter(o => o.day === n);
    return `${reportTabs('daily')}
    <div class="day-tabs">${T.days.map(x => `<button data-act="go" data-to="daily/${x.n}" class="${x.n === n ? 'on' : ''} ${x.date === todayStr() ? 'today' : ''}">${dayDone(x.n) ? '✅ ' : ''}${x.n}일차<small>${x.label}</small></button>`).join('')}</div>
    <div class="card"><h3>${n}일차 · ${d.label} <span class="tag">${esc(d.city)}</span></h3>
      ${visits.length ? `<p class="muted">방문: ${visits.map(o => `<a href="#org/${o.id}">${esc(o.name)}</a>`).join(', ')} <small>(기관별 내용은 '기관 기록'에)</small></p>` : ''}
      <div class="auto-note">✓ 적은 내용은 자동 저장되고, <b>결과보고서에 그대로 들어갑니다.</b> 따로 옮겨 적을 필요가 없습니다.</div>
      ${area(`daily:${n}:summary`, `오늘 주요 내용 ${goesTo('Ⅱ. 일자별 활동')}`, '오늘 있었던 일, 성과', 5)}
      ${area(`daily:${n}:insight`, `시사점 · 배운 점 ${goesTo('Ⅳ. 주요 시사점')}`, '부산교육에 참고할 점, 배운 점', 3)}
      ${area(`daily:${n}:issue`, `특이사항 · 건의 ${goesTo('Ⅱ. 비고')}`, '일정 변경, 건강, 건의 등 (선택)', 2)}
      <div class="btn-row"><a class="btn" href="#report/day${n}">📄 결과보고서에서 ${n}일차 보기</a></div></div>`;
  };

  /* --- 결과 보고서 (공문서 형식) ---
     내용을 한 번만 정리(reportModel)해서 화면·PDF(HTML)와 한글 파일(HWPX)에 똑같이 사용 */
  const rv = (k, d) => v('report:' + k).trim() || d || '';
  const MISSING = '(미작성)';
  const author = k => (E[k] && (E[k].value || '').trim() && E[k].author) || '';
  // 여러 줄 글 → 줄 목록 (앞에 이미 붙은 기호는 떼어 내고 공문서 기호로 통일)
  const linesOf = s => String(s || '').split('\n').map(l => l.trim().replace(/^([-–·•○◦▪□■※]|\d+[.)])\s*/, '')).filter(Boolean);
  const pushLines = (M, t, sym, key, emptyText) => {
    const ls = linesOf(v(key)); const who = author(key);
    if (!ls.length) { if (emptyText) M.push({ t, text: sym + emptyText }); return; }
    ls.forEach((l, i) => M.push({ t, text: sym + l, sig: i === ls.length - 1 ? who : '' }));
  };
  const weekday = d => '일월화수목금토'[d.getDay()];
  function reportModel() {
    const d = new Date(), M = [];
    const title = rv('title', `${(T.start || String(d.getFullYear())).slice(0, 4)}년 ${T.title}\n공무국외출장 결과 보고`);
    M.push({ t: 'title', text: title });
    M.push({ t: 'date', text: `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.(${weekday(d)}) / ${T.org}` });
    // Ⅰ. 출장 개요
    M.push({ t: 'h1', text: 'Ⅰ. 출장 개요' });
    M.push({ t: 'sq', label: '□ ', text: '목    적' });
    L(T.purpose).forEach(p => M.push({ t: 'ci', text: '○ ' + p }));
    M.push({ t: 'sq', label: '□ ', text: `기    간 : ${rangeDoc()}${T.nights ? ` [${T.nights}]` : ''}` });
    M.push({ t: 'sq', label: '□ ', text: `장    소 : ${T.region}` });
    M.push({ t: 'sq', label: '□ ', text: `출 장 자 : ${T.party || ''}` });
    T.members.forEach(m => M.push({ t: 'ci', text: `○ ${m.role} : ${m.name}` }));
    M.push({ t: 'sq', label: '□ ', text: `방문기관 : ${T.orgs.length}개 기관` });
    const cities = [...new Set(T.orgs.map(o => o.city).filter(Boolean))];
    if (cities.length > 1) cities.forEach(c => M.push({ t: 'ci', text: `○ (${c}) ` + T.orgs.filter(o => o.city === c).map(o => o.name).join(', ') }));
    else if (T.orgs.length) M.push({ t: 'ci', text: '○ ' + T.orgs.map(o => o.name).join(', ') });
    // Ⅱ. 일자별 주요 활동
    M.push({ t: 'h1', text: 'Ⅱ. 일자별 주요 활동' });
    M.push({ t: 'table', id: 'days', widths: [24, 70, 76], head: ['일 자', '주요 일정', '활동 내용'],
      rows: T.days.map(x => {
        const sum = linesOf(v(`daily:${x.n}:summary`)), iss = linesOf(v(`daily:${x.n}:issue`));
        let act = sum.length ? sum.join('\n') + (author(`daily:${x.n}:summary`) ? ` (${author(`daily:${x.n}:summary`)})` : '') : MISSING;
        if (iss.length) act += '\n[비고] ' + iss.join(' / ') + (author(`daily:${x.n}:issue`) ? ` (${author(`daily:${x.n}:issue`)})` : '');
        return [{ text: `${x.n}일차\n${x.label}`, align: 'center', rowId: `rep-day${x.n}` }, L(x.items).map(i => `${i.t} ${i.what}`).join('\n'), act];
      }) });
    // Ⅲ. 기관별 방문 결과
    M.push({ t: 'h1', text: 'Ⅲ. 기관별 방문 결과' });
    T.orgs.forEach(o => {
      M.push({ t: 'sq', label: '□ ', text: `${o.no}. ${o.name}${o.cn ? ` (${o.cn})` : ''}` });
      M.push({ t: 'ci', text: `○ 일    시 : ${o.time}` });
      M.push({ t: 'ci', text: '○ 기관 개요' });
      L(o.desc).forEach(x => M.push({ t: 'da', text: '- ' + x }));
      M.push({ t: 'ci', text: '○ 주요 내용' });
      pushLines(M, 'da', '- ', `note:${o.id}:summary`, MISSING);
      M.push({ t: 'ci', text: '○ 시사점 및 적용 방안' });
      pushLines(M, 'da', '- ', `note:${o.id}:insight`, MISSING);
      const qs = questions(o);
      if (qs.length) {
        M.push({ t: 'ci', text: '○ 정책 질의·응답' });
        qs.forEach(q => {
          M.push({ t: 'da', text: '- (질의) ' + q.q });
          const a = linesOf(v(`qa:${q.id}:a`)), who = author(`qa:${q.id}:a`);
          // 답변이 여러 줄이어도 한 문단으로 이어 써서 줄 맞춤 유지
          M.push({ t: 'note', text: '→ (답변) ' + (a.length ? a.join(' ') : MISSING), sig: a.length ? who : '' });
        });
      }
    });
    // Ⅳ. 종합 의견 및 시사점
    M.push({ t: 'h1', text: 'Ⅳ. 종합 의견 및 시사점' });
    M.push({ t: 'sq', label: '□ ', text: '종합 의견' });
    pushLines(M, 'ci', '○ ', 'report:overall', MISSING);
    M.push({ t: 'sq', label: '□ ', text: '주요 시사점' });
    let anyIns = false;
    T.orgs.forEach(o => { const k = `note:${o.id}:insight`; linesOf(v(k)).forEach((l, i, a) => { anyIns = true; M.push({ t: 'ci', text: `○ (${o.name}) ${l}`, sig: i === a.length - 1 ? author(k) : '' }); }); });
    T.days.forEach(x => { const k = `daily:${x.n}:insight`; linesOf(v(k)).forEach((l, i, a) => { anyIns = true; M.push({ t: 'ci', text: `○ (${x.n}일차) ${l}`, sig: i === a.length - 1 ? author(k) : '' }); }); });
    if (!anyIns) M.push({ t: 'ci', text: '○ ' + MISSING });
    // Ⅴ. 정책 제언, Ⅵ. 향후 계획
    M.push({ t: 'h1', text: 'Ⅴ. 부산교육 정책 제언' });
    pushLines(M, 'ci', '○ ', 'report:suggest', MISSING);
    M.push({ t: 'h1', text: 'Ⅵ. 향후 계획' });
    pushLines(M, 'ci', '○ ', 'report:plan', MISSING);
    return { title: title.replace(/\n/g, ' '), model: M };
  }
  // 모델 → 화면/PDF용 HTML (사진 붙임 포함)
  function reportHtml() {
    const { model } = reportModel();
    const sig = b => b.sig ? ` <span class="k-sig">(${esc(b.sig)})</span>` : '';
    const txt = s => s === MISSING || /\(미작성\)$/.test(s) ? esc(s).replace('(미작성)', '<span class="empty">(미작성)</span>') : esc(s);
    let h = `<div class="rep-logo"><img src="${new URL('img/logo-wide.jpg', location.href).href}" alt="부산광역시교육청" width="200"></div>`;
    model.forEach(b => {
      if (b.t === 'title') h += `<div class="k-title">${nl2br(b.text)}</div>`;
      else if (b.t === 'date') h += `<div class="k-date">${esc(b.text)}</div>`;
      else if (b.t === 'h1') h += `<h2 class="k-h1">${esc(b.text)}</h2>`;
      else if (b.t === 'table') {
        h += `<table class="k-tbl"><colgroup>${b.widths.map(w => `<col style="width:${w / 1.7}%">`).join('')}</colgroup><tr>${b.head.map(x => `<th>${esc(x)}</th>`).join('')}</tr>`
          + b.rows.map(r => `<tr${r[0].rowId ? ` id="${r[0].rowId}"` : ''}>` + r.map(c => { const o = typeof c === 'object' ? c : { text: c }; return `<td class="${o.align === 'center' ? 'c' : ''}">${txt(o.text).replace(/\n/g, '<br>')}</td>`; }).join('') + '</tr>').join('') + '</table>';
      } else h += `<p class="k-${b.t}">${b.label ? `<b>${esc(b.label)}</b>` : ''}${txt(b.text)}${sig(b)}</p>`;
    });
    const photos = PH.filter(p => p.org !== 'etc'), etc = PH.filter(p => p.org === 'etc');
    if (PH.length) {
      h += '<h2 class="k-h1">붙임. 방문 사진</h2><div class="rep-photos">'
        + photos.concat(etc).map(p => `<figure><img src="${photoUrl(p)}" alt=""><figcaption>${esc((orgById(p.org) || ETC).name)}${p.caption ? ' – ' + esc(p.caption) : ''}</figcaption></figure>`).join('') + '</div>';
    }
    return h;
  }
  pages.report = () => {
    const done = T.orgs.filter(o => v(`note:${o.id}:summary`).trim()).length;
    const qa = T.orgs.reduce((s, o) => { const g = orgProgress(o); return [s[0] + g.a, s[1] + g.q]; }, [0, 0]);
    return `${reportTabs('report')}<div class="no-print">
      <p class="muted">일일보고·기관 기록·사진이 공문서 형식으로 자동으로 모입니다. 아래 3칸만 채우면 완성됩니다.</p>
      <div class="card"><p style="margin:0 0 8px"><b>일일보고</b> ${T.days.map(x => `<a class="day-chip ${dayDone(x.n) ? 'ok' : ''}" href="#daily/${x.n}">${dayDone(x.n) ? '✅' : '⬜'} ${x.n}일차</a>`).join(' ')}</p>
        <p style="margin:0">기관 메모 <b>${done}/${T.orgs.length}</b> · 질의 답변 <b>${qa[0]}/${qa[1]}</b> · 사진 <b>${PH.length}장</b></p></div>
      ${area('report:overall', 'Ⅳ. 종합 의견', '이번 방문의 총평 (줄마다 ○ 항목이 됩니다)', 5)}
      ${area('report:suggest', 'Ⅴ. 부산교육 정책 제언', '줄마다 ○ 항목이 됩니다', 5)}
      ${area('report:plan', 'Ⅵ. 향후 계획', '예: 결과보고회 개최, 교류협력 추진', 3)}
      <div class="btn-row" style="margin:16px 0"><button class="btn orange" data-act="hwpx">⬇ 한글 파일 (HWPX)</button>
      <button class="btn" data-act="print">🖨️ PDF 저장 · 인쇄</button><button class="btn line" data-act="go" data-to="report">🔄 미리보기 새로고침</button></div>
      <p class="muted" style="font-size:.8rem">※ 한글 파일은 공문서 형식(HY헤드라인M·휴먼명조, □·○·- 항목)으로 만들어져 한글에서 바로 고칠 수 있습니다. 사진은 PDF 저장에 함께 들어갑니다.</p></div>
    <div class="sheet k-doc" id="sheet">${reportHtml()}</div>`;
  };


  /* =================== EAT: 공지·배너 =================== */
  const NOTICES = () => L(T.notices).filter(n => n && (n.text || '').trim())
    .sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || String(b.date || '').localeCompare(String(a.date || '')));
  function banners() {
    if (EAT.preview) return `<div class="banner prev">👀 관리자 미리보기 (저장 전 내용) <button class="btn small" data-act="end-preview">미리보기 끝내기</button></div>`;
    if (T._status === 'archived') return `<div class="banner arch">🗄️ 지난 여행입니다. 기록은 볼 수만 있습니다. <a href="#trips">다른 여행 보기 ›</a></div>`;
    return '';
  }
  function noticeCard() {
    const ns = NOTICES(); if (!ns.length) return '';
    return `<a class="card notice-card" href="#notices"><b>📢 공지</b>${ns.slice(0, 2).map(n => `<span>${n.pin ? '📌 ' : ''}${esc(n.text).split('\n')[0]}</span>`).join('')}${ns.length > 2 ? `<small>공지 ${ns.length}개 모두 보기 ›</small>` : ''}</a>`;
  }

  /* =================== EAT: 더보기 =================== */
  const PHRASE_N = () => L(T.phrases).reduce((n, x) => n + L(x && x.items).length, 0);
  const phaseLabel = t => {
    if (t.status === 'archived') return ['arch', '지난 여행'];
    const ph = EAT.phase(t);
    if (ph === 'soon') { const dd = Math.round((dOf(t.start_date) - dOf(EAT.today)) / 86400000); return ['soon', `D-${dd}`]; }
    return ph === 'now' ? ['now', '진행 중'] : ['done', '완료'];
  };
  pages.more = () => `<h2 class="ph2">☰ 더보기</h2>
    <div class="more-grid">
      <a href="#trips"><span class="ico">🧳</span><b>여행 목록</b><small>${EAT.list.length}개 여행 · 다른 여행 보기</small></a>
      <a href="#notices"><span class="ico">📢</span><b>공지사항</b><small>${NOTICES().length ? `${NOTICES().length}개` : '새 공지 없음'}</small></a>
      <a href="#gallery"><span class="ico">🖼️</span><b>사진 갤러리</b><small>이번 여행 사진 ${PH.length}장</small></a>
      <a href="#check"><span class="ico">✅</span><b>준비물 체크</b><small>${L(T.prep).length}개 항목</small></a>
      <a href="#cn"><span class="ico">🗣️</span><b>${esc(T.langName || '현지어')} 회화</b><small>${PHRASE_N() ? `${PHRASE_N()}개 문장 · 듣기·크게 보기` : '등록된 표현 없음'}</small></a>
      <a href="#" data-act="name"><span class="ico">✍️</span><b>기록자 이름</b><small>${esc(myName() || '설정하기')}</small></a>
      <a href="#admin" class="admin-tile"><span class="ico">🔐</span><b>관리자</b><small>여행 등록·수정·공지</small></a>
    </div>
    <div class="card eat-about"><b>EAT</b> · <b>E</b>ducation · <b>A</b>rtificial Intelligence · <b>T</b>ravel<br><span class="muted">교육 출장 안내·기록·보고를 한곳에서. 여행마다 일정·기관·회화·보고서가 자동으로 바뀝니다.</span></div>
`;

  pages.trips = () => {
    const list = EAT.list.slice().sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
    return `<a class="back" href="#more">‹ 더보기</a><h2 class="ph2">🧳 여행 목록</h2><p class="muted">여행을 고르면 그 여행의 일정·기관·회화·보고서로 바뀝니다.</p>
    <div class="trip-list">${list.map(t => {
      const d = t.data || {}; const [cls, lab] = phaseLabel(t); const curT = t.id === T.id;
      return `<div class="trip-card ${curT ? 'cur' : ''}"><div class="trip-top"><span class="chip ${cls}">${lab}</span>${t.featured ? '<span class="chip feat">대표</span>' : ''}${curT ? '<span class="chip curc">지금 보는 여행</span>' : ''}</div>
        <b>${esc(t.title)}</b><small>${esc([d.region, t.start_date ? `${ymdS(t.start_date)} ~ ${mdS(t.end_date)}` : ''].filter(Boolean).join(' · '))}</small>
        ${curT ? '' : `<button class="btn small" data-act="trip" data-id="${esc(t.id)}">이 여행 보기 ›</button>`}</div>`;
    }).join('') || '<p class="muted">등록된 여행이 없습니다.</p>'}</div>`;
  };
  pages.notices = () => `<a class="back" href="#more">‹ 더보기</a><h2 class="ph2">📢 공지사항</h2>
    ${NOTICES().map(n => `<div class="card notice ${n.pin ? 'pin' : ''}">${n.pin ? '<span class="chip feat">📌 고정</span> ' : ''}<small class="muted">${esc(n.date || '')}</small><p>${nl2br(n.text)}</p></div>`).join('') || '<div class="card"><p class="muted">등록된 공지가 없습니다.</p></div>'}`;
  pages.gallery = () => {
    const groups = ORGS.map(o => ({ o, ps: PH.filter(p => p.org === o.id) })).filter(g => g.ps.length);
    return `<a class="back" href="#more">‹ 더보기</a><h2 class="ph2">🖼️ 사진 갤러리 <small class="muted">${PH.length}장</small></h2>
    ${groups.map(g => `<h3 class="sec">${esc(g.o.name)} <small class="muted">${g.ps.length}장</small></h3><div class="gal">${g.ps.map(p => `<figure><img src="${photoUrl(p)}" alt="${esc(p.caption || g.o.name)}" loading="lazy" decoding="async" data-act="view"><figcaption>${esc(p.caption || '')}</figcaption></figure>`).join('')}</div>`).join('')
      || '<div class="card"><p class="muted">아직 사진이 없습니다. \'기관 기록\'에서 사진을 올리면 여기에 모입니다.</p></div>'}`;
  };
  const CK = 'eat-check-' + T.id;
  pages.check = () => {
    const c = ls.get(CK, {}); const items = L(T.prep); const done = items.filter((_, i) => c[i]).length;
    return `<a class="back" href="#more">‹ 더보기</a><h2 class="ph2">✅ 준비물 체크 <small class="muted">${done}/${items.length}</small></h2><p class="muted">이 휴대폰에만 저장됩니다.</p>
    <div class="card check-list">${items.map((x, i) => `<label class="ck ${c[i] ? 'on' : ''}"><input type="checkbox" data-check="${i}" ${c[i] ? 'checked' : ''}><span>${esc(x)}</span></label>`).join('') || '<p class="muted">등록된 준비물이 없습니다.</p>'}</div>`;
  };
  /* =================== EAT: 관리자 (필요할 때만 불러옴) =================== */
  let adminLoading = false;
  pages.admin = p => {
    if (window.EATADMIN) return window.EATADMIN.view(p);
    if (!adminLoading) {
      adminLoading = true;
      const s = document.createElement('script'); s.src = 'js/admin.js?v=' + (window.EAT_V || '1');
      s.onload = () => { if (/^#admin/.test(location.hash)) render(true); };
      s.onerror = () => { adminLoading = false; toast('관리자 화면을 불러오지 못했습니다. 인터넷을 확인해 주세요.'); };
      document.head.appendChild(s);
    }
    return '<div class="card"><p>🔐 관리자 화면을 불러오는 중…</p></div>';
  };

  /* =================== EAT: 최신 여행 정보 받아 오기 =================== */
  // 가벼운 목록을 먼저 받고, 바뀐 여행만 내용을 받아 휴대폰에 보관. 보고 있는 여행이 바뀌었으면 다시 연다.
  let reloadPending = false;
  async function syncTrips() {
    if (!READY) return;
    try {
      const light = await sb('/rest/v1/trips?select=id,title,start_date,end_date,status,featured,updated_at&order=start_date.desc');
      if (!Array.isArray(light) || !light.length) return; // 아직 등록 전이면 기본 데이터 유지
      const cache = ls.get('eat-trips-v1', { list: [] });
      const old = new Map(L(cache.list).map(t => [t.id, t]));
      const need = light.filter(t => !old.has(t.id) || old.get(t.id).updated_at !== t.updated_at || !old.get(t.id).data).map(t => t.id);
      let full = [];
      if (need.length) full = await sb(`/rest/v1/trips?select=id,data&id=in.(${need.map(x => encodeURIComponent(x)).join(',')})`);
      const fm = new Map(L(full).map(t => [t.id, t.data]));
      const list = light.map(t => Object.assign({}, t, { data: fm.get(t.id) || (old.get(t.id) || {}).data || {} }));
      ls.set('eat-trips-v1', { at: Date.now(), list });
      EAT.list = list;
      if (EAT.preview) return;
      const row = list.find(t => t.id === T.id);
      // 시각만 다르고 내용이 같으면(처음 방문해 기본 데이터로 연 경우 등) 다시 열지 않음 → 첫 화면이 두 번 뜨지 않게
      const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v);
      let changed = !row || row.updated_at !== (EAT.current.updated_at || '');
      const bare = d => Object.assign({}, d || {}, { id: null, _status: null }); // 여행 코드 칸 유무 차이는 무시
      if (changed && row && canon(bare(row.data)) === canon(bare(EAT.current.data))) { changed = false; EAT.current.updated_at = row.updated_at; }
      if (changed) {
        if (isTyping()) { reloadPending = true; return; }
        toast('새 여행 정보를 적용합니다…', 1500); setTimeout(() => location.reload(), 700);
      } else if (cur === 'trips' || cur === 'more') render(false);
    } catch (e) { /* 오프라인: 보관한 목록 사용 */ }
  }
  function switchTrip(id) {
    try { localStorage.setItem('eat-trip', id); localStorage.removeItem('eat-preview'); } catch (e) { /* ignore */ }
    const u = new URL(location.href); u.searchParams.delete('trip'); u.hash = 'home'; location.replace(u.toString()); location.reload();
  }


  /* 설정 안 됨 화면 */
  const setupPage = () => `<div class="card accent"><h3>⚙️ 저장 서버(Supabase) 연결이 필요합니다</h3>
    <p>관리자가 <b>js/config.js</b>에 Supabase 주소와 키를 넣으면 기록 기능이 켜집니다.</p><p>일정 안내는 지금도 볼 수 있습니다.</p>
    <a class="btn" href="#home">일정 보기</a></div>`;

  /* =================== 사진 =================== */
  // 큰 카메라 사진도 메모리 적게: createImageBitmap(방향 보정) → 실패하면 <img>로
  async function resize(file, max = 1280, q = 0.75) {
    let src, w, h, close = () => {};
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
      w = src.width; h = src.height; close = () => src.close && src.close();
    } catch (e) {
      src = await new Promise((res, rej) => { const url = URL.createObjectURL(file); const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('읽기 실패')); }; img.src = url; });
      w = src.naturalWidth; h = src.naturalHeight;
    }
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height); close();
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
    c.width = c.height = 0; // 메모리 반납
    if (!blob) throw new Error('변환 실패');
    return blob;
  }
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  /* 전송 대기열 – 사진은 먼저 휴대폰(IndexedDB)에 보관하고, 인터넷이 되면 자동으로 올림.
     로밍·와이파이가 불안정해도 사진을 잃지 않음 */
  const QDB = { db: null,
    open() { if (this.db) return Promise.resolve(this.db); return new Promise((res, rej) => { if (!window.indexedDB) return rej(new Error('no idb'));
      const r = indexedDB.open('tm-photo-queue', 1); r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(this.db); }; r.onerror = () => rej(r.error); }); },
    async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('q', mode); const st = t.objectStore('q'); const out = fn(st); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); },
    put(v) { return this.tx('readwrite', st => st.put(v)); }, del(id) { return this.tx('readwrite', st => st.delete(id)); }, all() { return this.tx('readonly', st => st.getAll()); }
  };
  let PENDING = [];      // { id, org, day, blob, url, state: 'wait'|'send'|'fail', tries }
  let qRunning = false;
  const pendingHtml = orgId => { const ps = PENDING.filter(p => p.org === orgId); if (!ps.length) return '';
    return `<div class="photo-grid pending">${ps.map(p => `<div class="ph ph-pend ${p.state}"><img src="${p.url}" alt="">
      <div class="ph-badge">${p.state === 'send' ? '⏫ 올리는 중…' : p.state === 'fail' ? '⏸ 대기 · 인터넷 되면 자동 전송' : '⏳ 대기 중'}</div></div>`).join('')}</div>`; };
  const refreshPending = () => { if (/^#org\//.test(location.hash)) render(false); };
  async function fetchT(url, opt, ms) { const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms); try { return await fetch(url, Object.assign({}, opt, { signal: ac.signal })); } finally { clearTimeout(t); } }
  async function sendOne(p) {
    const path = `${T.id}/${p.org}/${p.id}.jpg`;
    const r = await fetchT(`${BASE}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: headers({ 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }), body: p.blob }, 90000);
    if (!r.ok) throw new Error(r.status + ' ' + (await r.text()).slice(0, 120));
    const rr = await fetchT(`${BASE}/rest/v1/photos`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=representation,resolution=ignore-duplicates' }),
      body: JSON.stringify({ id: p.id, trip: T.id, org: p.org, day: p.day, caption: '', path, author: myName() }) }, 30000);
    if (!rr.ok && rr.status !== 409) throw new Error(rr.status + ' ' + (await rr.text()).slice(0, 120));
    const rows = rr.status === 409 ? [] : JSON.parse((await rr.text()) || '[]');
    if (!PH.some(x => x.id === p.id)) PH.push(rows[0] || { id: p.id, trip: T.id, org: p.org, day: p.day, caption: '', path, author: myName() });
  }
  async function runQueue() {
    if (qRunning || !READY) return; qRunning = true;
    let ok = 0;
    try {
      for (const p of PENDING.slice()) {
        if (p.state === 'send') continue;
        p.state = 'send'; refreshPending();
        try { await sendOne(p); ok++; PENDING = PENDING.filter(x => x !== p); URL.revokeObjectURL(p.url); await QDB.del(p.id).catch(() => {}); }
        catch (e) { p.state = 'fail'; p.tries = (p.tries || 0) + 1; }
        refreshPending();
      }
    } finally { qRunning = false; }
    ls.set('tm2-photos-' + T.id, PH);
    if (ok) toast(PENDING.length ? `사진 ${ok}장 저장 · ${PENDING.length}장은 인터넷 되면 자동 전송` : `사진 ${ok}장 저장 완료`, 3500);
    else if (PENDING.length) toast(`사진 ${PENDING.length}장 대기 중 · 휴대폰에 보관됨, 인터넷 되면 자동 전송`, 3500);
    render(false);
  }
  async function upload(files, orgId) {
    const list = Array.from(files); let bad = 0; const o = orgById(orgId);
    for (let i = 0; i < list.length; i++) {
      toast(`사진 준비 중… ${i + 1}/${list.length}`, 60000);
      let blob; try { blob = await resize(list[i]); } catch (e) { bad++; continue; }
      const p = { id: uuid(), org: orgId, day: o.day, blob, url: URL.createObjectURL(blob), state: 'wait', tries: 0, at: Date.now() };
      PENDING.push(p); QDB.put({ id: p.id, org: p.org, day: p.day, blob, at: p.at }).catch(() => {});
    }
    if (bad) toast(`${bad}장은 열 수 없는 파일이라 건너뜀`, 3000);
    refreshPending(); runQueue();
  }
  // 앱을 다시 열었을 때 못 보낸 사진 이어서 전송
  QDB.all().then(items => { (items || []).forEach(it => { if (!PENDING.some(p => p.id === it.id)) PENDING.push({ id: it.id, org: it.org, day: it.day, blob: it.blob, url: URL.createObjectURL(it.blob), state: 'wait', tries: 0, at: it.at }); });
    if (PENDING.length) { refreshPending(); runQueue(); } }).catch(() => {});
  window.addEventListener('online', () => runQueue());
  setInterval(() => { if (PENDING.some(p => p.state !== 'send')) runQueue(); }, 30000);

  /* --- 🗣️ 중국어 회화 (인터넷 없이도 동작) --- */
  let cnQuery = '';
  const cnHit = (it, q) => !q || it.some(x => x.toLowerCase().includes(q));
  const cnNorm = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase(); // 병음 성조 무시
  pages.cn = () => {
    if (!L(T.phrases).length) return `<h2 class="ph2">🗣️ 현지 회화</h2><div class="card"><p class="muted">이 여행에는 등록된 회화가 없습니다.</p></div>`;
    const sets = L(T.phrases).map((set, si) => `<section class="card ph-set" id="cn-${set.id}"><h3>${set.ico} ${esc(set.t)}</h3><ul class="ph-list">${L(set.items).map((it, ii) => `<li class="ph-row" data-h="${esc(cnNorm(it.join(' ')))}">
          <button class="ph-main" data-act="cn-big" data-s="${si}" data-i="${ii}" aria-label="${esc(it[0])} 크게 보기">
            <span class="ph-ko">${esc(it[0])}</span><span class="ph-zh cn">${esc(it[1])}</span>
            <span class="ph-py">${esc(it[2])} · <b>${esc(it[3])}</b></span></button>
          <button class="ph-say" data-act="say" data-s="${si}" data-i="${ii}" aria-label="${esc(T.langName || '현지어')}로 듣기">🔊</button></li>`).join('')}</ul></section>`).join('');
    // 입력칸은 다시 그리지 않고 목록만 숨김/표시 → 한글 조합(ㅎ+ㅗ+ㅏ=화)이 끊기지 않음
    setTimeout(cnFilter, 0);
    return `<h2 class="ph2">🗣️ ${esc(T.langName || '현지어')} 회화</h2>
    <p class="muted">문장을 누르면 크게 띄워 보여 줄 수 있고, 🔊를 누르면 ${esc(T.langName || '현지어')}로 읽어 줍니다.</p>
    <input class="inp" id="cnq" type="search" placeholder="찾기 (예: 화장실, 계산, 사진)" value="${esc(cnQuery)}" autocomplete="off" enterkeyhint="search">
    <div class="org-jump ph-jump">${L(T.phrases).map(x => `<button class="btn small line" data-act="cn-jump" data-id="${x.id}">${x.ico} ${esc(x.t)}</button>`).join('')}</div>
    ${sets}
    <div class="card muted" id="cnEmpty" hidden>찾는 문장이 없습니다. 다른 말로 찾아 보세요.</div>
    <div id="cnExtra">${L(T.numbers).length ? `<section class="card"><h3>🔢 숫자 · 돈</h3><div class="ph-num">${L(T.numbers).map(n => `<div><b>${esc(n[0])}</b><span class="cn">${esc(n[1])}</span><small>${esc(n[3])}</small></div>`).join('')}</div></section>` : ''}
    ${L(T.cnTips).length ? `<section class="card"><h3>💡 알아두면 좋은 팁</h3>${L(T.cnTips).map(t => `<p><b>${esc(t[0])}</b><br>${esc(t[1])}</p>`).join('')}
    <p class="muted" style="font-size:.85rem">※ 한글 발음은 가까운 소리로 적은 것입니다. 🔊로 들어 보세요.</p></section>` : ''}</div>`;
  };
  function cnFilter() {
    const q = cnNorm(cnQuery.trim());
    let any = 0;
    $$('.ph-set', app).forEach(sec => {
      let n = 0;
      $$('.ph-row', sec).forEach(r => { const hit = !q || r.dataset.h.includes(q); r.hidden = !hit; if (hit) n++; });
      sec.hidden = !n; any += n;
    });
    const e = $('#cnEmpty'), x = $('#cnExtra'), j = $('.ph-jump', app);
    if (e) e.hidden = !!any; if (x) x.hidden = !!q; if (j) j.hidden = !!q;
  }
  // 휴대폰에 깔린 중국어 음성으로 읽기 (인터넷 불필요, 음성이 없으면 안내)
  function speakCn(text) {
    const sy = window.speechSynthesis;
    if (!sy || typeof SpeechSynthesisUtterance === 'undefined') { toast('이 휴대폰은 읽어주기를 지원하지 않아요. 화면을 보여 주세요'); return; }
    const LANG = T.speechLang || 'zh-CN', PRE = LANG.split('-')[0];
    const u = new SpeechSynthesisUtterance(text.replace(/·/g, '，'));
    u.lang = LANG; u.rate = 0.85;
    const vs = sy.getVoices(); const v = vs.find(x => x.lang.replace('_', '-').toLowerCase() === LANG.toLowerCase()) || vs.find(x => x.lang.toLowerCase().startsWith(PRE.toLowerCase()));
    if (v) u.voice = v; else if (vs.length) toast(`${T.langName || '현지어'} 음성이 없으면 소리가 다르게 나올 수 있어요`);
    sy.cancel(); sy.speak(u);
  }

  /* =================== 라우터 =================== */
  let cur = 'home';
  let lastRoute = '', lastHtml = '';
  function render(animate) {
    const route = location.hash.replace(/^#/, '') || 'home';
    const [page, param] = route.split('/');
    cur = pages[page] ? page : 'home';
    // 같은 화면을 다시 그릴 때는 펼친 카드·스크롤 위치를 그대로 유지
    const same = route === lastRoute;
    const openIdx = same ? $$('details', app).map((d, i) => d.open ? i : -1).filter(i => i >= 0) : [];
    const y = same ? window.scrollY : 0;
    const needDb = ['orgs', 'org', 'daily', 'report', 'admin'].includes(cur);
    const html = needDb && !READY ? setupPage() : pages[cur](param);
    // 같은 화면을 다시 그리는데 내용이 똑같으면 화면을 건드리지 않음 (불필요한 화면 재계산 생략 → 더 빠름)
    if (same && animate === false && cur !== 'admin' && html === lastHtml) return; // 사용자 동작(render())은 항상 다시 그림
    lastHtml = html;
    app.innerHTML = html;
    if (same) { const ds = $$('details', app); openIdx.forEach(i => { if (ds[i]) ds[i].open = true; }); window.scrollTo(0, y); }
    lastRoute = route;
    const navOf = { org: 'orgs', daily: 'report', report: 'report', trips: 'more', notices: 'more', gallery: 'more', check: 'more', admin: 'more' };
    $$('.bottom-nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === (navOf[cur] || cur)));
    growAll();
    if (cur === 'admin' && window.EATADMIN && READY) window.EATADMIN.after(param);
    if (animate) { app.classList.remove('page-in'); requestAnimationFrame(() => app.classList.add('page-in')); } // 강제 재계산 없이 애니메이션 재시작
  }
  function grow(t) { t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight + 4, 90) + 'px'; }
  function growAll() { // 읽기→쓰기를 한꺼번에 해서 화면 재계산을 최소화
    const ts = $$('textarea.inp', app);
    ts.forEach(t => { t.style.height = 'auto'; });
    const hs = ts.map(t => Math.max(t.scrollHeight + 4, 90));
    ts.forEach((t, i) => { t.style.height = hs[i] + 'px'; });
  }
  const refresh = () => pull().then(changed => { if (changed && !isTyping()) render(false); });
  // #report/day3 처럼 오면 결과보고서의 그 날 줄로 이동해 잠깐 강조
  function scrollAnchor() {
    const m = /^#report\/day(\d)$/.exec(location.hash); if (!m) return;
    const row = document.getElementById('rep-day' + m[1]); if (!row) return;
    row.scrollIntoView({ block: 'center' }); // 즉시 이동 (배경 새로고침이 와도 위치 유지)
    row.classList.remove('hl'); requestAnimationFrame(() => row.classList.add('hl'));
  }
  window.addEventListener('hashchange', () => { if (reloadPending) { location.reload(); return; } render(true); window.scrollTo(0, 0); scrollAnchor(); if (READY) { refresh(); if (cur === 'trips' || cur === 'more') syncTrips(); } });

  /* =================== 이벤트 =================== */
  app.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.key) {
      put(el.dataset.key, el.value); grow(el);
      const w = app.querySelector(`[data-w="${el.dataset.key}"]`); if (w) w.textContent = writerText(el.dataset.key); const q = el.closest('.qa-item'); if (q) q.classList.toggle('done', !!el.value.trim()); return; }
    if (el.dataset.photo) {
      const p = PH.find(x => x.id === el.dataset.photo); if (!p) return; p.caption = el.value;
      clearTimeout(p._t); p._t = setTimeout(() => sb(`/rest/v1/photos?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ caption: p.caption }) }).then(syncStatus).catch(() => toast('설명 저장 실패 – 인터넷을 확인해 주세요')), 700);
      return;
    }
    if (el.id === 'cnq') { cnQuery = el.value; cnFilter(); return; }
    if (el.id === 'cny') { const n = parseFloat(el.value.replace(/,/g, '')); $('#krwOut').textContent = isNaN(n) ? '' : '= ' + Math.round(n * (CUR ? +CUR.rate : 0)).toLocaleString('ko-KR') + '원'; }
  });
  app.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.check != null) { const c = ls.get(CK, {}); c[el.dataset.check] = el.checked; ls.set(CK, c); el.closest('.ck').classList.toggle('on', el.checked); const h = $('h2 small', app); if (h) h.textContent = `${Object.values(c).filter(Boolean).length}/${L(T.prep).length}`; }
    if (el.dataset.upload && el.files.length) { const fs = Array.from(el.files); el.value = ''; upload(fs, el.dataset.upload); }
  });
  document.addEventListener('click', async e => {
    const f = e.target.closest('.fs-btns button'); if (f) { setFs(f.dataset.fs, true); return; }
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act;
    if (a === 'go') { location.hash = el.dataset.to; return; }
    if (a === 'home') { // 로고·제목: 처음 화면(오늘 일정)으로
      e.preventDefault();
      if (location.hash === '#home' || location.hash === '') { render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else location.hash = 'home';
      return;
    }
    if (a === 'name') { openName(); return; }
    if (a === 'name-save') {
      const n = $('#nameInput').value.trim(); if (!n) { $('#nameInput').focus(); return; }
      try { localStorage.setItem('tm-name', n); } catch (e2) { /* ignore */ }
      $('#nameModal').classList.remove('on'); showWho(); return;
    }
    if (a === 'taxi') {
      e.preventDefault();
      let cn, addr, ph, ko;
      if (el.dataset.kind === 'hotel') { const h = T.hotels[+el.dataset.i]; cn = h.cn; addr = h.cnAddr; ph = h.tel; ko = h.ko; }
      else { const o = orgById(el.dataset.id); cn = o.cn; ko = o.name; }
      $('#taxi').innerHTML = `<div class="hint">기사님께 보여주세요${T.taxiPhrase ? `<br><span class="cn">${esc(T.taxiPhrase)}</span>` : ''}</div><div class="cn-big cn">${esc(cn)}</div>${addr ? `<div class="cn-addr cn">${esc(addr)}</div>` : ''}${ph ? `<a class="big" href="tel:${tel(ph)}">☎ ${esc(ph)}</a>` : ''}<div class="muted" style="margin:12px 0 24px">${esc(ko)}</div><button class="btn" data-act="taxi-close" style="min-width:60%">닫기</button>`;
      $('#taxi').classList.add('on'); return;
    }
    if (a === 'say') { const it = L(T.phrases)[+el.dataset.s].items[+el.dataset.i]; speakCn(it[1]); return; }
    if (a === 'cn-jump') { const sec = document.getElementById('cn-' + el.dataset.id); if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (a === 'cn-big') {
      const it = L(T.phrases)[+el.dataset.s].items[+el.dataset.i];
      $('#taxi').innerHTML = `<div class="hint">${esc(it[0])}</div><div class="cn-big cn">${esc(it[1])}</div><div class="cn-addr">${esc(it[2])}<br><b>${esc(it[3])}</b></div><div class="btn-row" style="justify-content:center"><button class="btn orange" data-act="say" data-s="${el.dataset.s}" data-i="${el.dataset.i}">🔊 듣기</button><button class="btn" data-act="taxi-close">닫기</button></div>`;
      $('#taxi').classList.add('on'); return;
    }
    if (a === 'trip') { switchTrip(el.dataset.id); return; }
    if (a === 'end-preview') { try { localStorage.removeItem('eat-preview'); localStorage.removeItem('eat-trip'); } catch (e2) { /* ignore */ } location.hash = 'admin'; location.reload(); return; }
    if (a === 'taxi-close') { $('#taxi').classList.remove('on'); return; }
    if (a === 'view') { $('#viewer img').src = el.src; $('#viewer').classList.add('on'); return; }
    if (a === 'q-add') {
      const t = $('#newq'); const q = t.value.trim(); if (!q) { t.focus(); return; }
      put(`qx:${el.dataset.org}:${Date.now().toString(36)}`, q); await push(); render(); toast('질문을 추가했습니다'); return;
    }
    if (a === 'q-edit' || a === 'q-cancel') { // 질문 수정 칸 열기/닫기
      const item = el.closest('.qa-item'); const ed = $('.q-editor', item); const open = a === 'q-edit';
      ed.hidden = !open; $('.q-row', item).hidden = open;
      if (open) { const t = $('textarea', ed); grow(t); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
      else { $('textarea', ed).value = $('.q-text', item).textContent; }
      return;
    }
    if (a === 'q-save') {
      const t = $('textarea', el.closest('.q-editor')); const q = t.value.trim();
      if (!q) { toast('질문 내용을 입력해 주세요'); t.focus(); return; }
      put(el.dataset.key, q); await push(); render(); toast('질문을 수정했습니다'); return;
    }
    if (a === 'q-restore') { put(el.dataset.key, ''); await push(); render(); toast('원래 질문으로 되돌렸습니다'); return; }
    if (a === 'q-del') { if (!confirm('이 질문을 삭제할까요?')) return; put(el.dataset.key, ''); await push(); render(); return; }
    if (a === 'ph-del') {
      if (!confirm('이 사진을 삭제할까요?')) return;
      const p = PH.find(x => x.id === el.dataset.id); if (!p) return;
      try {
        await fetch(`${BASE}/storage/v1/object/${BUCKET}/${p.path}`, { method: 'DELETE', headers: headers() });
        await sb(`/rest/v1/photos?id=eq.${p.id}`, { method: 'DELETE' });
        PH = PH.filter(x => x.id !== p.id); ls.set('tm2-photos-' + T.id, PH); render();
      } catch (e2) { toast('삭제 실패 – 인터넷을 확인해 주세요'); }
      return;
    }
    if (a === 'print') { await push(); window.print(); return; }
    if (a === 'hwpx') { // 공문서 형식 한글 파일 만들기
      await push();
      try {
        if (!window.HWPX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'js/hwpx.js?v=' + (window.EAT_V || '1'); s.onload = res; s.onerror = rej; document.head.appendChild(s); }); // 필요할 때만 불러옴
        if (!HEADER) HEADER = await (await fetch('hwpx/header.xml?v=38')).text();
        const r = reportModel();
        const bytes = window.HWPX.build(r.model, HEADER, { title: r.title, creator: myName() || T.org });
        const aEl = document.createElement('a');
        aEl.href = URL.createObjectURL(new Blob([bytes], { type: 'application/hwp+zip' }));
        aEl.download = r.title.replace(/[\\/:*?"<>|]/g, '') + '.hwpx'; document.body.appendChild(aEl); aEl.click(); aEl.remove();
        setTimeout(() => URL.revokeObjectURL(aEl.href), 4000);
        toast('한글 파일을 만들었습니다');
      } catch (e2) { toast('한글 파일 만들기 실패 – 인터넷 연결을 확인해 주세요'); }
      return;
    }
  });
  $('#viewer').addEventListener('click', () => $('#viewer').classList.remove('on'));

  function setFs(n, save) {
    document.documentElement.dataset.fs = n;
    if (save) { try { localStorage.setItem('tm-fs-v2', n); } catch (e) { /* ignore */ } } // 직접 고른 크기만 기억
    $$('.fs-btns button').forEach(b => b.classList.toggle('on', b.dataset.fs === String(n)));
  }
  function showWho() { $('#who').textContent = myName() ? `✏️ ${myName()}` : '✏️ 기록자 이름 설정'; }
  function openName() { $('#nameInput').value = myName(); $('#nameModal').classList.add('on'); setTimeout(() => $('#nameInput').focus(), 50); }

  /* =================== 한국·중국 시계 (기기 시간대와 무관하게 정확) =================== */
  const clkFmt = tz => { try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); } catch (e) { return null; } };
  const LOCAL_TZ = T.tz && T.tz.zone && T.tz.zone !== 'Asia/Seoul' ? T.tz.zone : null;
  const fKR = clkFmt('Asia/Seoul'), fCN = LOCAL_TZ ? clkFmt(LOCAL_TZ) : null;
  { const c = $('.clk.cn'); if (c) { if (!LOCAL_TZ) c.hidden = true; else $('.lb', c).textContent = (T.tz.name || '현지').slice(0, 4); } }
  function clockParts(f, offsetH) {
    if (f) return f.format(new Date()).split(':');
    const d = new Date(Date.now() + (offsetH * 60 + new Date().getTimezoneOffset()) * 60000);
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad);
  }
  // 시계 숫자만 글자로 바꿔 끼움 (매초 HTML을 새로 만들지 않아 가벼움)
  const CLK = [['#clkKR', fKR, 9]].concat(LOCAL_TZ ? [['#clkCN', fCN, 8]] : []).map(([sel, f, off]) => {
    const el = $(sel); if (!el) return null;
    el.textContent = ''; const hm = document.createTextNode(''); const s = document.createElement('small');
    el.append(hm, s); return { f, off, hm, s, lastHm: '' };
  }).filter(Boolean);
  function tick() {
    if (document.hidden) return; // 화면이 꺼져 있으면 쉬기 (배터리 절약)
    CLK.forEach(c => { const [h, m, sec] = clockParts(c.f, c.off); const hmT = h + ':' + m; if (hmT !== c.lastHm) { c.hm.data = hmT; c.lastHm = hmT; } c.s.textContent = ':' + sec; });
  }
  tick(); setInterval(tick, 1000);
  document.addEventListener('visibilitychange', tick);

  // 관리자 화면(js/admin.js)에서 쓰는 공용 도구
  window.EATAPP = { sb, headers, BASE, CFG, READY, esc, nl2br, toast, render: () => render(false), uuid, resize, ls, L, ymdS, mdS, switchTrip, myName,
    get T() { return T; }, get EAT() { return EAT; } };

  /* =================== 시작 =================== */
  setFs(document.documentElement.dataset.fs || '1'); // 기본: 가장 작은 글씨
  { const hl = $('.home-link'); if (hl) hl.innerHTML = `<b>${esc(T.short || T.title)}</b><small class="eat-tag">EAT · 교육 출장</small>`; document.title = `EAT · ${T.short || T.title}`;
    const cnTab = $('.bottom-nav a[data-nav="cn"]'); if (cnTab) { if (!PHRASE_N()) cnTab.hidden = true; else cnTab.lastChild.textContent = (T.langName || '회화').slice(0, 4); } }
  showWho(); syncStatus(); render(true); scrollAnchor();
  if (READY) { refresh().then(() => push()); syncTrips(); if (!myName() && !/^#admin/.test(location.hash)) openName(); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
