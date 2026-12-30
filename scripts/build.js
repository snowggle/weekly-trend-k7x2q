// scripts/build.js  —  Node 20+, 외부 패키지 없음
// 실행: node scripts/build.js  →  docs/index.html, docs/data/YYYY-MM-DD.json 생성
//
// 원칙: 코너(섹션)별로 try/catch. 한 코너가 실패해도 나머지는 계속 만들고,
//       실패한 코너는 "건너뛰기"(구글 급상승은 통째로 숨김). 핵심 데이터가 전부
//       없으면 기존 페이지를 덮어쓰지 않고 종료한다.

const fs = require('fs');
const path = require('path');

const ENV = process.env;
const DOCS = path.join(__dirname, '..', 'docs');
const KST = new Date(Date.now() + 9 * 3600 * 1000);
const TODAY = KST.toISOString().slice(0, 10);

// 네이버 데이터랩에 물어볼 '상시 후보' 풀. 여기에 없어도 매주 Claude가 유튜브·구글 급상승에서
// 새 후보를 자동으로 뽑아 함께 검증하므로, 직접 손댈 필요는 없습니다(선택 사항).
const SEEDS = {
  food: ['붕어빵', '크리스마스 케이크', '뱅쇼', '군고구마', '약과', '호떡', '떡국', '딸기 케이크', '밀크티', '핫초코',
    '군밤', '어묵탕', '과메기', '방어회', '굴', '샤브샤브', '마라탕', '딸기 디저트', '가래떡', '만두',
    '단팥죽', '곶감', '귤', '딸기라떼', '와플', '츄러스', '크로플', '훠궈', '닭갈비', '팥빙수'],
  item: ['핫팩', '전기요', '가습기', '패딩', '플리스', '다이어리', '수면양말', '히터', '귀마개', '손난로',
    '목도리', '장갑', '롱패딩', '기모 바지', '전기장판', '온수매트', '보온병', '텀블러', '핫팩 파우치', '캘린더',
    '새해 선물', '설 선물세트', '핸드크림', '립밤', '어그부츠', '니트', '무스탕', '레깅스', '핫초코 믹스', '미니 가습기'],
};

const log = (...a) => console.log('[build]', ...a);
const jfetch = async (url, opt) => {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(`${r.status} ${url.slice(0, 60)}`);
  return r.json();
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── 1) 네이버 데이터랩: '이번 주에 새로 오른 것'만 ──────────────────────────────
// 최근 7일 평균이 (a) 직전 7일, (b) 그 앞 6주 평균보다 모두 15% 이상 높아야 통과.
// → 올해 내내 인기였던 키워드(이미 정점을 지난 것)는 자동으로 걸러집니다.
async function naverRank(words) {
  const end = new Date(KST); end.setDate(end.getDate() - 1);
  const start = new Date(end); start.setDate(start.getDate() - 55);
  const f = (d) => d.toISOString().slice(0, 10);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const scores = [];
  for (let i = 0; i < words.length; i += 5) {
    const grp = words.slice(i, i + 5);
    // 신규 키는 NAVER API HUB(네이버 클라우드), 예전 개발자센터 키는 2027-06-30까지 폴백
    const hub = !!ENV.NAVER_HUB_ID;
    const j = await jfetch(hub
      ? 'https://naverapihub.apigw.ntruss.com/search-trend/v1/search'
      : 'https://openapi.naver.com/v1/datalab/search', {
      method: 'POST',
      headers: hub ? {
        'X-NCP-APIGW-API-KEY-ID': ENV.NAVER_HUB_ID,
        'X-NCP-APIGW-API-KEY': ENV.NAVER_HUB_SECRET,
        'Content-Type': 'application/json',
      } : {
        'X-Naver-Client-Id': ENV.NAVER_CLIENT_ID,
        'X-Naver-Client-Secret': ENV.NAVER_CLIENT_SECRET,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: f(start), endDate: f(end), timeUnit: 'date',
        keywordGroups: grp.map((w) => ({ groupName: w, keywords: [w] })),
      }),
    });
    for (const r of j.results) {
      const v = r.data.map((d) => d.ratio);
      const cur = avg(v.slice(-7)), prev = avg(v.slice(-14, -7)), base = avg(v.slice(0, -14));
      if (cur < 5) continue; // 검색량이 너무 적어 변화율만 커 보이는 항목 제외
      const wow = prev ? ((cur - prev) / prev) * 100 : 100;
      const vsBase = base ? ((cur - base) / base) * 100 : 100;
      if (wow < 10 || vsBase < 10) continue; // 이번 주 신규 상승이 아니면 제외
      scores.push({ kw: r.title, score: Math.round(cur), change: Math.round(wow) });
    }
  }
  return scores.sort((a, b) => b.change - a.change).slice(0, 8);
}

// ── 1-2) 시즌 캘린더: 날짜를 코드가 직접 계산 (설·추석은 음력 변환, 손댈 필요 없음) ──
function lunarDate(d) {
  const p = new Intl.DateTimeFormat('en-u-ca-chinese', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t)?.value || '';
  return /^\d+$/.test(g('month')) ? { m: +g('month'), d: +g('day') } : null; // 윤달 제외
}
function seasonEvents(maxItems = 3) {
  const today = new Date(`${TODAY}T00:00:00+09:00`);
  const fixed = [ // [월, 일, 이름, 설명]
    [12, 24, '크리스마스 이브', '케이크·파티 음식·선물 검색이 몰리는 시기'],
    [12, 31, '송년 · 카운트다운', '홈파티 음식, 샴페인·와인, 불꽃놀이 명소 검색이 오르는 시기'],
    [1, 1, '새해 시작', '다이어리, 운세, 떡국, 새해 목표 관련 키워드가 함께 움직이는 시기'],
    [2, 14, '밸런타인데이', '수제 초콜릿, 선물 추천, 데이트 코스 검색이 늘어요'],
    [3, 1, '삼일절 연휴 · 봄맞이', '봄 나들이, 환절기 아우터, 꽃구경 검색이 늘어요'],
    [3, 14, '화이트데이', '사탕·디저트 선물세트 검색이 늘어요'],
    [5, 5, '어린이날 · 가정의 달', '나들이, 선물, 외식 예약 검색이 늘어요'],
    [11, 11, '빼빼로데이', '과자 선물세트·한정판 검색이 늘어요'],
  ];
  const list = [];
  for (let k = 0; k < 400; k++) { // 음력 기준 명절: 앞으로 400일 안에서 찾음
    const d = new Date(today.getTime() + k * 86400000);
    const l = lunarDate(d);
    if (l && l.m === 1 && l.d === 1) list.push({ date: d, name: '설 연휴', desc: '선물세트 비교, 귀성길 정보, 차례상 준비 검색이 오르는 흐름' });
    if (l && l.m === 8 && l.d === 15) list.push({ date: d, name: '추석 연휴', desc: '선물세트·귀성길·송편 검색이 오르는 흐름' });
  }
  for (const [m, dd, name, desc] of fixed)
    for (const y of [today.getFullYear(), today.getFullYear() + 1]) {
      const d = new Date(`${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}T00:00:00+09:00`);
      list.push({ date: d, name, desc });
    }
  return list
    .map((e) => ({ ...e, left: Math.round((e.date - today) / 86400000) }))
    .filter((e) => e.left >= 0 && e.left <= 60)
    .sort((a, b) => a.left - b.left)
    .slice(0, maxItems)
    .map((e) => ({ label: new Date(e.date.getTime() + 9 * 3600000).toISOString().slice(5, 10).split("-").map(Number).join("."), name: e.name, desc: e.desc, left: e.left }));
}

// ── 2) 유튜브 인기 급상승(한국) 제목: 할당량 1유닛 ─────────────────────────────
const YT = 'https://www.googleapis.com/youtube/v3';
const ytVideo = (v) => ({
  id: v.id.videoId || v.id,
  title: v.snippet.title,
  channel: v.snippet.channelTitle,
  views: Number(v.statistics?.viewCount || 0),
  thumb: v.snippet.thumbnails?.medium?.url || '',
  desc: v.snippet.description || '',
  category: v.snippet.categoryId || '',
});
async function youtubePopular() {
  const u = new URL(`${YT}/videos`);
  u.search = new URLSearchParams({
    part: 'snippet,statistics', chart: 'mostPopular', regionCode: 'KR', maxResults: '50', key: ENV.YOUTUBE_API_KEY,
  });
  return (await jfetch(u)).items.map(ytVideo);
}

// 2-1) 푸드·편의점 신상 영상: 인기 급상승 중 키워드 필터 + 최근 7일 '편의점 신상' 검색(조회수순)
// 영상 코너 선별: 설명란은 보지 않고 '제목'만 검사 (설명란의 링크·해시태그 때문에 무관한 영상이 걸리는 것 방지)
const STORE_RE = /편의점|(?<![A-Za-z])CU(?![A-Za-z])|GS25|세븐일레븐|이마트24|다이소|코스트코/; // CU는 단독 단어만
const NEW_RE = /신상|신제품|새로 나온|출시/;
const EAT_RE = /음식|음료|디저트|간식|라면|과자|빵|케이크|아이스크림|커피|우유|치킨|떡볶이|도시락|김밥|젤리|초콜릿|초코|버거|샌드위치|먹/;
const SKIP_RE = /사건|난동|절도|폭행|강도|주식|주가|플레이리스트|playlist|official|M\/V/i;
const SKIP_CATEGORY = new Set(['1', '10', '17', '20', '25']); // 영화, 음악, 스포츠, 게임, 뉴스
const isFoodVideo = (v) =>
  !SKIP_CATEGORY.has(v.category) && !/ - Topic$/.test(v.channel) && !SKIP_RE.test(v.title) &&
  (STORE_RE.test(v.title) || (NEW_RE.test(v.title) && EAT_RE.test(v.title)));
async function youtubeFood(popular) {
  const picked = popular;
  let found = [];
  try {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const s = new URL(`${YT}/search`);
    s.search = new URLSearchParams({
      part: 'snippet', q: '편의점 신상', type: 'video', order: 'viewCount', regionCode: 'KR',
      relevanceLanguage: 'ko', publishedAfter: since, maxResults: '30', key: ENV.YOUTUBE_API_KEY,
    });
    const ids = (await jfetch(s)).items.map((i) => i.id.videoId).filter(Boolean);
    if (ids.length) {
      const v = new URL(`${YT}/videos`);
      v.search = new URLSearchParams({ part: 'snippet,statistics', id: ids.join(','), key: ENV.YOUTUBE_API_KEY });
      found = (await jfetch(v)).items.map(ytVideo);
    }
  } catch (e) { log('유튜브 신상 검색 실패(인기 영상 필터만 사용):', e.message); }
  const seen = new Set();
  return [...picked, ...found]
    .filter((v) => isFoodVideo(v) && (seen.has(v.id) ? false : seen.add(v.id)))
    .sort((a, b) => b.views - a.views)
    .slice(0, 6)
    .map(({ id, title, channel, views, thumb }) => ({ id, title, channel, views, thumb }));
}

// ── 3) 구글 트렌드 급상승 RSS (비공식·보조) — 실패하면 null → 코너 통째로 숨김 ───
async function googleRising() {
  const xml = await (await fetch('https://trends.google.com/trending/rss?geo=KR')).text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map((m) => {
    const b = m[1];
    const g = (re) => (b.match(re) || [, ''])[1].replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    return { kw: g(/<title>([\s\S]*?)<\/title>/), traffic: g(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/), news: g(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/) };
  });
  if (!items.length) throw new Error('empty rss');
  return items;
}

// ── 4) Claude ──────────────────────────────────────────────────────────────────
async function claude(prompt) {
  const j = await jfetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': ENV.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-sonnet-5-6', max_tokens: 1500, messages: [{ role: 'user', content: prompt }] }),
  });
  const text = j.content.map((c) => c.text || '').join('');
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
}

// 4-1) 매주 새 후보 키워드를 자동으로 뽑아 네이버에서 검증 (고정 목록을 손으로 고칠 필요 없음)
async function candidates(payload) {
  return claude(`한국 트렌드 에디터로서, 아래 유튜브 인기 영상 제목과 구글 급상승 검색어에서 '이번 주에 새로 화제가 된' 푸드 후보와 핫 아이템 후보를 각각 최대 8개 뽑아줘.
- 올해 전체에 걸친 장기 유행(연간 결산용 키워드)은 제외하고, 최근 1~2주 안에 갑자기 언급이 늘어난 것만.
- 네이버 검색창에 그대로 넣을 수 있는 짧은 명사형 키워드로. 근거 없으면 빈 배열.
JSON만 출력: {"food":[],"item":[]}
입력: ${JSON.stringify(payload)}`);
}

// 4-2) 한 줄 설명 + 유행어
async function claudeSummarize(payload) {
  return claude(`너는 한국 주간 트렌드 사이트 에디터야. 아래 JSON만 근거로, 지어내지 말고 작성해.
- 오늘은 ${TODAY}. '이번 주(최근 7일 안팎)'에 화제인 내용만 다룬다. 올해 전체를 대표하는 장기 유행 설명은 쓰지 마.
- food/item 각 항목: 한국어 한 줄 설명(60자 이내, 존댓말 "~예요" 체).
- slang: 유튜브 인기 제목·구글 급상승에서 '최근 1~2주 사이' 반복적으로 보이는 신조어/밈 최대 3개. 근거가 없으면 빈 배열. (연초부터 쓰이던 말은 제외)
- headline: 이번 호 요약 한 문장(40자 이내).
반드시 JSON만 출력: {"headline":"","food":{"키워드":"설명"},"item":{"키워드":"설명"},"slang":[{"kw":"","why":""}]}
입력: ${JSON.stringify(payload)}`);
}

// ── 5) HTML 렌더링 ───────────────────────────────────────────────────────────
function render(d) {
  const tag = { food: '푸드', item: '핫 아이템', slang: '유행어' };
  const bgs = ['#F6EDE1', '#F6EDE1', '#F6EDE1'];
  const fmt = (n) => (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : String(n));
  const star = (cls, color, n = 8) => `<svg class="star ${cls}" viewBox="0 0 100 100" aria-hidden="true">${Array.from({ length: n },
    (_, i) => `<rect x="43" y="2" width="14" height="50" rx="7" fill="${color}" transform="rotate(${(i * 360) / n} 50 50)"/>`).join('')}</svg>`;
  const stat = (c) => (c.score != null ? `상대지수 ${c.score} · ▲${c.change}%` : '이번 주 유행어');

  const first = d.cards[0];
  const hero = first
    ? `<div class="art"><div class="arch"></div><div class="half"></div>${star('s1', '#E45F21', 16)}
<div class="one"><small>이번 주 1위</small><b class="${first.kw.length > 6 ? 'long' : ''}">${esc(first.kw)}</b><small>${stat(first)}</small></div></div>`
    : '';

  const top = d.cards.slice(0, 3).map((c, i) => `
<article class="card" style="background:${bgs[i]}">
<div class="row"><span class="tag">${tag[c.cat]}</span><b class="rank">${i + 1}위</b></div>
<h3>${esc(c.kw)}</h3><p>${esc(c.why)}</p>
${c.score != null ? `<div class="row meta"><span>상대지수 ${c.score}</span><span class="up">▲ ${c.change}%</span></div><div class="bar"><i style="width:${Math.min(100, c.score)}%"></i></div>` : ''}
</article>`).join('');

  const rest = d.cards.slice(3).map((c, i) => `
<div class="line"><span class="num">${i + 4}</span>
<div class="name"><b>${esc(c.kw)}</b><small>${tag[c.cat]}${c.score != null ? ` · 상대지수 ${c.score}` : ''}</small></div>
${c.score != null ? `<span class="pct">▲${c.change}%</span>` : ''}</div>`).join('');

  const videos = (d.videos || []).length // 실패/결과 없음 → 코너 통째로 건너뜀
    ? `<section class="sec"><h2>편의점 신상 영상</h2><div class="script">watch now</div><div class="grid">${d.videos
        .map((v, i) => `<a class="vid" href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener"><span class="thumb" style="background:${bgs[(i + 1) % 3]}">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}</span><b>${esc(v.title)}</b><small>${esc(v.channel)} · 조회수 ${fmt(v.views)}</small></a>`).join('')}</div></section>`
    : '';

  const rising = d.google // 실패 시 코너 통째로 건너뜀
    ? `<section class="sec"><h2>지금 구글 급상승</h2><div class="note">보조 지표</div><div class="chips">${d.google
        .map((g, i) => `<span style="background:${['#F6EDE1', '#CFDCE8', '#F6EDE1'][i % 3]}">${esc(g.kw)} <em>${esc(g.traffic)}</em></span>`).join('')}</div></section>`
    : '';

  const season = (d.season || []).length
    ? `<section class="block season"><h2>다가오는 시즌</h2><div class="script">coming soon</div><div class="grid">${d.season
        .map((e, i) => `<div class="card" style="background:${bgs[i % 3]}"><b class="date">${esc(e.label)}</b><small class="dday">${e.left === 0 ? 'D-DAY' : 'D-' + e.left}</small><h4>${esc(e.name)}</h4><p>${esc(e.desc)}</p></div>`).join('')}</div></section>`
    : '';

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>금주의 트렌드</title>
<link rel="preconnect" href="https://cdn.jsdelivr.net">
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" rel="stylesheet">
<style>
*{box-sizing:border-box}
body{margin:0;background:#E7D2BB;color:#2B231D;font-family:Pretendard,Inter,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;word-break:keep-all;overflow-wrap:break-word}
main{max-width:1080px;margin:0 auto;padding:0 24px 24px}
h1,h2,h3,h4{margin:0;font-weight:700;letter-spacing:-.035em}
p{margin:0;font-size:13px;line-height:1.5;color:#4F443A}
header,.row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
header{padding:14px 0 10px}.logo{font-size:17px;font-weight:800;letter-spacing:-.03em;color:#E45F21}.logo br{display:none}
.pill{background:#E45F21;color:#fff;border-radius:99px;padding:7px 14px;font-size:12px;font-weight:600}
.hero{display:flex;gap:12px;align-items:stretch}
.copy{flex:1;background:#A9BFD4;border-radius:12px;padding:20px 24px}
h1{font-size:34px;line-height:1.25}h1 br{display:none}h1 span{white-space:nowrap}
.script{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#B4470F;margin:2px 0 10px}
.copy .script{margin:8px 0 0}.copy p{margin-top:4px}
.art{width:340px;flex:none;background:#E45F21;border-radius:12px;display:flex;align-items:center;justify-content:center;text-align:center;padding:14px}
.arch,.half,.star{display:none}
.one{color:#fff}.one small{display:block;font-size:12px;font-weight:600}.one b{display:block;font-size:34px;line-height:1.2;font-weight:800;letter-spacing:-.04em;margin:2px 0}.one b.long{font-size:26px}
.block{border-radius:12px;padding:14px;margin-top:12px}
.topbox{background:#E45F21}.topbox h2{color:#fff}
.more{background:#A9BFD4}
h2{font-size:19px;margin-bottom:10px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.card{background:#F6EDE1;border-radius:8px;padding:14px;display:flex;flex-direction:column;gap:6px}
.tag{font-size:11px;font-weight:600;border:1px solid #CBB59D;border-radius:99px;padding:2px 9px}.rank{font-size:18px;font-weight:800;color:#E45F21}
h3{font-size:20px;line-height:1.25}.meta{font-size:12px;font-weight:600}.up{color:#B4470F}
.bar{height:4px;border-radius:99px;background:#E7D2BB;overflow:hidden}.bar i{display:block;height:100%;background:#E45F21}
.line{background:#F6EDE1;border-radius:8px;padding:10px 12px;display:flex;align-items:center;gap:10px}
.num{width:26px;height:26px;flex:none;border-radius:50%;background:#E45F21;color:#fff;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center}
.name{flex:1;min-width:0}.name b{display:block;font-size:15px}.name small{display:block;font-size:11px;color:#6E5F52}
.pct{font-size:13px;font-weight:700;color:#B4470F}
.sec{margin-top:12px}.sec h2{display:inline-block;margin:0 8px 8px 0;border-left:4px solid #E45F21;padding-left:8px}.sec .script,.sec .note{display:inline-block;margin:0}.sec .script{color:#B4470F}
.sec .grid{grid-template-columns:repeat(6,minmax(0,1fr))}
.vid{display:block;background:#F6EDE1;border-radius:8px;padding:6px;text-decoration:none;color:inherit}
.thumb{display:block;aspect-ratio:16/9;border-radius:5px;overflow:hidden;background:#CFDCE8!important}.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.vid b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12px;line-height:1.4;margin:6px 2px 2px}.vid small{display:block;font-size:11px;color:#6E5F52;margin:0 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.note{font-size:11px;color:#6E5F52}
.duo{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:12px;margin-top:12px;align-items:stretch}
.duo .sec,.duo .season{margin:0;border-radius:12px;padding:14px}.duo .sec{background:#F6EDE1}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips span{border-radius:99px;padding:6px 11px;font-size:13px;font-weight:600;border:1px solid #E45F21;background:transparent!important}.chips em{font-style:normal;font-size:11px;color:#B4470F}
.season{background:#A9BFD4}.season h2{display:inline-block;margin-right:8px}.season .script{display:inline-block;color:#2B231D;margin:0}
.season .grid{grid-template-columns:1fr;gap:6px}
.season .card{display:grid;grid-template-columns:62px 40px 1fr;align-items:center;gap:0 8px;padding:8px 12px}
.date{grid-row:span 2;font-size:20px;font-weight:800;color:#E45F21}.dday{grid-row:span 2;font-size:11px;font-weight:700}
h4{font-size:14px}.season p{font-size:11px}
footer{font-size:11px;line-height:1.6;color:#6E5F52;padding-top:14px}
@media (max-width:860px){.sec .grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){
main{padding:0 12px 16px}.hero{flex-direction:column;gap:8px}.art{width:100%}.copy{padding:14px 16px}h1{font-size:25px}
.topbox .grid{grid-template-columns:1fr}.topbox .card{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:4px 10px;padding:10px 12px}
.topbox .card>.row:first-child{grid-row:span 3;flex-direction:column-reverse;gap:4px}.topbox h3{font-size:17px}.topbox p{font-size:12px}.topbox .bar{display:none}.topbox .meta{justify-content:flex-start}
.more .grid,.sec .grid{grid-template-columns:repeat(2,minmax(0,1fr))}.line{padding:8px;gap:7px}.pct{font-size:11px}
}
</style></head><body><main>
<header><div class="logo">금주의 <br>트렌드</div><div class="pill">매주 월요일 6시 업데이트</div></header>
<div class="hero"><div class="copy"><h1>이번 주 <br>뜨는 건 <br><span style="color:#E45F21">바로 이것</span></h1><div class="script">hot this week!</div>
<p>${esc(d.headline)}<br>(${d.date} 기준)</p></div>${hero}</div>
${top ? `<section class="block topbox"><h2>TOP ${Math.min(3, d.cards.length)}</h2><div class="grid">${top}</div></section>` : ''}
${rest ? `<section class="block more"><h2>이것도 뜨는 중</h2><div class="grid">${rest}</div></section>` : ''}
${videos}${rising || season ? `<div class="duo">${rising}${season}</div>` : ''}
<footer>상대지수는 네이버 데이터랩이 제공하는 상대 지표이며 실제 검색 횟수가 아닙니다. 출처: 네이버 데이터랩 · 유튜브 · 구글 트렌드(보조).<br>일부 링크는 제휴 링크일 수 있으며 구매 시 운영자가 수수료를 받을 수 있습니다.</footer>
</main></body></html>`;
}

// ── 버전 2 디자인 (핑크 콜라주) → docs/v2.html ───────────────────────────────
function renderV2(d) {
  const tag = { food: '푸드', item: '핫 아이템', slang: '유행어' };
  const fmt = (n) => (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : String(n));
  const dots = () => {
    const c = ['#CC3A24', '#6F7A43', '#F7E6E2', '#E8B04B', '#8DA7C4', '#9C7752'];
    return `<span class="dots" aria-hidden="true">${Array.from({ length: 18 }, (_, i) =>
      `<i style="left:${28 + ((i * 37 + 7) % 69)}%;top:${(i * 53 + 11) % 82}%;width:${7 + (i % 4) * 3}px;background:${c[i % c.length]}"></i>`).join('')}</span>`;
  };
  const videos = d.videos || [];
  const link = (v) => `href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener"`;
  const img = (src) => (src ? `<img src="${esc(src)}" alt="" loading="lazy">` : '');
  const top = videos[0];

  const photo = top
    ? `<a class="tile photo" ${link(top)}><span class="shot">${img(top.thumb.replace('mqdefault', 'hqdefault'))}</span><span class="over">hot this week</span><span class="cap">${esc(top.title)}</span></a>`
    : `<div class="tile photo"><span class="shot">${dots()}</span><span class="over">hot this week</span></div>`;

  const heads = d.cards.slice(0, 2); // 상단에는 1·2위
  const pair = heads.length
    ? `<div class="pair">${heads.map((c, i) => `<div class="tile one"><em>no. ${i + 1}</em><b class="${c.kw.length > 6 ? 'long' : ''}">${esc(c.kw)}</b><p>${esc(c.why)}</p><small>${tag[c.cat]}${c.score != null ? ` · 상대지수 ${c.score} · ▲${c.change}%` : ''}</small></div>`).join('')}</div>`
    : '';

  const list = d.cards.slice(2).map((c, i) => `
<li><em>${i + 3}</em><span class="name"><b>${esc(c.kw)}</b><small>${tag[c.cat]}${c.score != null ? ` · 상대지수 ${c.score}` : ''}</small></span>${c.score != null ? `<span class="pct">▲${c.change}%</span>` : ''}</li>`).join('');

  const clips = videos.length
    ? `<section class="tile clips">${dots()}<h2>편의점 신상 <i>scenes</i></h2><div class="row6">${videos
        .map((v) => `<a class="pola" ${link(v)}><span class="shot">${img(v.thumb)}</span><b>${esc(v.title)}</b><small>${esc(v.channel)} · 조회수 ${fmt(v.views)}</small></a>`).join('')}</div></section>`
    : '';

  const rising = d.google
    ? `<section class="tile rising"><h2>지금 구글 급상승 <i>now</i></h2><div class="chips">${d.google
        .map((g) => `<span>${esc(g.kw)} <small>${esc(g.traffic)}</small></span>`).join('')}</div></section>`
    : '';

  const season = (d.season || []).length
    ? `<section class="tile season"><h2>다가오는 시즌 <i>next</i></h2>${d.season
        .map((e) => `<div class="when"><em>${esc(e.label)}</em><span><b>${esc(e.name)}</b><small>${esc(e.desc)}</small></span><i>${e.left === 0 ? 'D-DAY' : 'D-' + e.left}</i></div>`).join('')}</section>`
    : '';

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>This Week's Pick</title>
<link href="https://fonts.googleapis.com/css2?family=Bodoni+Moda:ital,opsz,wght@0,6..96,500;1,6..96,500&family=Noto+Serif+KR:wght@900&display=swap" rel="stylesheet">
<link href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" rel="stylesheet">
<style>
*{box-sizing:border-box}
body{margin:0;background:#9C7752;color:#A92F1D;font-family:Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;letter-spacing:-.02em;word-break:keep-all;overflow-wrap:break-word}
main{max-width:1080px;margin:0 auto;padding:12px}
h1,h2,.one b{font-family:'Noto Serif KR',Batang,serif;font-weight:900;margin:0;letter-spacing:-.06em}
em,.over,h2 i{font-family:'Bodoni Moda','Times New Roman',serif;font-style:italic;font-weight:500;letter-spacing:-.02em}
p{margin:0}a{color:inherit;text-decoration:none}
.tile{background:#F2AEB6;position:relative;min-width:0}
header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:12px 20px}
header small{font-size:11px;font-weight:600}header small:last-child{text-align:right}
h1{font-size:38px;line-height:1.1;color:#CC3A24;text-align:center}
.lead{display:grid;grid-template-columns:1.25fr 1fr;gap:10px;margin-top:10px}
.photo{display:flex;flex-direction:column}
.photo .shot{display:block;position:relative;flex:1;min-height:250px;background:#6F7A43;overflow:hidden}
.photo .shot img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.over{position:absolute;left:0;right:0;bottom:30px;text-align:center;font-size:52px;line-height:1;color:#F7C3C9;text-shadow:0 1px 8px rgba(0,0,0,.35);white-space:nowrap}
.cap{display:block;padding:9px 14px;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pair{display:grid;grid-auto-rows:1fr;gap:10px;min-width:0}
.one{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:4px;padding:12px 16px}
.one+.one{background:#F7E6E2}
.one em{font-size:19px}.one b{font-size:34px;line-height:1.15;color:#CC3A24}.one b.long{font-size:27px}
.one p{font-size:13px;font-weight:600}.one small{font-size:11px;border-top:1px solid #CC3A24;padding-top:5px;margin-top:2px}
.rank{margin-top:10px;background:#F7E6E2;padding:8px 20px}
.rank ol{list-style:none;margin:0;padding:0;columns:2;column-gap:32px}
.rank li{break-inside:avoid;display:flex;align-items:center;gap:12px;padding:6px 0;border-bottom:1px solid #E6A9A0}
.rank em{font-size:30px;line-height:1;width:30px;flex:none;text-align:center;color:#CC3A24}
.name{flex:1;min-width:0}.name b{display:block;font-size:16px;color:#2F211C}.name small{display:block;font-size:11px;color:#85604F}
.pct{font-size:13px;font-weight:700;color:#CC3A24}
h2{font-size:21px;margin-bottom:10px;color:#CC3A24}h2 i{font-size:18px;font-weight:500;letter-spacing:0}
.clips{margin-top:10px;padding:14px 16px 16px}
.dots{position:absolute;inset:0;pointer-events:none;overflow:hidden}.dots i{position:absolute;aspect-ratio:1;border-radius:50%}
.clips h2,.row6{position:relative}
.row6{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
.pola{display:block;background:#FFFBF7;padding:6px 6px 8px;box-shadow:0 3px 10px rgba(90,35,20,.18);transform:rotate(-2deg);color:#2F211C}
.pola:nth-child(even){transform:rotate(2deg)}.pola:hover,.pola:focus-visible{transform:none}
.pola .shot{display:block;aspect-ratio:1;background:#B7BC93;overflow:hidden}.pola img{width:100%;height:100%;object-fit:cover;display:block}
.pola b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:11.5px;line-height:1.4;margin-top:6px}
.pola small{display:block;font-size:10px;color:#85604F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.duo{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:10px;margin-top:10px}
.duo .tile{padding:14px 20px}
.rising{background:#6F7A43;color:#F7E6E2}.rising h2{color:#F7C3C9}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chips span{border:1px solid #F7C3C9;border-radius:99px;padding:6px 11px;font-size:13px;font-weight:600}
.when{display:flex;align-items:center;gap:12px;padding:7px 0;border-top:1px solid #CC3A24}
.when em{font-size:26px;width:64px;flex:none}.when span{flex:1;min-width:0}.when b{display:block;font-size:14px}.when small{display:block;font-size:11px;color:#6E2A1D}
.when>i{font-style:normal;font-size:11px;font-weight:700}
footer{font-size:11px;line-height:1.6;color:#FFF6F0;padding:10px 4px}
@media (max-width:860px){.row6{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){
main{padding:8px}header{grid-template-columns:1fr;text-align:center;gap:2px}header small:last-child{text-align:center}h1{font-size:30px}
.lead{grid-template-columns:1fr}.photo .shot{min-height:190px}.over{font-size:38px}.pair{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}.one{padding:12px 8px}.one b{font-size:27px}.one b.long{font-size:21px}
.rank{padding:4px 14px}.rank ol{columns:1}.row6{grid-template-columns:repeat(2,minmax(0,1fr))}
}
</style></head><body><main>
<header class="tile"><small>weekly trend · ${d.date}</small><h1>This Week's Pick</h1><small>매주 월요일 6시 업데이트</small></header>
<div class="lead"${pair ? '' : ' style="grid-template-columns:1fr"'}>${photo}${pair}</div>
${list ? `<section class="tile rank"><ol>${list}</ol></section>` : ''}
${clips}${rising || season ? `<div class="duo">${rising}${season}</div>` : ''}
<footer>${esc(d.headline)}. 상대지수는 네이버 데이터랩이 제공하는 상대 지표이며 실제 검색 횟수가 아닙니다. 출처: 네이버 데이터랩 · 유튜브 · 구글 트렌드(보조).<br>일부 링크는 제휴 링크일 수 있으며 구매 시 운영자가 수수료를 받을 수 있습니다.</footer>
</main></body></html>`;
}

// ── main ────────────────────────────────────────────────────────────────────
(async () => {
  const out = { date: TODAY, headline: '', cards: [], google: null, season: [], videos: [] };
  const raw = { food: [], item: [], yt: [] };

  let popular = [];
  try { popular = await youtubePopular(); raw.yt = popular.map((v) => v.title); } catch (e) { log('유튜브 실패, 건너뜀:', e.message); }
  if (popular.length) { try { out.videos = await youtubeFood(popular); } catch (e) { log('유튜브 푸드 코너 실패, 건너뜀:', e.message); } }
  try { out.google = await googleRising(); } catch (e) { log('구글 급상승 실패 → 코너 숨김:', e.message); }
  try { out.season = seasonEvents(3); } catch (e) { log('시즌 코너 실패, 건너뜀:', e.message); }

  // 이번 주 새 후보 자동 추가 (실패하면 상시 풀만 사용)
  let extra = { food: [], item: [] };
  try { extra = await candidates({ youtubeTitles: raw.yt, googleRising: out.google }); } catch (e) { log('후보 자동 추출 실패, 상시 풀만 사용:', e.message); }
  for (const cat of ['food', 'item']) {
    const pool = [...new Set([...(extra[cat] || []), ...SEEDS[cat]])].slice(0, 40);
    try { raw[cat] = await naverRank(pool); } catch (e) { log(`네이버 ${cat} 실패, 건너뜀:`, e.message); }
  }

  if (!raw.food.length && !raw.item.length) { log('핵심 데이터 없음 → 기존 페이지 유지'); process.exit(0); }

  let ai = { headline: '', food: {}, item: {}, slang: [] };
  try {
    ai = await claudeSummarize({ food: raw.food, item: raw.item, youtubeTitles: raw.yt, googleRising: out.google });
  } catch (e) { log('Claude 요약 실패 → 설명 없이 진행:', e.message); }

  out.headline = ai.headline || '이번 주 가장 많이 찾은 푸드·유행어·아이템';
  for (const cat of ['food', 'item'])
    for (const r of raw[cat]) out.cards.push({ cat, kw: r.kw, why: ai[cat]?.[r.kw] || (r.change >= 100 ? `지난주보다 ${Math.round(r.change / 100 * 10) / 10}배 이상 검색이 늘었어요.` : `지난주보다 검색이 ${r.change}% 늘었어요.`), score: r.score, change: r.change });
  for (const s of ai.slang || []) out.cards.push({ cat: 'slang', kw: s.kw, why: s.why, score: null, change: 0 });
  out.cards.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  out.cards = out.cards.slice(0, 9); // 최대 9개, 조건 충족 항목이 적으면 있는 만큼만

  fs.mkdirSync(path.join(DOCS, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DOCS, 'data', `${TODAY}.json`), JSON.stringify(out, null, 2));
  fs.writeFileSync(path.join(DOCS, 'index.html'), render(out));
  fs.writeFileSync(path.join(DOCS, 'v2.html'), renderV2(out));
  log('완료', TODAY, `카드 ${out.cards.length}개`, out.google ? '' : '(구글 코너 생략)');
})().catch((e) => { console.error(e); process.exit(1); });
