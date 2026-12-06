/* EAT 관리자 – 여행 계획서 PDF를 Claude AI로 읽어 새 여행 초안(JSON)으로 바꾸기
   - 관리자 화면에서 [📄 PDF로 만들기]를 누를 때만 불러옴.
   - AI 열쇠(Anthropic API 키)는 관리자가 직접 입력하며 그 기기에만 보관됨(서버·저장소에 올라가지 않음).
   - 결과는 저장되지 않은 '초안'으로 편집 화면에 열림 → 관리자가 확인·수정 후 저장. */
(function () {
  'use strict';
  const SDK_URL = 'https://esm.sh/@anthropic-ai/sdk@1.17.0';
  const MODEL = 'claude-opus-5-5';
  const MAX_MB = 30;

  const SYSTEM = `당신은 한국 교육청의 해외 교육 출장 계획서를 읽고, 출장 안내 웹사이트(EAT)에 넣을 여행 데이터를 만드는 도우미입니다.
PDF는 글자가 그림으로 된 슬라이드일 수도 있으니 모든 쪽을 꼼꼼히 읽으세요.

반드시 아래 모양의 JSON 객체 하나만 출력하세요. 설명 문장, 마크다운, \`\`\` 표시는 쓰지 마세요.
{
  "id": "여행 코드 제안: 영문 소문자·숫자·- 만, 예: sg2027",
  "data": {
    "title": "여행 이름", "short": "짧은 이름(도시·나라, 8자 이내)", "subtitle": "", "org": "주관 부서", "region": "방문 국가·지역",
    "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "nights": "예: 3박 5일", "party": "예: 교육감 등 5명",
    "purpose": ["출장 목적 한 줄씩"],
    "tz": { "name": "나라 이름 4자 이내", "zone": "IANA 시간대 예: Asia/Singapore", "diff": "예: 한국보다 1시간 느림" },
    "currency": { "name": "화폐 이름", "code": "통화 코드", "rate": 1단위가 몇 원인지 숫자(대략), "asOf": "기준일 표기" },
    "taxiPhrase": "택시 기사에게 보여줄 현지어 문장(예: 이곳으로 가 주세요, 감사합니다)",
    "meet": { "time": "집결 시각", "place": "집결 장소" },
    "flights": [{ "type": "출국|귀국|국내선|기타", "date": "예: 3.2.(화)", "airline": "", "no": "편명", "from": "", "dep": "출발 시각", "to": "", "arr": "도착 시각" }],
    "vehicle": { "title": "차량 안내", "lines": ["세부 안내"] },
    "hotels": [{ "city": "", "nights": "예: 3.2.(화) ~ 3.4.(목) · 2박", "name": "영문 이름", "ko": "한글 이름", "cn": "현지어 이름", "addr": "주소", "cnAddr": "현지어 주소", "tel": "" }],
    "orgs": [{ "id": "o1", "name": "기관 이름(한글)", "en": "영문 이름", "cn": "현지어 이름", "city": "", "day": 방문 일차 숫자, "time": "예: 3.3.(수) 10:00~12:00", "desc": ["기관 소개 한 줄씩"], "q": ["정책 질의·준비 질문 한 줄씩"] }],
    "days": [{ "date": "YYYY-MM-DD", "city": "", "hotel": 그날 묵는 hotels 배열의 번호(0부터) 또는 null, "items": [{ "t": "09:30~11:00", "what": "내용", "note": "", "org": "방문 기관이면 그 기관의 id(예: o1), 아니면 빈 문자열", "culture": 문화체험이면 true }] }],
    "culture": [{ "name": "", "city": "", "when": "", "desc": "" }],
    "members": [{ "role": "역할", "name": "담당자", "duty": ["맡은 일"] }],
    "country": [{ "k": "항목(예: 수도, 인구, 언어)", "v": "내용" }],
    "weather": [{ "city": "", "low": 평균 최저 숫자, "high": 평균 최고 숫자, "rain": "강수 안내" }],
    "edu": { "trends": [{ "t": "교육 동향 제목", "d": "내용" }], "pisa": "국제 비교·참고" },
    "emergency": [{ "k": "이름(예: 주중 대한민국 대사관)", "v": "전화번호" }],
    "prep": ["준비물"],
    "langName": "현지 회화 언어 이름(예: 중국어)", "speechLang": "읽어주기 언어 코드(예: zh-CN, ja-JP, en-US, vi-VN)",
    "phrases": [{ "ico": "이모지 1개", "t": "묶음 이름(예: 기본 인사)", "items": [["뜻(한국어)", "현지어", "로마자 발음", "한글 발음"]] }],
    "numbers": [["뜻", "현지어", "로마자", "한글 발음"]],
    "cnTips": [["제목", "내용"]]
  }
}

규칙
1. 일정·방문 기관·항공편·숙소·집결·업무분장·인원은 PDF에 적힌 내용만 쓰세요. 모르면 빈 문자열이나 빈 배열로 두고 지어내지 마세요.
2. 날짜는 반드시 YYYY-MM-DD. 연도가 안 보이면 문서의 다른 날짜·요일로 추론하세요.
3. days는 출발일부터 귀국일까지 하루에 하나씩 순서대로. 방문 기관 일정 항목의 org는 orgs의 id와 똑같이 맞추세요. orgs의 day는 그 기관을 방문하는 일차(1부터).
4. 기관별 질문(q)은 PDF에 있는 질의 내용을 우선 쓰고, 없으면 기관 성격에 맞는 교육 정책 질문 2~3개를 제안하세요.
5. 국가 정보·날씨·환율·시간대·비상 연락처·준비물·현지 회화(phrases 3~5묶음, 묶음마다 4~6문장)·숫자·팁은 PDF에 없으면 널리 알려진 일반 정보로 채워도 됩니다. 환율과 날씨는 대략값입니다.
6. 모든 설명은 한국어로, 70대도 읽기 쉽게 짧고 분명하게 쓰세요.`;

  let sdkP = null;
  const loadSdk = () => (sdkP = sdkP || import(SDK_URL).then(m => m.default || m.Anthropic).catch(e => { sdkP = null; throw e; }));

  const toB64 = file => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new Error('PDF 파일을 읽지 못했습니다'));
    r.readAsDataURL(file);
  });

  function parseJson(text) {
    let s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('AI 응답에서 여행 내용을 찾지 못했습니다');
    return JSON.parse(s.slice(a, b + 1));
  }

  // 편집기 형식에 맞게 다듬기 (선택 칸은 문자열, 날짜 형식 확인 등)
  function tidy(j) {
    const d = (j && j.data) || j || {};
    const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    if (!isDate(d.start)) d.start = ''; if (!isDate(d.end)) d.end = '';
    (Array.isArray(d.days) ? d.days : []).forEach(x => {
      if (!isDate(x.date)) x.date = '';
      x.hotel = x.hotel === null || x.hotel === undefined || x.hotel === '' ? '' : String(x.hotel);
      (Array.isArray(x.items) ? x.items : []).forEach(it => { it.org = it.org ? String(it.org) : ''; it.culture = !!it.culture; });
    });
    (Array.isArray(d.orgs) ? d.orgs : []).forEach((o, i) => { o.id = String(o.id || 'o' + (i + 1)); o.day = o.day === null || o.day === undefined ? '' : o.day; o.img = o.img || ''; });
    if (d.currency && typeof d.currency.rate === 'string') d.currency.rate = parseFloat(d.currency.rate.replace(/[^\d.]/g, '')) || '';
    let id = String(j.id || d.id || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
    delete d.id;
    return { id, data: d };
  }

  /* file: PDF 파일, key: Anthropic API 키, onProgress(글자 수, 단계) */
  async function pdfToTrip(file, key, onProgress) {
    if (!file || !/pdf$/i.test(file.type || file.name)) throw new Error('PDF 파일을 골라 주세요');
    if (file.size > MAX_MB * 1024 * 1024) throw new Error(`PDF가 너무 큽니다 (${MAX_MB}MB 이하만 가능)`);
    const prog = onProgress || (() => {});
    prog(0, 'read');
    const [Anthropic, b64] = await Promise.all([loadSdk(), toB64(file)]);
    const client = new Anthropic(Object.assign({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 }, window.EAT_AI_BASE ? { baseURL: window.EAT_AI_BASE } : {}));
    prog(0, 'ai');
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 }, title: file.name },
        { type: 'text', text: '이 출장 계획서로 EAT 여행 데이터를 만들어 주세요. JSON 객체 하나만 출력하세요.' }
      ] }]
    });
    let n = 0;
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') { n += ev.delta.text.length; prog(n, 'ai'); }
    }
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('AI가 이 문서를 처리하지 않았습니다. 다른 PDF로 시도해 주세요.');
    if (msg.stop_reason === 'max_tokens') throw new Error('문서가 너무 길어 AI 응답이 잘렸습니다. 쪽수를 줄여 다시 시도해 주세요.');
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    prog(n, 'done');
    return tidy(parseJson(text));
  }

  function errText(e) {
    const s = (e && (e.status || (e.error && e.error.status))) || 0;
    if (s === 401) return 'AI 열쇠(API 키)가 맞지 않습니다. 다시 확인해 주세요.';
    if (s === 403) return 'AI 열쇠에 사용 권한이 없습니다.';
    if (s === 429) return 'AI 사용량이 잠시 몰렸습니다. 1분 뒤 다시 시도해 주세요.';
    if (s === 400 && /credit|balance/i.test(e.message || '')) return 'AI 계정의 잔액(크레딧)이 부족합니다.';
    if (s === 413) return 'PDF가 너무 큽니다. 쪽수를 줄여 주세요.';
    if (s >= 500) return 'AI 서버가 잠시 바쁩니다. 잠시 뒤 다시 시도해 주세요.';
    if (e instanceof SyntaxError) return 'AI 응답을 읽지 못했습니다. 한 번 더 시도해 주세요.';
    if (/Failed to fetch|NetworkError|import/i.test((e && e.message) || '')) return '인터넷 연결을 확인해 주세요.';
    return (e && e.message) || '알 수 없는 오류';
  }

  window.EATAI = { pdfToTrip, errText, tidy, parseJson };
})();
