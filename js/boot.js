/* EAT 시작: 어떤 여행을 보여 줄지 고른다 (인터넷 없이 즉시 동작)
   1) 주소의 ?trip=코드  2) 이 휴대폰에서 마지막으로 본 여행  3) 대표 여행 → 진행 중 → 가장 가까운 예정 → 최근 여행
   여행 목록은 휴대폰에 보관한 것을 먼저 쓰고, 최신 목록은 app.js가 받아 와서 바뀌었으면 다시 연다. */
(function () {
  'use strict';
  const FB = window.TRIP_FALLBACK;
  const get = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const today = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();

  const cache = get('eat-trips-v1');
  const fallbackRow = { id: FB.id, title: FB.title, start_date: FB.start, end_date: FB.end, status: 'published', featured: true, updated_at: '', data: FB };
  const list = (cache && Array.isArray(cache.list) && cache.list.length) ? cache.list : [fallbackRow];

  function phase(t) { // 예정 / 진행 중 / 완료
    if (t.start_date && today < t.start_date) return 'soon';
    if (t.end_date && today > t.end_date) return 'done';
    return 'now';
  }
  function pickDefault(rows) {
    const pub = rows.filter(t => t.status === 'published');
    const pool = pub.length ? pub : rows;
    return pool.find(t => t.featured) || pool.find(t => phase(t) === 'now')
      || pool.filter(t => phase(t) === 'soon').sort((a, b) => (a.start_date > b.start_date ? 1 : -1))[0]
      || pool.slice().sort((a, b) => (a.end_date < b.end_date ? 1 : -1))[0] || rows[0];
  }

  let want = null;
  try { want = new URLSearchParams(location.search).get('trip') || localStorage.getItem('eat-trip'); } catch (e) { /* ignore */ }
  let row = list.find(t => t.id === want) || null;

  // 관리자 미리보기(저장 전 초안)
  const prev = get('eat-preview');
  let preview = false;
  if (prev && prev.id && prev.id === want && prev.data) { row = { id: prev.id, title: prev.data.title, status: 'draft', data: prev.data, start_date: prev.data.start, end_date: prev.data.end }; preview = true; }
  if (!row) row = pickDefault(list);

  // 안전장치: 여행 내용(관리자 입력·AI가 PDF에서 만든 초안 포함)에 HTML 조각이 섞여도 화면에서 실행되지 않게
  // 꺾쇠·따옴표를 비슷한 모양의 글자로 바꾼다. 코드(id)는 영문·숫자·-·_만 남긴다.
  const SAFE = { '<': '‹', '>': '›', '"': '”', "'": '’', '`': 'ˋ' };
  const safeId = v => String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '');
  function clean(v, k, deep) { // deep: 맨 위 칸(주관 부서 org 등)이 아닌 목록 안의 칸
    if (typeof v === 'string') return deep && (k === 'id' || k === 'org') ? safeId(v) : v.replace(/[<>"'`]/g, c => SAFE[c]);
    if (Array.isArray(v)) return v.map(x => clean(x, '', true));
    if (v && typeof v === 'object') { const o = {}; for (const key in v) o[key] = clean(v[key], key, deep); return o; }
    return v;
  }
  const data = Object.assign({}, clean(row.data || {}), { id: safeId(row.id) });
  data._status = row.status || 'published';
  window.TRIP = data;
  window.EAT = { list, current: row, preview, phase, pickDefault, today };
})();
