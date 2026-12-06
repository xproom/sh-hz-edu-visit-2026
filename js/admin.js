/* EAT 관리자 – 여행 등록·편집·공개 (관리자 메뉴를 열 때만 불러옴)
   로그인: Supabase 인증(이메일·비밀번호). 비밀번호는 이 사이트에 저장하지 않고, 접속 표(token)만 이 창에 잠시 보관.
   권한: Supabase의 admins 표에 등록된 계정만 여행을 저장·공개할 수 있음(서버가 막음). */
(function () {
  'use strict';
  const A = window.EATAPP;
  const { esc, toast, BASE, CFG, L } = A;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const SKEY = 'eat-admin-session';
  const ASSET = 'trip-assets';

  let S = null; try { S = JSON.parse(sessionStorage.getItem(SKEY) || 'null'); } catch (e) { S = null; }
  let TRIPS = null, IS_ADMIN = null;
  let ED = null, EDID = null, IS_NEW = false, DIRTY = false;

  /* ---------------- 로그인 ---------------- */
  async function authCall(grant, body) {
    const r = await fetch(`${BASE}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: CFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || ('로그인 실패 ' + r.status));
    S = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600), email: (j.user && j.user.email) || '' };
    try { sessionStorage.setItem(SKEY, JSON.stringify(S)); } catch (e) { /* ignore */ }
  }
  async function token() {
    if (!S) return null;
    if (S.expires_at - Date.now() / 1000 < 90) {
      try { await authCall('refresh_token', { refresh_token: S.refresh_token }); } catch (e) { logout(); throw new Error('로그인이 만료되었습니다. 다시 로그인해 주세요.'); }
    }
    return S.access_token;
  }
  function logout() { S = null; TRIPS = null; IS_ADMIN = null; try { sessionStorage.removeItem(SKEY); } catch (e) { /* ignore */ } }
  async function api(path, opt = {}) {
    const tk = await token();
    const h = Object.assign({ apikey: CFG.key, Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json' }, opt.headers || {});
    const r = await fetch(BASE + path, Object.assign({}, opt, { headers: h }));
    const t = await r.text();
    if (!r.ok) { let m = t; try { m = JSON.parse(t).message || t; } catch (e) { /* ignore */ } throw new Error(r.status + ' ' + String(m).slice(0, 160)); }
    return t ? JSON.parse(t) : null;
  }

  /* ---------------- 입력 양식 정의 ---------------- */
  const ZONES = [['Asia/Seoul', '한국'], ['Asia/Shanghai', '중국'], ['Asia/Hong_Kong', '홍콩'], ['Asia/Taipei', '대만'], ['Asia/Tokyo', '일본'], ['Asia/Singapore', '싱가포르'], ['Asia/Ho_Chi_Minh', '베트남'], ['Asia/Bangkok', '태국'], ['Asia/Manila', '필리핀'], ['Asia/Jakarta', '인도네시아'], ['Asia/Kuala_Lumpur', '말레이시아'], ['Asia/Kolkata', '인도'], ['Asia/Ulaanbaatar', '몽골'], ['Europe/London', '영국'], ['Europe/Paris', '프랑스'], ['Europe/Berlin', '독일'], ['Europe/Helsinki', '핀란드'], ['Europe/Stockholm', '스웨덴'], ['America/New_York', '미국 동부'], ['America/Chicago', '미국 중부'], ['America/Los_Angeles', '미국 서부'], ['America/Toronto', '캐나다 동부'], ['Australia/Sydney', '호주 동부'], ['Pacific/Auckland', '뉴질랜드']];
  const LANGS = [['zh-CN', '중국어(간체)'], ['zh-TW', '중국어(번체·대만)'], ['zh-HK', '광둥어(홍콩)'], ['ja-JP', '일본어'], ['en-US', '영어(미국)'], ['en-GB', '영어(영국)'], ['vi-VN', '베트남어'], ['th-TH', '태국어'], ['id-ID', '인도네시아어'], ['ms-MY', '말레이어'], ['fil-PH', '필리핀어'], ['fr-FR', '프랑스어'], ['de-DE', '독일어'], ['es-ES', '스페인어'], ['fi-FI', '핀란드어'], ['sv-SE', '스웨덴어'], ['ko-KR', '한국어']];
  const F = (key, label, type = 'text', o = {}) => Object.assign({ key, label, type }, o);
  const hotelOpts = ed => [['', '(숙박 없음·귀국)']].concat(L(ed.hotels).map((h, i) => [String(i), `${i + 1}. ${h.ko || h.name || '숙소'}`]));
  const orgOpts = ed => [['', '(기관 방문 아님)']].concat(L(ed.orgs).map(o => [o.id, `${o.name || '기관'}`]));
  const SCHEMA = [
    { title: '기본 정보', ico: '📌', fields: [
      F('title', '여행 이름', 'text', { ph: '예: 2027 싱가포르 AI 교육 탐방', req: 1 }), F('short', '짧은 이름 (상단·목록에 표시)', 'text', { ph: '예: 싱가포르' }),
      F('subtitle', '부제'), F('org', '주관 부서'), F('region', '방문 국가·지역', 'text', { ph: '예: 싱가포르' }),
      F('start', '시작일', 'date', { req: 1 }), F('end', '종료일', 'date', { req: 1 }),
      F('nights', '기간 표기', 'text', { ph: '예: 3박 5일' }), F('party', '출장 인원', 'text', { ph: '예: 교육감 등 5명' }),
      F('purpose', '출장 목적', 'lines')] },
    { title: '현지 설정 (시계·환율·택시)', ico: '🌐', fields: [
      F('tz', '현지 시간 (상단 시계)', 'group', { fields: [F('name', '나라 이름 (시계에 표시, 4자 이내)', 'text', { ph: '예: 싱가포르' }), F('zone', '시간대', 'select', { options: ZONES }), F('diff', '시차 안내', 'text', { ph: '예: 한국보다 1시간 느림' })] }),
      F('currency', '화폐 (환율 계산기)', 'group', { fields: [F('name', '화폐 이름', 'text', { ph: '예: 싱가포르달러' }), F('code', '통화 코드', 'text', { ph: 'SGD' }), F('rate', '1단위 = 몇 원', 'number'), F('asOf', '환율 기준일', 'text', { ph: '예: 2027.3.2.' })] }),
      F('taxiPhrase', '택시 기사에게 보여줄 현지어 문장', 'text', { ph: '예: Please take me here.' })] },
    { title: '출입국 · 집결 · 차량', ico: '✈️', fields: [
      F('meet', '집결', 'group', { fields: [F('time', '집결 시각', 'text', { ph: '07:30' }), F('place', '집결 장소')] }),
      F('flights', '항공편', 'list', { add: '항공편', it: x => `${x.type || ''} ${x.date || ''} ${x.from || ''}→${x.to || ''}`, item: [
        F('type', '구분', 'select', { options: [['출국', '출국'], ['귀국', '귀국'], ['국내선', '국내선'], ['기타', '기타']] }), F('date', '날짜 표기', 'text', { ph: '예: 3.2.(화)' }), F('airline', '항공사'), F('no', '편명', 'text', { ph: '예: MU5044' }),
        F('from', '출발지'), F('dep', '출발 시각'), F('to', '도착지'), F('arr', '도착 시각')] }),
      F('vehicle', '차량', 'group', { fields: [F('title', '차량 안내'), F('lines', '세부 안내', 'lines')] })] },
    { title: '숙소', ico: '🏨', fields: [
      F('hotels', '숙소', 'list', { add: '숙소', it: x => `${x.city || ''} ${x.ko || x.name || ''}`, item: [
        F('city', '도시'), F('nights', '숙박 기간', 'text', { ph: '예: 3.2.(화) ~ 3.4.(목) · 2박' }), F('name', '호텔 이름 (영문)'), F('ko', '호텔 이름 (한글)'),
        F('cn', '호텔 이름 (현지어, 택시용)'), F('addr', '주소'), F('cnAddr', '주소 (현지어, 택시용)'), F('tel', '전화번호')] })] },
    { title: '방문 기관', ico: '🏫', fields: [
      F('orgs', '방문 기관', 'list', { add: '기관', it: x => x.name || '새 기관', item: [
        F('name', '기관 이름 (한글)', 'text', { req: 1 }), F('en', '영문 이름'), F('cn', '현지어 이름 (택시용)'), F('city', '도시'),
        F('day', '방문 일차', 'number', { ph: '예: 2' }), F('time', '방문 일시 표기', 'text', { ph: '예: 3.3.(수) 10:00~12:00' }),
        F('img', '대표 사진', 'image'), F('desc', '기관 소개', 'lines'), F('q', '준비 질문', 'lines')] })] },
    { title: '일정', ico: '🗓️', tools: '<button class="btn small line" data-adm="gen-days">📅 시작일~종료일로 일자 자동 만들기</button>', fields: [
      F('days', '일자', 'list', { add: '일자', it: (x, i) => `${i + 1}일차 ${x.date || ''} ${x.city || ''}`, item: [
        F('date', '날짜', 'date'), F('city', '도시·지역'), F('hotel', '이 날 숙소', 'select', { options: hotelOpts }),
        F('items', '일정 항목', 'list', { add: '일정', it: x => `${x.t || ''} ${x.what || ''}`, item: [
          F('t', '시간', 'text', { ph: '09:30~11:00' }), F('what', '내용'), F('note', '비고'), F('org', '연결된 방문 기관', 'select', { options: orgOpts }), F('culture', '문화체험', 'bool')] })] })] },
    { title: '문화체험', ico: '🏮', fields: [
      F('culture', '문화체험', 'list', { add: '문화체험', it: x => x.name || '', item: [F('name', '이름'), F('city', '도시'), F('when', '일시'), F('img', '사진', 'image'), F('desc', '설명', 'textarea')] })] },
    { title: '업무분장', ico: '👥', fields: [
      F('members', '업무분장', 'list', { add: '역할', it: x => `${x.role || ''} ${x.name || ''}`, item: [F('role', '역할'), F('name', '담당자'), F('duty', '맡은 일', 'lines')] })] },
    { title: '참고 정보 (국가·날씨·교육)', ico: '📚', fields: [
      F('country', '국가·지역 정보', 'list', { add: '항목', it: x => x.k || '', item: [F('k', '항목'), F('v', '내용', 'textarea')] }),
      F('weather', '날씨', 'list', { add: '도시', it: x => x.city || '', item: [F('city', '도시'), F('low', '평균 최저(°)', 'number'), F('high', '평균 최고(°)', 'number'), F('rain', '강수')] }),
      F('edu', '교육 정보', 'group', { fields: [
        F('trends', '교육 동향', 'list', { add: '동향', it: x => x.t || '', item: [F('t', '제목'), F('d', '내용', 'textarea')] }),
        F('pisa', '국제 비교·참고', 'textarea')] })] },
    { title: '비상연락 · 준비물 · 현지 회화', ico: '🆘', fields: [
      F('emergency', '비상 연락처', 'list', { add: '연락처', it: x => `${x.k || ''} ${x.v || ''}`, item: [F('k', '이름'), F('v', '전화번호')] }),
      F('prep', '준비물', 'lines'),
      F('langName', '회화 언어 이름 (하단 탭에 표시)', 'text', { ph: '예: 중국어, 일본어, 영어' }),
      F('speechLang', '🔊 읽어주기 언어', 'select', { options: LANGS }),
      F('phrases', '회화 묶음', 'list', { add: '묶음', it: x => `${x.ico || ''} ${x.t || ''} (${L(x.items).length}문장)`, item: [
        F('ico', '아이콘 (이모지 1개)', 'text', { ph: '👋' }), F('t', '묶음 이름', 'text', { ph: '예: 기본 인사' }),
        F('items', '문장 — 한 줄에: 뜻 | 현지어 | 로마자 발음 | 한글 발음', 'rows', { cols: 4 })] }),
      F('numbers', '숫자·돈 — 한 줄에: 뜻 | 현지어 | 로마자 | 한글 발음', 'rows', { cols: 4 }),
      F('cnTips', '알아두면 좋은 팁 — 한 줄에: 제목 | 내용', 'rows', { cols: 2 })] },
    { title: '공지사항', ico: '📢', fields: [
      F('notices', '공지', 'list', { add: '공지', it: x => `${x.pin ? '📌 ' : ''}${(x.text || '').slice(0, 24)}`, item: [F('date', '날짜', 'date'), F('text', '내용', 'textarea'), F('pin', '맨 위에 고정', 'bool')] })] }
  ];
  const BLANK = () => ({ title: '', short: '', subtitle: '', org: (A.T && A.T.org) || '', region: '', start: '', end: '', nights: '', party: '', purpose: [],
    tz: { name: '', zone: 'Asia/Seoul', diff: '' }, currency: { name: '', code: '', rate: '', asOf: '' }, taxiPhrase: '',
    meet: { time: '', place: '' }, flights: [], vehicle: { title: '', lines: [] }, hotels: [], days: [], orgs: [], culture: [],
    members: [], country: [], weather: [], edu: { trends: [], pisa: '' }, emergency: [], prep: [], langName: '', speechLang: 'zh-CN', phrases: [], numbers: [], cnTips: [], notices: [] });

  /* ---------------- 경로 도우미 ---------------- */
  const parts = path => path.split('.').map(k => (/^\d+$/.test(k) ? +k : k));
  function getP(o, path) { return parts(path).reduce((a, k) => (a == null ? undefined : a[k]), o); }
  function setP(o, path, val) {
    const ks = parts(path); let a = o;
    ks.slice(0, -1).forEach((k, i) => { if (a[k] == null || typeof a[k] !== 'object') a[k] = typeof ks[i + 1] === 'number' ? [] : {}; a = a[k]; });
    a[ks[ks.length - 1]] = val;
  }
  function fieldAt(path) { // "days.0.items" → 그 칸의 정의
    const ks = parts(path).filter(k => typeof k !== 'number');
    let list = SCHEMA.flatMap(s => s.fields), f = null;
    for (const k of ks) { f = list.find(x => x.key === k); if (!f) return null; list = f.item || f.fields || []; }
    return f;
  }
  function blankItem(f) {
    const o = {};
    (f.item || []).forEach(s => { o[s.key] = s.type === 'list' || s.type === 'lines' ? [] : s.type === 'group' ? {} : s.type === 'bool' ? false : ''; });
    return o;
  }

  /* ---------------- 양식 그리기 ---------------- */
  const opts = (f) => (typeof f.options === 'function' ? f.options(ED) : f.options);
  function fieldHtml(f, path) {
    const val = getP(ED, path); const id = 'f_' + path.replace(/\W/g, '_');
    const lab = `${esc(f.label)}${f.req ? ' <b class="req">*</b>' : ''}`;
    switch (f.type) {
      case 'group': {
        if (!val || typeof val !== 'object') setP(ED, path, {});
        return `<fieldset class="adm-group"><legend>${esc(f.label)}</legend>${f.fields.map(s => fieldHtml(s, `${path}.${s.key}`)).join('')}</fieldset>`;
      }
      case 'list': {
        const arr = L(val); if (!Array.isArray(val)) setP(ED, path, arr);
        return `<div class="adm-list"><div class="adm-list-h">${esc(f.label)} <small>${arr.length}개</small></div>
          ${arr.map((it, i) => `<details class="adm-item" data-k="${path}.${i}"><summary><span>${i + 1}. ${esc((f.it ? f.it(it || {}, i) : '').trim() || f.add || '항목')}</span>
            <span class="adm-ctl"><button data-adm="up" data-path="${path}" data-i="${i}" aria-label="위로">↑</button><button data-adm="down" data-path="${path}" data-i="${i}" aria-label="아래로">↓</button><button data-adm="dup" data-path="${path}" data-i="${i}" aria-label="복사">⧉</button><button data-adm="del" data-path="${path}" data-i="${i}" class="del" aria-label="삭제">✕</button></span></summary>
            <div class="adm-item-b">${f.item.map(s => fieldHtml(s, `${path}.${i}.${s.key}`)).join('')}</div></details>`).join('')}
          <button class="btn small line adm-add" data-adm="add" data-path="${path}">＋ ${esc(f.add || '항목')} 추가</button></div>`;
      }
      case 'lines':
        return `<label class="f" for="${id}">${lab} <small>(한 줄에 하나)</small><textarea class="inp" id="${id}" rows="${Math.max(2, Math.min(8, L(val).length + 1))}" data-p="${path}" data-t="lines">${esc(L(val).join('\n'))}</textarea></label>`;
      case 'rows': // [[a,b,c],...] <-> 한 줄에 "a | b | c"
        return `<label class="f" for="${id}">${lab}<textarea class="inp rows-inp" id="${id}" rows="${Math.max(3, Math.min(14, L(val).length + 1))}" data-p="${path}" data-t="rows" placeholder="${f.cols === 2 ? '제목 | 내용' : '안녕하세요 | 你好 | nǐ hǎo | 니 하오'}">${esc(L(val).map(r => L(r).join(' | ')).join('\n'))}</textarea></label>`;
      case 'textarea':
        return `<label class="f" for="${id}">${lab}<textarea class="inp" id="${id}" rows="3" data-p="${path}">${esc(val || '')}</textarea></label>`;
      case 'bool':
        return `<label class="adm-bool"><input type="checkbox" data-p="${path}" data-t="bool" ${val ? 'checked' : ''}> ${esc(f.label)}</label>`;
      case 'select': {
        const o = opts(f); const cur = val == null ? '' : String(val);
        return `<label class="f" for="${id}">${lab}<select class="inp" id="${id}" data-p="${path}" data-t="select">${o.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
      }
      case 'image':
        return `<div class="f"><span>${lab}</span><div class="adm-img">${val ? `<img src="${esc(val)}" alt="">` : '<span class="muted">사진 없음</span>'}
          <div><input class="inp" data-p="${path}" value="${esc(val || '')}" placeholder="사진 주소(URL) 또는 오른쪽 버튼으로 올리기">
          <label class="btn small line">📷 사진 올리기<input type="file" accept="image/*" hidden data-upimg="${path}"></label></div></div></div>`;
      default:
        return `<label class="f" for="${id}">${lab}<input class="inp" id="${id}" type="${f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}" ${f.type === 'number' ? 'step="any" inputmode="decimal"' : ''} data-p="${path}" data-t="${f.type}" value="${esc(val == null ? '' : val)}" placeholder="${esc(f.ph || '')}"></label>`;
    }
  }
  function editorHtml() {
    const idEditable = IS_NEW;
    return `<a class="back" href="#admin" data-adm="leave">‹ 여행 목록</a>
      <h2 class="ph2">${IS_NEW ? '＋ 새 여행 만들기' : '✏️ 여행 편집'}</h2>
      <div class="card"><label class="f">여행 코드 <small>(영문 소문자·숫자·-, 주소와 기록 구분에 쓰임${idEditable ? '' : ' · 바꿀 수 없음'})</small>
        <input class="inp" id="adm-id" value="${esc(EDID || '')}" ${idEditable ? '' : 'readonly'} placeholder="예: sg2027" pattern="[a-z0-9-]+"></label>
        <p class="muted" style="font-size:.82rem;margin-top:8px">빈칸인 항목은 사이트에서 자동으로 숨겨집니다. 입력 중인 내용은 [저장]을 눌러야 서버에 반영됩니다.</p></div>
      ${SCHEMA.map((sec, si) => `<details class="card adm-sec" data-k="sec${si}" ${si === 0 ? 'open' : ''}><summary><span class="f-ico c${(si % 5) + 1}">${sec.ico}</span><b>${esc(sec.title)}</b></summary>
        <div class="adm-sec-b">${sec.tools || ''}${sec.fields.map(f => fieldHtml(f, f.key)).join('')}</div></details>`).join('')}
      <div class="adm-bar"><button class="btn" data-adm="save">💾 저장</button><button class="btn orange" data-adm="save-pub">🚀 저장하고 공개</button>
        <button class="btn line" data-adm="preview">👀 미리보기</button><button class="btn line" data-adm="export">⬇ JSON</button></div>`;
  }
  function rerenderEditor() {
    const box = $('#adm'); if (!box) return;
    const open = new Set($$('details[open]', box).map(d => d.dataset.k)); const y = window.scrollY;
    box.innerHTML = editorHtml();
    $$('details', box).forEach(d => { d.open = open.has(d.dataset.k); });
    window.scrollTo(0, y);
  }

  /* ---------------- 저장 전 정리·검사 ---------------- */
  const WD = '일월화수목금토';
  const mdLabel = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return ''; const d = new Date(+m[1], m[2] - 1, +m[3]); return `${d.getMonth() + 1}.${d.getDate()}.(${WD[d.getDay()]})`; };
  const rid = () => Math.random().toString(36).slice(2, 7);
  function normalize(src) {
    const d = JSON.parse(JSON.stringify(src));
    const strs = a => L(a).map(x => String(x || '').trim()).filter(Boolean);
    d.purpose = strs(d.purpose); d.prep = strs(d.prep);
    if (d.vehicle) d.vehicle.lines = strs(d.vehicle.lines);
    const used = new Set();
    d.orgs = L(d.orgs).filter(o => (o.name || '').trim()).map((o, i) => {
      if (!o.id || used.has(o.id)) o.id = 'o' + rid(); used.add(o.id);
      return Object.assign(o, { no: i + 1, day: o.day === '' || o.day == null ? null : +o.day, desc: strs(o.desc), q: strs(o.q) });
    });
    d.days = L(d.days).map((x, i) => Object.assign(x, {
      n: i + 1, label: mdLabel(x.date) || x.label || `${i + 1}일차`, hotel: x.hotel === '' || x.hotel == null ? null : +x.hotel,
      items: L(x.items).filter(it => (it.what || it.t || '').trim()).map(it => { const o = Object.assign({}, it); if (!o.org) delete o.org; if (!o.culture) delete o.culture; if (!o.note) delete o.note; return o; })
    }));
    if (!d.start && d.days[0]) d.start = d.days[0].date; if (!d.end && d.days.length) d.end = d.days[d.days.length - 1].date;
    if (d.currency) { d.currency.rate = d.currency.rate === '' ? '' : +d.currency.rate; if (!d.currency.name) delete d.currency; }
    if (d.tz && (!d.tz.zone || d.tz.zone === 'Asia/Seoul') && !d.tz.diff) delete d.tz;
    d.members = L(d.members).filter(m => (m.role || m.name || '').trim()).map(m => Object.assign(m, { duty: strs(m.duty) }));
    ['flights', 'hotels', 'culture', 'country', 'weather', 'emergency'].forEach(k => { d[k] = L(d[k]).filter(x => Object.values(x || {}).some(v => String(v || '').trim())); });
    d.notices = L(d.notices).filter(n => (n.text || '').trim());
    const rows = a => L(a).map(r => L(r).map(x => String(x || '').trim())).filter(r => r.some(Boolean));
    d.phrases = L(d.phrases).filter(x => (x.t || '').trim() || L(x.items).length).map(x => Object.assign(x, { id: x.id || 's' + rid(), ico: x.ico || '💬', items: rows(x.items) }));
    d.numbers = rows(d.numbers); d.cnTips = rows(d.cnTips);
    if (!d.short) d.short = d.region || d.title;
    return d;
  }
  function validate(id, d) {
    const errs = [];
    if (!/^[a-z0-9-]{2,40}$/.test(id || '')) errs.push('여행 코드는 영문 소문자·숫자·-로 2~40자');
    if (!(d.title || '').trim()) errs.push('여행 이름');
    if (!d.start || !d.end) errs.push('시작일·종료일 (또는 일정의 날짜)');
    if (d.start && d.end && d.start > d.end) errs.push('종료일이 시작일보다 빠름');
    L(d.days).forEach((x, i) => { if (x.hotel != null && !L(d.hotels)[x.hotel]) errs.push(`${i + 1}일차 숙소 선택`); });
    return errs;
  }

  /* ---------------- 화면 ---------------- */
  function loginHtml(msg) {
    return `<a class="back" href="#more">‹ 더보기</a><h2 class="ph2">🔐 관리자 로그인</h2>
      <div class="card adm-login"><p class="muted">관리자로 등록된 계정만 여행을 등록·수정할 수 있습니다. 비밀번호는 Supabase가 확인하며 이 사이트에 저장되지 않습니다.</p>
        ${msg ? `<p class="adm-err">${esc(msg)}</p>` : ''}
        <label class="f">이메일<input class="inp" id="adm-email" type="email" autocomplete="username" inputmode="email"></label>
        <label class="f">비밀번호<input class="inp" id="adm-pw" type="password" autocomplete="current-password"></label>
        <button class="btn" style="width:100%;margin-top:14px" data-adm="login">로그인</button></div>`;
  }
  /* ---------------- 계획서 PDF → AI 초안 ---------------- */
  const AIKEY = 'eat-ai-key';
  let PDF_OPEN = false, PDF_BUSY = false;
  const aiKeyGet = () => { try { return localStorage.getItem(AIKEY) || sessionStorage.getItem(AIKEY) || ''; } catch (e) { return ''; } };
  function aiKeySet(k, remember) {
    try { localStorage.removeItem(AIKEY); sessionStorage.removeItem(AIKEY); if (k) (remember ? localStorage : sessionStorage).setItem(AIKEY, k); } catch (e) { /* ignore */ }
  }
  function pdfBoxHtml() {
    if (!PDF_OPEN) return '';
    const has = !!aiKeyGet(); let kept = false; try { kept = !!localStorage.getItem(AIKEY); } catch (e) { /* ignore */ }
    return `<div class="adm-pdf" id="adm-pdf">
      <b>📄 계획서 PDF로 새 여행 만들기</b>
      <p class="muted">출장 계획서(일정·방문 기관·숙소·항공이 담긴 PDF)를 올리면 Claude AI가 읽고 새 여행 <b>초안</b>을 채웁니다. 결과는 바로 저장되지 않으니 편집 화면에서 확인·수정한 뒤 저장하세요. 글자가 그림으로 된 PDF도 읽습니다.</p>
      ${has ? `<p class="adm-ok">🔑 AI 열쇠가 ${kept ? '이 기기에 저장되어' : '이 창에 입력되어'} 있습니다. <button class="link-btn" data-adm="pdf-forget">지우기</button></p>`
        : `<label class="f">AI 열쇠 (Anthropic API 키)<input class="inp" id="adm-aikey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"></label>
        <label class="adm-bool"><input type="checkbox" id="adm-aikeep"> 이 기기에 기억하기 (공용 컴퓨터에서는 끄세요)</label>
        <p class="muted" style="font-size:.8rem">열쇠는 이 기기에만 보관되고 사이트·저장소에는 올라가지 않습니다. 열쇠는 console.anthropic.com 의 API Keys에서 만들 수 있으며, PDF 한 건에 보통 수백 원 정도의 사용료가 듭니다.</p>`}
      <label class="btn ${PDF_BUSY ? 'line' : ''}" ${PDF_BUSY ? 'aria-disabled="true"' : ''}>${PDF_BUSY ? '⏳ AI가 읽는 중…' : '📂 PDF 파일 고르기'}<input type="file" accept="application/pdf,.pdf" hidden id="adm-pdf-file" ${PDF_BUSY ? 'disabled' : ''}></label>
      <p class="adm-prog" id="adm-pdf-prog" aria-live="polite"></p></div>`;
  }
  async function runPdf(file) {
    const kIn = $('#adm-aikey');
    if (kIn) { const k = kIn.value.trim(); if (!/^sk-ant-/.test(k)) { toast('AI 열쇠(sk-ant-로 시작)를 먼저 입력해 주세요'); return; } aiKeySet(k, ($('#adm-aikeep') || {}).checked); }
    const key = aiKeyGet(); if (!key) { toast('AI 열쇠를 입력해 주세요'); return; }
    PDF_BUSY = true; $('#adm').innerHTML = dashHtml();
    const P = $('#adm-pdf-prog'); const t0 = Date.now();
    const say = (n, st) => { const s = Math.round((Date.now() - t0) / 1000); if (P) P.textContent = st === 'read' ? '📖 PDF를 준비하는 중…' : st === 'done' ? '✅ 다 읽었습니다. 편집 화면을 엽니다…' : n ? `✍️ 여행 내용을 쓰는 중… (${n.toLocaleString()}자 · ${s}초)` : `🤖 AI가 계획서를 읽는 중… (${s}초, 보통 1~3분)`; };
    const tick = setInterval(() => { if (P && /읽는 중/.test(P.textContent)) say(0, 'ai'); }, 1000);
    try {
      if (!window.EATAI) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'js/ai-import.js?v=' + (window.EAT_V || '1'); s.onload = res; s.onerror = () => rej(new Error('AI 도구를 불러오지 못했습니다. 인터넷을 확인해 주세요.')); document.head.appendChild(s); });
      const r = await window.EATAI.pdfToTrip(file, key, say);
      let id = r.id || ''; if (!/^[a-z0-9-]{2,40}$/.test(id)) id = '';
      if (id && L(TRIPS).some(t => t.id === id)) { let i = 2; while (L(TRIPS).some(t => t.id === `${id}-${i}`)) i++; id = `${id}-${i}`; }
      ED = Object.assign(BLANK(), r.data); delete ED._status; ED.notices = [];
      EDID = id; IS_NEW = true; DIRTY = true; PDF_BUSY = false; PDF_OPEN = false;
      location.hash = 'admin/new';
      setTimeout(() => toast('AI가 만든 초안입니다. 내용을 꼭 확인한 뒤 저장하세요.', 4000), 400);
    } catch (e) {
      PDF_BUSY = false;
      const msg = window.EATAI ? window.EATAI.errText(e) : e.message;
      if (e && e.status === 401) aiKeySet('', false);
      $('#adm').innerHTML = dashHtml(); const P2 = $('#adm-pdf-prog'); if (P2) { P2.textContent = '⚠️ ' + msg; P2.classList.add('adm-err'); }
    } finally { clearInterval(tick); }
  }

  function dashHtml() {
    const list = L(TRIPS).slice().sort((a, b) => String(b.start_date || '').localeCompare(String(a.start_date || '')));
    const stLab = { draft: ['soon', '비공개(초안)'], published: ['now', '공개'], archived: ['arch', '보관'] };
    return `<a class="back" href="#more">‹ 더보기</a>
      <div class="adm-head"><h2 class="ph2" style="margin:0">🔐 EAT 관리자</h2><span class="muted">${esc(S.email || '')} <button class="link-btn" data-adm="logout">로그아웃</button></span></div>
      <div class="card"><b>새 여행 만들기</b>
        <div class="btn-row"><button class="btn" data-adm="new">＋ 빈 양식으로</button>
          <select class="inp" id="adm-copy-src" style="flex:1;min-width:160px"><option value="">복제할 여행 선택…</option>${list.map(t => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('')}</select>
          <button class="btn line" data-adm="copy">⧉ 복제해서 만들기</button>
          <label class="btn line">⬆ JSON 가져오기<input type="file" accept=".json,application/json" hidden id="adm-import"></label>
          <button class="btn orange" data-adm="pdf-open">📄 계획서 PDF로 만들기 (AI)</button></div>
        <p class="muted" style="font-size:.8rem;margin-top:8px">비슷한 출장이면 [복제해서 만들기]가 가장 빠릅니다. 기록(답변·사진)은 복제되지 않습니다.</p>
        ${pdfBoxHtml()}</div>
      <h3 class="sec">여행 ${list.length}개</h3>
      ${list.map(t => { const [c, l] = stLab[t.status] || ['', t.status]; return `<div class="card adm-trip">
        <div class="trip-top"><span class="chip ${c}">${l}</span>${t.featured ? '<span class="chip feat">대표</span>' : ''}<code>${esc(t.id)}</code></div>
        <b>${esc(t.title)}</b><small class="muted">${esc(t.start_date || '')} ~ ${esc(t.end_date || '')} · 수정 ${esc((t.updated_at || '').slice(0, 16).replace('T', ' '))}</small>
        <div class="btn-row"><a class="btn small" href="#admin/edit:${encodeURIComponent(t.id)}">✏️ 편집</a>
          ${t.status !== 'published' ? `<button class="btn small orange" data-adm="status" data-id="${esc(t.id)}" data-v="published">🚀 공개</button>` : `<button class="btn small line" data-adm="status" data-id="${esc(t.id)}" data-v="draft">비공개로</button>`}
          ${t.status !== 'archived' ? `<button class="btn small line" data-adm="status" data-id="${esc(t.id)}" data-v="archived">🗄️ 보관</button>` : ''}
          ${t.featured ? '' : `<button class="btn small line" data-adm="feature" data-id="${esc(t.id)}">⭐ 대표로</button>`}
          <button class="btn small line" data-adm="view" data-id="${esc(t.id)}">👀 보기</button>
          ${t.status === 'draft' ? `<button class="btn small danger" data-adm="remove" data-id="${esc(t.id)}">삭제</button>` : ''}</div></div>`; }).join('') || '<div class="card"><p class="muted">아직 등록된 여행이 없습니다.</p></div>'}
      <div class="card guide"><b>운영 안내</b><ul>
        <li><b>공개</b>한 여행만 사용자 화면의 여행 목록에 보입니다. <b>대표</b> 여행은 처음 접속한 사람에게 먼저 보입니다.</li>
        <li>여행을 저장하면 사용자 휴대폰에서 다음에 열 때 새 일정·기관·회화로 자동으로 바뀝니다.</li>
        <li><b>보관</b>한 지난 여행은 목록에 남지만 기록은 볼 수만 있습니다.</li></ul></div>`;
  }

  async function loadTrips() { TRIPS = await api('/rest/v1/trips?select=id,title,start_date,end_date,status,featured,updated_at&order=start_date.desc'); }
  async function openEditor(id) {
    if (ED && EDID === id && !IS_NEW) return;
    const rows = await api(`/rest/v1/trips?select=id,data,status&id=eq.${encodeURIComponent(id)}`);
    if (!rows.length) throw new Error('여행을 찾을 수 없습니다');
    ED = Object.assign(BLANK(), rows[0].data || {}); delete ED._status; delete ED.id; EDID = id; IS_NEW = false; DIRTY = false;
  }

  window.EATADMIN = {
    view(p) {
      if (!S) return `<div id="adm">${loginHtml()}</div>`;
      return '<div id="adm"><div class="card"><p>불러오는 중…</p></div></div>';
    },
    async after(p) {
      const box = $('#adm'); if (!box || !S) return;
      try {
        if (IS_ADMIN == null) { const r = await api('/rest/v1/admins?select=user_id'); IS_ADMIN = L(r).length > 0; }
        if (!IS_ADMIN) { box.innerHTML = `<div class="card"><h3>⛔ 관리자 권한이 없습니다</h3><p>${esc(S.email)} 계정은 로그인되었지만 관리자로 등록되지 않았습니다. 사이트 소유자에게 Supabase의 admins 표에 등록해 달라고 요청하세요.</p><button class="btn line" data-adm="logout">로그아웃</button></div>`; return; }
        const m = /^edit:(.+)$/.exec(p || '');
        if (m) { await openEditor(decodeURIComponent(m[1])); box.innerHTML = editorHtml(); return; }
        if (p === 'new' && ED && IS_NEW) { box.innerHTML = editorHtml(); return; }
        ED = null; EDID = null; IS_NEW = false; DIRTY = false;
        await loadTrips(); box.innerHTML = dashHtml();
      } catch (e) { box.innerHTML = `<div class="card"><p class="adm-err">${esc(e.message)}</p><button class="btn line" data-adm="retry">다시 시도</button></div>` + (S ? '' : loginHtml()); }
    }
  };

  /* ---------------- 입력·동작 ---------------- */
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.id === 'adm-id' && IS_NEW) { EDID = el.value.trim().toLowerCase(); DIRTY = true; return; } // 다시 그려도 코드 유지
    if (!el.closest || !el.closest('#adm') || !el.dataset.p || !ED) return;
    const t = el.dataset.t;
    let v = el.value;
    if (t === 'bool') v = el.checked; else if (t === 'lines') v = el.value.split('\n');
    else if (t === 'rows') v = el.value.split('\n').map(l => l.split('|').map(x => x.trim()));
    else if (t === 'number') v = el.value === '' ? '' : +el.value;
    setP(ED, el.dataset.p, v); DIRTY = true;
    if (t === 'select' && /\.org$|\.hotel$/.test(el.dataset.p)) return;
  });
  document.addEventListener('change', async e => {
    const el = e.target; if (!el.closest || !el.closest('#adm')) return;
    if (el.dataset.p && el.dataset.t === 'bool') { setP(ED, el.dataset.p, el.checked); DIRTY = true; return; }
    if (el.dataset.p && el.dataset.t === 'select') { setP(ED, el.dataset.p, el.value); DIRTY = true; return; }
    if (el.id === 'adm-pdf-file' && el.files[0]) { const f = el.files[0]; el.value = ''; if (!PDF_BUSY) runPdf(f); return; }
    if (el.id === 'adm-import' && el.files[0]) {
      try {
        const j = JSON.parse(await el.files[0].text());
        const d = j.data || j; const id = (j.id || d.id || '').toString();
        ED = Object.assign(BLANK(), d); delete ED.id; delete ED._status;
        IS_NEW = !L(TRIPS).some(t => t.id === id); EDID = id; DIRTY = true;
        if (!IS_NEW && !confirm(`'${id}' 여행이 이미 있습니다. 가져온 내용으로 편집을 시작할까요? (저장해야 바뀝니다)`)) { ED = null; return; }
        location.hash = IS_NEW ? 'admin/new' : 'admin/edit:' + encodeURIComponent(id);
        if (!IS_NEW) { const box = $('#adm'); if (box) box.innerHTML = editorHtml(); }
      } catch (e2) { toast('JSON 파일을 읽을 수 없습니다'); }
      return;
    }
    if (el.dataset.upimg && el.files[0]) {
      const path = el.dataset.upimg; const id = ($('#adm-id') || {}).value || EDID || 'new';
      try {
        toast('사진 올리는 중…', 60000);
        const blob = await A.resize(el.files[0], 1600, 0.82);
        const key = `${id}/${A.uuid()}.jpg`;
        const tk = await token();
        const r = await fetch(`${BASE}/storage/v1/object/${ASSET}/${key}`, { method: 'POST', headers: { apikey: CFG.key, Authorization: 'Bearer ' + tk, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: blob });
        if (!r.ok) throw new Error(await r.text());
        setP(ED, path, `${BASE}/storage/v1/object/public/${ASSET}/${key}`); DIRTY = true; rerenderEditor(); toast('사진을 올렸습니다');
      } catch (e3) { toast('사진 올리기 실패: ' + String(e3.message || e3).slice(0, 60), 4000); }
    }
  });
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-adm]'); if (!el || !el.closest('#adm')) return;
    const a = el.dataset.adm;
    if (['up', 'down', 'del', 'dup', 'add', 'login', 'save', 'save-pub', 'preview', 'export', 'gen-days'].includes(a)) e.preventDefault();
    try {
      if (a === 'login') {
        const em = $('#adm-email').value.trim(), pw = $('#adm-pw').value;
        if (!em || !pw) { toast('이메일과 비밀번호를 입력하세요'); return; }
        el.disabled = true; el.textContent = '확인 중…';
        try { await authCall('password', { email: em, password: pw }); IS_ADMIN = null; A.render(); }
        catch (e2) { $('#adm').innerHTML = loginHtml('로그인 실패: ' + (/invalid/i.test(e2.message) ? '이메일 또는 비밀번호가 맞지 않습니다' : e2.message)); }
        return;
      }
      if (a === 'logout') { logout(); A.render(); return; }
      if (a === 'retry') { A.render(); return; }
      if (a === 'leave') { if (DIRTY && !confirm('저장하지 않은 내용이 있습니다. 나갈까요?')) { e.preventDefault(); return; } ED = null; return; }
      if (a === 'pdf-open') { PDF_OPEN = !PDF_OPEN; $('#adm').innerHTML = dashHtml(); const b = $('#adm-pdf'); if (b) b.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      if (a === 'pdf-forget') { aiKeySet('', false); $('#adm').innerHTML = dashHtml(); toast('AI 열쇠를 지웠습니다'); return; }
      if (a === 'new') { ED = BLANK(); EDID = ''; IS_NEW = true; DIRTY = false; location.hash = 'admin/new'; return; }
      if (a === 'copy') {
        const src = $('#adm-copy-src').value; if (!src) { toast('복제할 여행을 고르세요'); return; }
        const rows = await api(`/rest/v1/trips?select=data&id=eq.${encodeURIComponent(src)}`);
        ED = Object.assign(BLANK(), rows[0].data || {}); delete ED.id; delete ED._status;
        ED.title = ED.title + ' (복사)'; ED.notices = []; EDID = ''; IS_NEW = true; DIRTY = true; location.hash = 'admin/new'; return;
      }
      if (a === 'status' || a === 'feature') {
        const id = el.dataset.id;
        if (a === 'feature') { await api('/rest/v1/trips?featured=eq.true', { method: 'PATCH', body: JSON.stringify({ featured: false }) }); await api(`/rest/v1/trips?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ featured: true, updated_at: new Date().toISOString() }) }); toast('대표 여행으로 지정했습니다'); }
        else { await api(`/rest/v1/trips?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status: el.dataset.v, updated_at: new Date().toISOString() }) }); toast({ published: '공개했습니다', draft: '비공개로 바꿨습니다', archived: '보관했습니다' }[el.dataset.v]); }
        await loadTrips(); $('#adm').innerHTML = dashHtml(); return;
      }
      if (a === 'remove') {
        const id = el.dataset.id; if (!confirm(`'${id}' 여행을 완전히 삭제할까요? 되돌릴 수 없습니다.`)) return;
        await api(`/rest/v1/trips?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('삭제했습니다'); await loadTrips(); $('#adm').innerHTML = dashHtml(); return;
      }
      if (a === 'view') { A.switchTrip(el.dataset.id); return; }
      // ---- 편집기 ----
      if (!ED) return;
      if (a === 'add' || a === 'up' || a === 'down' || a === 'del' || a === 'dup') {
        const path = el.dataset.path, arr = L(getP(ED, path)), i = +el.dataset.i;
        if (!Array.isArray(getP(ED, path))) setP(ED, path, arr);
        if (a === 'add') {
          const f = fieldAt(path); const it = blankItem(f);
          if (path === 'days' && arr.length && arr[arr.length - 1].date) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(arr[arr.length - 1].date); if (m) { const d = new Date(+m[1], m[2] - 1, +m[3] + 1); it.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } }
          if (path === 'orgs') it.id = 'o' + rid();
          if (path === 'notices') it.date = new Date().toISOString().slice(0, 10);
          arr.push(it); rerenderEditor();
          const det = $(`details[data-k="${path}.${arr.length - 1}"]`); if (det) { det.open = true; det.scrollIntoView({ block: 'center' }); const inp = $('input,textarea,select', det); if (inp) inp.focus(); }
        } else if (a === 'del') { if (!confirm('이 항목을 삭제할까요?')) return; arr.splice(i, 1); rerenderEditor(); }
        else if (a === 'dup') { const c = JSON.parse(JSON.stringify(arr[i])); if (path === 'orgs') c.id = 'o' + rid(); arr.splice(i + 1, 0, c); rerenderEditor(); }
        else { const j = a === 'up' ? i - 1 : i + 1; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; rerenderEditor(); }
        DIRTY = true; return;
      }
      if (a === 'gen-days') {
        if (!ED.start || !ED.end) { toast('기본 정보에서 시작일·종료일을 먼저 입력하세요'); return; }
        if (L(ED.days).length && !confirm('이미 입력한 일정이 있습니다. 비어 있는 날짜만 추가할까요?')) return;
        const have = new Set(L(ED.days).map(d => d.date));
        const [y1, m1, d1] = ED.start.split('-').map(Number), [y2, m2, d2] = ED.end.split('-').map(Number);
        for (let d = new Date(y1, m1 - 1, d1); d <= new Date(y2, m2 - 1, d2); d.setDate(d.getDate() + 1)) {
          const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          if (!have.has(s)) L(ED.days).push({ date: s, city: '', hotel: '', items: [] });
        }
        if (!Array.isArray(ED.days)) ED.days = [];
        ED.days.sort((x, y) => String(x.date).localeCompare(String(y.date))); DIRTY = true; rerenderEditor(); toast('일자를 만들었습니다'); return;
      }
      if (a === 'export') {
        const id = ($('#adm-id') || {}).value || EDID || 'trip';
        const blob = new Blob([JSON.stringify({ id, data: normalize(ED) }, null, 2)], { type: 'application/json' });
        const ln = document.createElement('a'); ln.href = URL.createObjectURL(blob); ln.download = `EAT_${id}.json`; document.body.appendChild(ln); ln.click(); ln.remove(); return;
      }
      if (a === 'preview') {
        const id = (($('#adm-id') || {}).value || EDID || '').trim(); const d = normalize(ED);
        if (!id) { toast('여행 코드를 먼저 입력하세요'); return; }
        try { localStorage.setItem('eat-preview', JSON.stringify({ id, data: d, at: Date.now() })); localStorage.setItem('eat-trip', id); } catch (e2) { toast('미리보기 저장 실패'); return; }
        location.hash = 'home'; location.reload(); return;
      }
      if (a === 'save' || a === 'save-pub') {
        const id = (($('#adm-id') || {}).value || EDID || '').trim().toLowerCase();
        const d = normalize(ED); const errs = validate(id, d);
        if (errs.length) { toast('확인 필요: ' + errs.join(', '), 5000); return; }
        el.disabled = true;
        const row = { title: d.title, start_date: d.start, end_date: d.end, data: d, updated_at: new Date().toISOString(), updated_by: S.email || '' };
        if (a === 'save-pub') row.status = 'published';
        if (IS_NEW) {
          if (L(TRIPS).some(t => t.id === id)) { const ex = await api(`/rest/v1/trips?select=id&id=eq.${encodeURIComponent(id)}`); if (ex.length) { toast('같은 여행 코드가 이미 있습니다'); el.disabled = false; return; } }
          await api('/rest/v1/trips', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(Object.assign({ id, status: row.status || 'draft', featured: false }, row)) });
        } else {
          await api(`/rest/v1/trips?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
        }
        ED = Object.assign(BLANK(), d); EDID = id; IS_NEW = false; DIRTY = false;
        try { localStorage.removeItem('eat-preview'); } catch (e2) { /* ignore */ }
        toast(a === 'save-pub' ? '저장하고 공개했습니다. 사용자 화면에 곧 반영됩니다.' : '저장했습니다', 3500);
        await loadTrips();
        if (location.hash !== '#admin/edit:' + encodeURIComponent(id)) location.hash = 'admin/edit:' + encodeURIComponent(id); else rerenderEditor();
        el.disabled = false; return;
      }
    } catch (err) { toast('오류: ' + String(err.message || err).slice(0, 80), 5000); el.disabled = false; }
  });
  window.addEventListener('beforeunload', e => { if (DIRTY && /^#admin\/(edit|new)/.test(location.hash)) { e.preventDefault(); e.returnValue = ''; } });
})();
