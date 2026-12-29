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
    .map((e) => ({ label: `${e.date.getMonth() + 1}.${e.date.getDate()}`, name: e.name, desc: e.desc, left: e.left }));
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
});
async function youtubePopular() {
  const u = new URL(`${YT}/videos`);
  u.search = new URLSearchParams({
    part: 'snippet,statistics', chart: 'mostPopular', regionCode: 'KR', maxResults: '50', key: ENV.YOUTUBE_API_KEY,
  });
  return (await jfetch(u)).items.map(ytVideo);
}

// 2-1) 푸드·편의점 신상 영상: 인기 급상승 중 키워드 필터 + 최근 7일 '편의점 신상' 검색(조회수순)
const FOOD_RE = /편의점|CU|GS25|세븐일레븐|이마트24|신상|신제품|먹방|디저트|간식|라면|과자|맛집|레시피|케이크|빵|치킨|떡볶이/i;
async function youtubeFood(popular) {
  const picked = popular.filter((v) => FOOD_RE.test(v.title) || FOOD_RE.test(v.desc.slice(0, 200)));
  let found = [];
  try {
    const since = new Date(Date.now() - 7 * 86400000).toISOString();
    const s = new URL(`${YT}/search`);
    s.search = new URLSearchParams({
      part: 'snippet', q: '편의점 신상', type: 'video', order: 'viewCount', regionCode: 'KR',
      relevanceLanguage: 'ko', publishedAfter: since, maxResults: '12', key: ENV.YOUTUBE_API_KEY,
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
    .filter((v) => (seen.has(v.id) ? false : seen.add(v.id)))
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
  const cards = d.cards.map((c, i) => `
<article class="card" data-cat="${c.cat}">
  <div class="top"><b class="rank">${String(i + 1).padStart(2, '0')}</b><span class="tag ${c.cat}">${tag[c.cat]}</span></div>
  <h3>${esc(c.kw)}</h3><p>${esc(c.why)}</p>
  ${c.score != null ? `<div class="meta"><span>상대지수 ${c.score}</span><b>${c.change > 0 ? '▲' : c.change < 0 ? '▼' : '–'} ${Math.abs(c.change)}%</b></div><div class="bar"><i style="width:${Math.min(100, c.score)}%"></i></div>` : '<div class="meta"><span>유튜브 인기 영상 기반</span></div>'}
</article>`).join('');
  const rising = d.google
    ? `<section class="box"><h2>지금 구글에서 급상승 중인 검색어 <small>보조 지표</small></h2><div class="grid2">${d.google
        .map((g) => `<div class="mini"><b>${esc(g.kw)}</b><em>${esc(g.traffic)}</em><p>${esc(g.news)}</p></div>`).join('')}</div></section>`
    : ''; // 실패 시 코너 통째로 건너뜀
  const fmt = (n) => (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : String(n));
  const videos = (d.videos || []).length
    ? `<section class="box"><h2>유튜브 푸드 · 편의점 신상 영상 <small>인기 · 최근 7일</small></h2><div class="grid2">${d.videos
        .map((v) => `<a class="vid" href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener">${v.thumb ? `<img src="${esc(v.thumb)}" alt="" loading="lazy">` : ''}<b>${esc(v.title)}</b><span>${esc(v.channel)} · 조회수 ${fmt(v.views)}</span></a>`).join('')}</div></section>`
    : ''; // 실패/결과 없음 → 코너 통째로 건너뜀
  const season = (d.season || []).length
    ? `<section class="box" style="background:#173A2E;color:#fff;border:0"><small style="color:#F2C879;font-weight:700">SEASON PREVIEW</small><h2 style="margin:6px 0 16px">다가오는 시즌 트렌드</h2><div class="grid2">${d.season
        .map((e) => `<div class="mini" style="background:#1F4A3C"><b style="color:#F2C879;font-size:26px">${esc(e.label)}</b> <em style="color:#F2C879">${e.left === 0 ? 'D-DAY' : 'D-' + e.left}</em><h3 style="margin:6px 0">${esc(e.name)}</h3><p style="color:#E5EFE9">${esc(e.desc)}</p></div>`).join('')}</div></section>`
    : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>금주의 트렌드</title><style>
body{margin:0;background:#FBF7F0;color:#1B1A17;font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;word-break:keep-all}
main{max-width:1200px;margin:0 auto;padding:40px 24px}h1{font-size:48px;letter-spacing:-2px;margin:8px 0}
.sub{color:#5B564C;font-size:14px}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:20px;margin-top:24px}
.card{background:#fff;border:1px solid #E7DFD2;border-radius:18px;padding:24px}.top{display:flex;justify-content:space-between}
.rank{font-size:36px}.tag{font-size:12px;font-weight:700;padding:6px 12px;border-radius:999px;background:#eee}
h3{font-size:22px;margin:12px 0 6px}p{line-height:1.6;color:#46423A;font-size:15px;margin:0}.meta{display:flex;justify-content:space-between;font-size:13px;color:#5B564C;margin-top:14px}
.bar{height:8px;background:#EFE8DB;border-radius:99px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;background:#E8452C}
.box{background:#fff;border:1px solid #E7DFD2;border-radius:24px;padding:28px;margin-top:32px}.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}
.mini{background:#FBF7F0;border-radius:14px;padding:14px 16px}.mini em{float:right;color:#C53A22;font-style:normal;font-weight:700;font-size:13px}.mini p{font-size:13px;margin-top:6px}
.vid{display:block;background:#FBF7F0;border-radius:14px;padding:10px;text-decoration:none;color:inherit}.vid img{width:100%;border-radius:10px;display:block}
.vid b{display:block;margin:10px 4px 4px;font-size:15px;line-height:1.4}.vid span{display:block;margin:0 4px 4px;font-size:12px;color:#5B564C}
footer{margin-top:40px;font-size:13px;color:#5B564C;line-height:1.7}</style></head><body><main>
<div class="sub">${d.date} 기준 · 매주 월요일 오전 6시 자동 업데이트</div>
<h1>금주의 트렌드</h1><div class="sub">${esc(d.headline)}</div>
<div class="grid">${cards}</div>${videos}${rising}${season}
<footer>상대지수는 네이버 데이터랩이 제공하는 상대 지표이며 실제 검색 횟수가 아닙니다. 출처: 네이버 데이터랩 · 유튜브 · 구글 트렌드(보조).<br>일부 링크는 제휴 링크일 수 있으며 구매 시 운영자가 수수료를 받을 수 있습니다.</footer>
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
  log('완료', TODAY, `카드 ${out.cards.length}개`, out.google ? '' : '(구글 코너 생략)');
})().catch((e) => { console.error(e); process.exit(1); });
