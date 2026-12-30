// scripts/build.js  —  Node 20+, 외부 패키지 없음
// 실행: node scripts/build.js  →  docs/index.html, docs/data/YYYY-MM-DD.json 생성
//
// 목적: 편의점 꿀조합 영상 아이디어를 한 화면에서 확인 (무료 API만 사용)
// 원칙: 코너별로 try/catch. 꿀조합 영상을 하나도 못 가져오면 기존 페이지를 유지한다.

const fs = require('fs');
const path = require('path');

const ENV = process.env;
const DOCS = path.join(__dirname, '..', 'docs');
const KST = new Date(Date.now() + 9 * 3600 * 1000);
const TODAY = KST.toISOString().slice(0, 10);

// ── 1) 편의점 재료 사전: [대표 이름, 제목에서 찾을 표현] ─────────────────────────
// 영상 제목에 이 말이 몇 개의 영상에 나오는지 세어 '자주 나온 재료·조합'을 만듭니다.
const INGREDIENTS = [
  ['불닭', /불닭/], ['라면', /라면|컵면|짜파게티|너구리/], ['삼각김밥', /삼각김밥|삼김/], ['김밥', /(?<!삼각)김밥/],
  ['치즈', /치즈/], ['떡볶이', /떡볶이|떡뽁이/], ['소시지', /소시지|소세지|후랑크|프랑크/], ['핫바', /핫바/],
  ['닭가슴살', /닭가슴살|닭 가슴살/], ['계란', /계란|달걀|반숙란/], ['마요네즈', /마요/], ['만두', /만두/],
  ['즉석밥', /햇반|즉석밥|컵밥/], ['김치', /김치|볶음김치/], ['참치', /참치/], ['스팸', /스팸/], ['어묵', /어묵|오뎅/],
  ['마라', /마라/], ['로제', /로제/], ['까르보', /까르보/], ['파스타', /파스타/], ['우동', /우동/],
  ['도시락', /도시락/], ['샌드위치', /샌드위치/], ['햄버거', /햄버거|버거/], ['핫도그', /핫도그/], ['치킨', /치킨/], ['족발', /족발/],
  ['빵', /빵/], ['케이크', /케이크|케익/], ['크림', /크림(?!파스타)/], ['아이스크림', /아이스크림|아스크림/], ['요거트', /요거트|요구르트|그릭/],
  ['우유', /우유/], ['초코', /초코|초콜릿|초콜렛/], ['쿠키', /쿠키/], ['젤리', /젤리/], ['약과', /약과/], ['두바이', /두바이|두쫀쿠/],
  ['말차', /말차/], ['피스타치오', /피스타치오/], ['딸기', /딸기/], ['바나나', /바나나/], ['감자칩', /감자칩|포테토칩|포카칩/],
  ['콜라', /콜라/], ['사이다', /사이다/], ['커피', /커피|라떼/], ['하이볼', /하이볼/], ['맥주', /맥주/], ['얼음컵', /얼음컵/],
];

// 네이버 검색 급상승을 확인할 편의점 먹거리 후보 (상시 + 계절). 월에 따라 자동으로 바뀝니다.
const SEED_BASE = ['삼각김밥', '컵라면', '불닭볶음면', '편의점 도시락', '컵밥', '닭가슴살', '핫바', '소시지', '반숙란', '컵떡볶이',
  '편의점 디저트', '크림빵', '푸딩', '요거트', '바나나우유', '얼음컵', '하이볼', '컵커피', '스트링치즈', '감자칩'];
const SEED_SEASON = [
  [[3, 4, 5], ['딸기 샌드위치', '말차', '벚꽃 디저트', '생크림빵', '봄 도시락', '제로 음료', '그릭요거트', '쑥 디저트']],
  [[6, 7, 8], ['빙수', '아이스크림', '냉면', '콩국수', '비빔면', '수박', '아이스커피', '초당옥수수']],
  [[9, 10, 11], ['밤 디저트', '고구마', '단호박', '어묵', '호빵', '빼빼로', '약과', '햅쌀']],
  [[12, 1, 2], ['호빵', '어묵', '군고구마', '붕어빵', '딸기 디저트', '핫초코', '뱅쇼', '국물 라면']],
];
const ANCHOR = '편의점'; // 모든 조회 묶음에 함께 넣어, 서로 다른 묶음의 검색량을 같은 잣대로 비교

const log = (...a) => console.log('[build]', ...a);
const jfetch = async (url, opt) => {
  const r = await fetch(url, opt);
  if (!r.ok) {
    const body = (await r.text().catch(() => '')).slice(0, 300); // 거절 이유를 로그에 남김
    throw new Error(`${r.status} ${url.slice(0, 60)} ${body}`);
  }
  return r.json();
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── 1-1) 네이버 검색어 트렌드: 지난주보다 검색이 늘어난 편의점 먹거리 (증가율 순) ────
async function naverRising(words, anchor) {
  const end = new Date(KST); end.setDate(end.getDate() - 1);
  const start = new Date(end); start.setDate(start.getDate() - 13); // 최근 2주
  const f = (d) => d.toISOString().slice(0, 10);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const list = [];
  for (let i = 0; i < words.length; i += 4) {
    const grp = [anchor, ...words.slice(i, i + 4)];
    // 공식 데이터랩(검색어트렌드) 키가 있으면 우선 사용, 없으면 API HUB 사용
    const hub = !ENV.NAVER_CLIENT_ID && !!ENV.NAVER_HUB_ID;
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
    // 검색이 없는 날은 응답에서 빠지므로 날짜로 맞춰 0으로 계산
    const days = Array.from({ length: 14 }, (_, k) => f(new Date(start.getTime() + k * 86400000)));
    const series = (title) => {
      const m = new Map((j.results.find((r) => r.title === title)?.data || []).map((d) => [d.period, d.ratio]));
      return days.map((d) => m.get(d) || 0);
    };
    const base = avg(series(anchor).slice(-7));
    if (!base) continue;
    for (const w of grp.slice(1)) {
      const v = series(w);
      const cur = avg(v.slice(-7)), prev = avg(v.slice(0, 7));
      const index = (cur / base) * 100; // 기준어(편의점 등) 검색량 = 100
      if (index < 5 || !prev) continue; // 검색량이 너무 적은 말(상대지수 5 미만) 제외
      const change = Math.round(((cur - prev) / prev) * 100);
      if (change >= 10) list.push({ kw: w, index: Math.round(index), change });
    }
  }
  return list.sort((a, b) => b.change - a.change).slice(0, 8);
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
    [12, 24, '크리스마스 이브', '편의점 케이크·치킨·파티 안주 조합'],
    [12, 31, '송년 · 카운트다운', '홈파티 안주·하이볼·논알코올 조합'],
    [1, 1, '새해 시작', '떡국·만두 간편식, 새해 첫 끼 조합'],
    [2, 14, '밸런타인데이', '초콜릿·딸기 디저트 만들기 조합'],
    [3, 1, '삼일절 연휴 · 봄맞이', '나들이 도시락·봄 디저트 조합'],
    [3, 14, '화이트데이', '사탕·젤리·디저트 선물 조합'],
    [5, 5, '어린이날 · 가정의 달', '피크닉 간식·아이 간식 조합'],
    [11, 11, '빼빼로데이', '빼빼로 활용 디저트 조합'],
  ];
  const list = [];
  for (let k = 0; k < 400; k++) { // 음력 기준 명절: 앞으로 400일 안에서 찾음
    const d = new Date(today.getTime() + k * 86400000);
    const l = lunarDate(d);
    if (l && l.m === 1 && l.d === 1) list.push({ date: d, name: '설 연휴', desc: '명절 남은 음식 활용, 귀성길 간식 조합' });
    if (l && l.m === 8 && l.d === 15) list.push({ date: d, name: '추석 연휴', desc: '명절 남은 음식 활용, 귀성길 간식 조합' });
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

// ── 2) 유튜브 ──────────────────────────────────────────────────────────────────
const YT = 'https://www.googleapis.com/youtube/v3';
const ytGet = (name, params) => {
  const u = new URL(`${YT}/${name}`);
  u.search = new URLSearchParams({ ...params, key: ENV.YOUTUBE_API_KEY });
  return jfetch(u);
};
const ytVideo = (v) => ({
  id: v.id.videoId || v.id,
  title: v.snippet.title,
  channel: v.snippet.channelTitle,
  channelId: v.snippet.channelId,
  published: v.snippet.publishedAt,
  views: Number(v.statistics?.viewCount || 0),
  thumb: v.snippet.thumbnails?.medium?.url || '',
  desc: v.snippet.description || '',
  category: v.snippet.categoryId || '',
});

// 검색어 여러 개의 최근 영상을 모아 상세 정보까지 가져옴 (검색 1회 = 할당량 100, 하루 무료 10,000)
async function youtubeSearch(queries, days) {
  const publishedAfter = new Date(Date.now() - days * 86400000).toISOString();
  const ids = new Set();
  for (const q of queries) {
    try {
      const s = await ytGet('search', { part: 'snippet', q, type: 'video', order: 'viewCount', regionCode: 'KR', relevanceLanguage: 'ko', publishedAfter, maxResults: '50' });
      s.items.forEach((i) => i.id.videoId && ids.add(i.id.videoId));
    } catch (e) { log(`유튜브 검색 실패(${q}):`, e.message); }
  }
  const all = [...ids];
  const out = [];
  for (let i = 0; i < all.length; i += 50)
    out.push(...(await ytGet('videos', { part: 'snippet,statistics', id: all.slice(i, i + 50).join(',') })).items.map(ytVideo));
  return out;
}

// 영상 선별: 제목을 기준으로, 음악·게임·뉴스·사건 영상은 제외
const CVS_RE = /편의점|(?<![A-Za-z])CU(?![A-Za-z])|GS25|GS ?25|세븐일레븐|이마트24/; // CU는 단독 단어만
const COMBO_RE = /꿀조합|조합|레시피|꿀팁|만들기|만들어|먹는 ?법|먹는 방법|모디슈머/;
const NEW_RE = /신상|신제품|새로 나온|출시/;
const EAT_RE = /음식|음료|디저트|간식|라면|과자|빵|케이크|아이스크림|커피|우유|치킨|떡볶이|도시락|김밥|젤리|초콜릿|초코|버거|샌드위치|먹/;
const SKIP_RE = /사건|난동|절도|폭행|강도|주식|주가|창업|알바 ?(후기|브이로그)|플레이리스트|playlist|official|M\/V/i;
const SKIP_CATEGORY = new Set(['1', '10', '17', '20', '25']); // 영화, 음악, 스포츠, 게임, 뉴스
const usable = (v) => !SKIP_CATEGORY.has(v.category) && !/ - Topic$/.test(v.channel) && !SKIP_RE.test(v.title);
const hasIngredient = (title) => INGREDIENTS.some(([, re]) => re.test(title));
const isCombo = (v) => usable(v) && (
  (CVS_RE.test(v.title) && (COMBO_RE.test(v.title) || hasIngredient(v.title))) ||
  (COMBO_RE.test(v.title) && CVS_RE.test(v.desc.slice(0, 300))));
const isNewItem = (v) => usable(v) && CVS_RE.test(v.title) && NEW_RE.test(v.title) && (EAT_RE.test(v.title) || /편의점/.test(v.title));

// 2-1) 꿀조합 영상: 최근 14일, 하루 평균 조회수 순 (한 채널 최대 2개)
async function youtubeCombos() {
  const found = (await youtubeSearch(['편의점 꿀조합', '편의점 레시피', '편의점 조합'], 14)).filter(isCombo)
    .map((v) => ({ ...v, daily: Math.round(v.views / Math.max(1, (Date.now() - new Date(v.published)) / 86400000)) }))
    .sort((a, b) => b.daily - a.daily);
  const perChannel = {};
  const top = found.filter((v) => (perChannel[v.channelId] = (perChannel[v.channelId] || 0) + 1) <= 2).slice(0, 9);
  if (top.length) {
    try { // 구독자 대비 조회수: 채널 힘이 아니라 소재가 터진 영상인지 가늠
      const c = await ytGet('channels', { part: 'statistics', id: [...new Set(top.map((v) => v.channelId))].join(',') });
      const subs = new Map(c.items.map((x) => [x.id, x.statistics.hiddenSubscriberCount ? 0 : Number(x.statistics.subscriberCount)]));
      top.forEach((v) => { const n = subs.get(v.channelId); v.ratio = n ? Math.round((v.views / n) * 10) / 10 : null; });
    } catch (e) { log('구독자 수 조회 실패, 건너뜀:', e.message); }
  }
  return { top: top.map(({ desc, category, channelId, ...v }) => v), all: found };
}

// 2-2) 편의점 신상 영상: 최근 7일, 조회수 순
async function youtubeNewItems() {
  return (await youtubeSearch(['편의점 신상'], 7)).filter(isNewItem)
    .sort((a, b) => b.views - a.views).slice(0, 6)
    .map(({ id, title, channel, views, thumb }) => ({ id, title, channel, views, thumb }));
}

// ── 3) 재료 집계: 몇 개의 영상 제목에 나왔는지 (한 영상은 1번만 셈) ───────────────
function countIngredients(videos) {
  const count = {}, pair = {};
  for (const v of videos) {
    const hit = INGREDIENTS.filter(([, re]) => re.test(v.title)).map(([name]) => name);
    hit.forEach((a, i) => {
      count[a] = (count[a] || 0) + 1;
      hit.slice(i + 1).forEach((b) => { pair[`${a} + ${b}`] = (pair[`${a} + ${b}`] || 0) + 1; });
    });
  }
  const sort = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([kw, n]) => ({ kw, count: n }));
  return { ingredients: sort(count).slice(0, 12), pairs: sort(pair).filter((p) => p.count >= 2).slice(0, 8), counts: count };
}

// 3-1) 사전에 없는 '새 단어': 서로 다른 채널 2곳 이상, 영상 3개 이상 제목에 반복된 말
const STOPWORDS = new Set(('편의점 꿀조합 조합 레시피 신상 신제품 먹방 리뷰 추천 음식 간식 요리 만들기 만드는 먹는 먹는법 방법 꿀팁 진짜 정말 요즘 이거 저거 그냥 ' +
  '세븐일레븐 이마트24 편의점음식 편의점꿀조합 편의점레시피 편의점신상 편의점먹방 shorts short 쇼츠 asmr mukbang food korean 최고 역대급 대박 초간단 간단 ' +
  '만들어 먹어 먹은 먹고 먹기 가장 제일 이게 근데 완전 직접 오늘 이번 하는 있는 없는 해서 가지 사람 화제 유행 인기 다이어트 야식 혼밥 브이로그 일상').split(' '));
function newWords(videos) {
  const seen = {};
  for (const v of videos)
    for (const w of new Set((v.title.match(/[가-힣]{2,8}/g) || []).map((x) => x.replace(/(으로|에서|이랑|하고|은|는|을|를|의|에|도)$/, '')))) {
      if (w.length < 2 || STOPWORDS.has(w) || CVS_RE.test(w) || hasIngredient(w)) continue;
      (seen[w] ||= []).push(v.channelId);
    }
  return Object.entries(seen).filter(([, c]) => c.length >= 3 && new Set(c).size >= 2)
    .sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([kw, c]) => ({ kw, count: c.length }));
}

// 3-2) 지난 기록: 오늘보다 이전 날짜 중 가장 최근 결과 (NEW 표시·증감 비교용)
function previousData() {
  try {
    const dir = path.join(DOCS, 'data');
    for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x) && x < `${TODAY}.json`).sort().reverse()) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (j.combos?.length) return j;
    }
  } catch (e) { /* 첫 실행 */ }
  return null;
}

// ── 5) HTML 렌더링 ───────────────────────────────────────────────────────────
const man = (n) => (n >= 10000 ? `${(n / 10000).toFixed(n >= 100000 ? 0 : 1)}만` : String(n));
const vlink = (v) => `href="https://www.youtube.com/watch?v=${esc(v.id)}" target="_blank" rel="noopener"`;
const vimg = (src) => (src ? `<img src="${esc(src)}" alt="" loading="lazy">` : '');
const vstat = (v) => `하루 ${man(v.daily)}회 · 누적 ${man(v.views)}${v.ratio >= 1 ? ` · 구독자의 ${v.ratio}배` : ''}`;
const newMark = (x) => (x.isNew ? '<em class="new">NEW</em>' : '');
const diff = (x) => (x.isNew ? '<em class="new">NEW</em>' : x.delta ? `<em class="delta">${x.delta > 0 ? '▲' : '▼'}${Math.abs(x.delta)}</em>` : '');
const FOOT = '재료·조합 숫자는 최근 14일 꿀조합 영상 제목에 등장한 영상 수입니다. 검색 증감은 네이버 검색어 트렌드 기준 지난주 대비이며 실제 검색 횟수가 아닙니다. 출처: 유튜브 · 네이버 데이터랩.';

function render(d) {
  const top = d.ingredients[0];
  const hero = top
    ? `<div class="art"><div class="one"><small>이번 주 재료 1위</small><b>${esc(top.kw)}</b><small>꿀조합 영상 ${top.count}개에 등장</small>${d.pairs[0] ? `<small>많이 나온 조합: ${esc(d.pairs[0].kw)}</small>` : ''}</div></div>`
    : '';
  const top3 = d.combos.slice(0, 3).map((v, i) => `
<a class="card" ${vlink(v)}><span class="thumb">${vimg(v.thumb)}</span><div class="row"><span class="tag">${esc(v.channel)}</span><b class="rank">${newMark(v)} ${i + 1}위</b></div>
<h4>${esc(v.title)}</h4><div class="meta up">${vstat(v)}</div></a>`).join('');
  const rest = d.combos.slice(3).map((v, i) => `
<a class="line" ${vlink(v)}><span class="num">${i + 4}</span><span class="mini">${vimg(v.thumb)}</span><span class="name"><b>${esc(v.title)}</b><small>${vstat(v)}</small></span>${newMark(v)}</a>`).join('');
  const chip = (x) => `<span>${esc(x.kw)} <em>${x.count}</em> ${diff(x)}</span>`;
  const ingr = d.ingredients.length
    ? `<section class="sec"><h2>자주 나온 재료</h2><div class="note">숫자 = 영상 수</div><div class="chips">${d.ingredients.map(chip).join('')}</div>
${d.pairs.length ? `<h4 class="sub">함께 나온 조합</h4><div class="chips">${d.pairs.map(chip).join('')}</div>` : ''}
${d.words.length ? `<h4 class="sub">새로 자주 보이는 말</h4><div class="chips">${d.words.map(chip).join('')}</div>` : ''}</section>`
    : '';
  const search = d.cards.length
    ? `<section class="sec"><h2>검색이 늘어난 먹거리</h2><div class="note">지난주 대비</div><div class="chips">${d.cards.map((c) => `<span>${esc(c.kw)} <em>▲${c.change}%</em></span>`).join('')}</div></section>`
    : '';
  const videos = d.videos.length
    ? `<section class="sec"><h2>편의점 신상 영상</h2><div class="script">watch now</div><div class="grid">${d.videos
        .map((v) => `<a class="vid" ${vlink(v)}><span class="thumb">${vimg(v.thumb)}</span><b>${esc(v.title)}</b><small>${esc(v.channel)} · 조회수 ${man(v.views)}</small></a>`).join('')}</div></section>`
    : '';
  const last = d.last.length
    ? `<section class="sec"><h2>지난번 TOP</h2><div class="note">${esc(d.lastDate)}</div><ol class="past">${d.last.map((v) => `<li><a ${vlink(v)}>${esc(v.title)}</a></li>`).join('')}</ol></section>`
    : '';
  const season = d.season.length
    ? `<section class="block season"><h2>다가오는 시즌</h2><div class="script">coming soon</div><div class="grid">${d.season
        .map((e) => `<div class="card"><b class="date">${esc(e.label)}</b><small class="dday">${e.left === 0 ? 'D-DAY' : 'D-' + e.left}</small><h4>${esc(e.name)}</h4><p>${esc(e.desc)}</p></div>`).join('')}</div></section>`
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
a.card,a.line{text-decoration:none;color:inherit;min-width:0}
.card .thumb{display:block}.card h4{line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.card .tag{max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mini{width:64px;aspect-ratio:16/9;flex:none;border-radius:4px;overflow:hidden;background:#CFDCE8}.mini img{width:100%;height:100%;object-fit:cover;display:block}
.line .name b{font-size:12px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.new{font-style:normal;font-size:10px;font-weight:800;background:#E45F21;color:#fff;border-radius:4px;padding:1px 5px;vertical-align:middle}
.chips em.new{color:#fff}.chips em.delta{color:#6E5F52}
h4.sub{margin:12px 0 6px}
.past{margin:0;padding-left:20px;font-size:13px;line-height:1.8}.past a{color:inherit}
.topbox .card h4{font-size:14px}
@media (max-width:860px){.more .grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:640px){.topbox .card{display:flex;flex-direction:column;align-items:stretch}.topbox .card>.row:first-of-type{flex-direction:row}.more .grid{grid-template-columns:1fr}}
</style></head><body><main>
<header><div class="logo">금주의 <br>트렌드</div><div class="pill">매주 월요일 6시 업데이트</div></header>
<div class="hero"><div class="copy"><h1>이번 주 <br>편의점 <br><span style="color:#E45F21">꿀조합</span></h1><div class="script">hot this week!</div>
<p>영상 기획에 바로 쓰는 조합·재료 모음<br>(${d.date} 기준)</p></div>${hero}</div>
${top3 ? `<section class="block topbox"><h2>꿀조합 영상 TOP ${Math.min(3, d.combos.length)}</h2><div class="grid">${top3}</div></section>` : ''}
${rest ? `<section class="block more"><h2>이것도 뜨는 중</h2><div class="grid">${rest}</div></section>` : ''}
${ingr || search ? `<div class="duo">${ingr}${search}</div>` : ''}
${videos}${last || season ? `<div class="duo">${last}${season}</div>` : ''}
<footer>${FOOT}</footer>
</main></body></html>`;
}

// ── 버전 2 디자인 (핑크 콜라주, 전체 트렌드) → docs/v2.html ──────────────────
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
<li><em>${i + 3}</em><span class="name"><b>${esc(c.kw)}</b><small>${tag[c.cat]}${c.fresh ? ' · 이번 주 새로 뜸' : ''}${c.score != null ? ` · 상대지수 ${c.score}` : ''}</small></span>${c.score != null ? `<span class="pct">▲${c.change}%</span>` : ''}</li>`).join('');

  const clips = videos.length
    ? `<section class="tile clips">${dots()}<h2>이번주 화제 영상 <i>scenes</i></h2><div class="row6">${videos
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
.duo{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:10px;margin-top:10px;max-height:150px;overflow:hidden}
.duo .tile{padding:8px 14px}.duo h2{font-size:16px;margin-bottom:6px}.duo .chips span{padding:3px 8px;font-size:11px}.duo .when{padding:3px 0}.duo .when em{font-size:18px;width:46px}.duo .when b{font-size:12px}.duo .when small{font-size:10px}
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
<footer>${esc(d.headline)}. 상대지수는 네이버 데이터랩이 제공하는 상대 지표이며 실제 검색 횟수가 아닙니다. 출처: 네이버 데이터랩 · 유튜브 · 구글 트렌드(보조).</footer>
</main></body></html>`;
}

async function youtubePopular() {
  const u = new URL(`${YT}/videos`);
  u.search = new URLSearchParams({
    part: 'snippet,statistics', chart: 'mostPopular', regionCode: 'KR', maxResults: '50', key: ENV.YOUTUBE_API_KEY,
  });
  return (await jfetch(u)).items.map(ytVideo);
}

// 정치·사건·사고 기사는 푸드/아이템 콘셉트와 안 맞아 제외 (예: 인물 이름이 급상승해도 제외)
const NEWS_BLOCK = /정치|검찰|탄핵|구형|재판|수사|체포|사건|사고|사망|대통령|총장|국회|선거|의원|장관|단독|횡령|부당대출|살인|범죄/;
// 구글 급상승 검색어가 '아이템'으로 쓸 만한지 기사 제목으로 판단
const ITEM_HINT = /신상|출시|선물|세트|판매|할인|가격|용품|먹|맛|요리|간식|디저트|음식|리뷰|추천|쇼핑|방한|난방|보온|패딩/;
async function googleRising() {
  const xml = await (await fetch('https://trends.google.com/trending/rss?geo=KR')).text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const b = m[1];
    const g = (re) => (b.match(re) || [, ''])[1].replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    return { kw: g(/<title>([\s\S]*?)<\/title>/), traffic: g(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/), news: g(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/) };
  }).filter((x) => !NEWS_BLOCK.test(x.news)).slice(0, 6);
  if (!items.length) throw new Error('empty rss');
  return items;
}

const SEEDS = {
  food: ['붕어빵', '크리스마스 케이크', '뱅쇼', '군고구마', '약과', '호떡', '떡국', '딸기 케이크', '밀크티', '핫초코',
    '군밤', '어묵탕', '과메기', '방어회', '굴', '샤브샤브', '마라탕', '딸기 디저트', '가래떡', '만두',
    '단팥죽', '곶감', '귤', '딸기라떼', '와플', '츄러스', '크로플', '훠궈', '닭갈비', '팥빙수'],
  item: ['핫팩', '전기요', '가습기', '패딩', '플리스', '다이어리', '수면양말', '히터', '귀마개', '손난로',
    '목도리', '장갑', '롱패딩', '기모 바지', '전기장판', '온수매트', '보온병', '텀블러', '핫팩 파우치', '캘린더',
    '새해 선물', '설 선물세트', '핸드크림', '립밤', '어그부츠', '니트', '무스탕', '레깅스', '핫초코 믹스', '미니 가습기'],
};

// 2-1) 푸드·편의점 신상 영상: 인기 급상승 중 키워드 필터 + 최근 7일 '편의점 신상' 검색(조회수순)
const isFoodVideo = (v) => usable(v) && (CVS_RE.test(v.title) || (NEW_RE.test(v.title) && EAT_RE.test(v.title)));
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

// 버전 2용 푸드 영상: 편의점 한정 없이 먹거리 전체 (인기 차트 + 최근 7일 '신상 먹거리' 검색)
// 제목에 먹거리 단어가 있어야 하고, 음악·게임·뉴스·사건 등은 제외. 한 채널 최대 2개, 조회수 순 6개.
const FOOD_WIDE_RE = /먹방|리뷰|먹어|맛|요리|레시피|디저트|간식|음료|신상|신제품|맛집|편의점|마트|카페|빵|과자|라면|치킨|피자|버거|떡볶이|케이크|아이스크림|커피|주스|맥주|소주|와인|하이볼|김밥|도시락|국수|파스타|초밥|삼겹살|족발|국밥|쿠키|초콜릿|젤리|우유|음식|먹는|먹어봤|먹방/;
async function youtubeFoodWide(popular) {
  // 검색어 자체가 먹거리라서 제목 단어 검사는 생략 (카테고리·음악·게임·뉴스 제외만 적용)
  const queries = ['신상 먹방', '요즘 유행 디저트', '화제의 음식', '요즘 뜨는 간식', '신상 음료 리뷰', '신메뉴 맛집', '신상 라면 리뷰', '요즘 핫한 음식', '디저트 카페 신메뉴', '유행하는 요리 레시피'];
  let searched = [];
  try { searched = await youtubeSearch(queries, 7); }
  catch (e) { log('먹거리 신상 검색 실패(인기 차트만 사용):', e.message); }
  const seen = new Set(), perChannel = {};
  return [
    ...popular.filter((v) => usable(v) && FOOD_WIDE_RE.test(v.title)),
    ...searched.filter((v) => usable(v)),
  ]
    .filter((v) => (seen.has(v.id) ? false : seen.add(v.id)))
    .sort((a, b) => b.views - a.views)
    .filter((v) => (perChannel[v.channelId] = (perChannel[v.channelId] || 0) + 1) <= 2)
    .slice(0, 6)
    .map(({ id, title, channel, views, thumb }) => ({ id, title, channel, views, thumb }));
}

// ── main ────────────────────────────────────────────────────────────────────
// 버전 1: 편의점 꿀조합 찾기 / 버전 2: 이번 주 전체 트렌드(푸드 중심)
// 두 버전은 같은 실행에서 만들어지고, 데이터 파일 하나(docs/data/날짜.json)에 함께 저장됩니다.
(async () => {
  // ── 버전 1 ──
  const v1 = { date: TODAY, combos: [], ingredients: [], pairs: [], words: [], cards: [], videos: [], season: [], last: [], lastDate: '' };
  const prev = previousData();
  let all = [];
  try { const r = await youtubeCombos(); v1.combos = r.top; all = r.all; } catch (e) { log('꿀조합 영상 실패, 건너뜀:', e.message); }
  try { v1.videos = await youtubeNewItems(); } catch (e) { log('신상 영상 실패, 건너뜀:', e.message); }
  try { v1.season = seasonEvents(3); } catch (e) { log('시즌 코너 실패, 건너뜀:', e.message); }
  const counted = countIngredients(all);
  v1.ingredients = counted.ingredients;
  v1.pairs = counted.pairs;
  v1.words = newWords(all);
  if (prev) {
    const ids = new Set(prev.combos.map((v) => v.id));
    v1.combos.forEach((v) => { v.isNew = !ids.has(v.id); });
    const before = prev.counts || {};
    v1.ingredients.forEach((x) => { x.isNew = !before[x.kw]; x.delta = x.count - (before[x.kw] || 0); });
    v1.last = prev.combos.slice(0, 5).map(({ id, title }) => ({ id, title }));
    v1.lastDate = prev.date;
  }
  try {
    const month = Number(TODAY.slice(5, 7));
    const seasonal = SEED_SEASON.find(([m]) => m.includes(month))[1];
    v1.cards = await naverRising([...new Set([...seasonal, ...SEED_BASE])], ANCHOR);
  } catch (e) { log('편의점 검색 급상승 실패, 건너뜀:', e.message); }

  // ── 버전 2 ──
  const v2 = { date: TODAY, headline: '이번 주 가장 많이 찾은 푸드·아이템', cards: [], google: null, season: v1.season, videos: [] };
  let popular = [];
  try { popular = await youtubePopular(); } catch (e) { log('유튜브 인기 실패, 건너뜀:', e.message); }
  try { v2.videos = await youtubeFoodWide(popular); } catch (e) { log('유튜브 푸드 코너 실패, 건너뜀:', e.message); }
  try { v2.google = await googleRising(); } catch (e) { log('구글 급상승 실패 → 코너 숨김:', e.message); }
  // 이번 주 새 아이템 후보: 인기 차트 영상 제목에서 반복된 말 + 구글 급상승 검색어 (상시 목록에 없는 것만)
  let freshItems = [];
  try {
    const fromTitles = newWords(popular.filter((v) => usable(v) && EAT_RE.test(v.title))); // 먹거리 영상 제목만
    const fromGoogle = (v2.google || []).filter((g) => ITEM_HINT.test(g.news)).map((g) => g.kw);
    freshItems = [...new Set([...fromTitles.map((x) => x.kw), ...fromGoogle])]
      .filter((kw) => kw && !SEEDS.item.includes(kw) && !SEEDS.food.includes(kw))
      .slice(0, 16);
  } catch (e) { log('새 아이템 후보 추출 실패, 상시 목록만 사용:', e.message); }
  const pools = { food: [...new Set(SEEDS.food)], item: [...new Set([...freshItems, ...SEEDS.item])] };
  for (const cat of ['food', 'item']) {
    try {
      const r = await naverRising(pools[cat], ANCHOR); // 기준어: 편의점 (검색량 = 100)
      r.forEach((x) => v2.cards.push({ cat, kw: x.kw, why: `지난주보다 검색이 ${x.change}% 늘었어요.`, score: x.index, change: x.change, fresh: cat === 'item' && freshItems.includes(x.kw) }));
    } catch (e) { log(`네이버 ${cat} 실패, 건너뜀:`, e.message); }
  }
  // 푸드 중심: 푸드 최대 6개 + 아이템 최대 3개 (최대 9개, 조건 충족 항목이 적으면 있는 만큼만)
  const byChange = (c) => [...c].sort((a, b) => b.change - a.change);
  v2.cards = [...byChange(v2.cards.filter((c) => c.cat === 'food')).slice(0, 6), ...byChange(v2.cards.filter((c) => c.cat === 'item')).slice(0, 3)];

  if (!v1.combos.length && !v2.cards.length && !v2.videos.length) { log('핵심 데이터 없음 → 기존 페이지 유지'); process.exit(1); }

  fs.mkdirSync(path.join(DOCS, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DOCS, 'data', `${TODAY}.json`), JSON.stringify({ ...v1, counts: counted.counts, v2 }, null, 2));
  if (v1.combos.length) fs.writeFileSync(path.join(DOCS, 'index.html'), render(v1));
  else log('버전 1: 꿀조합 영상 없음 → index.html 유지');
  if (v2.cards.length || v2.videos.length) fs.writeFileSync(path.join(DOCS, 'v2.html'), renderV2(v2));
  else log('버전 2: 데이터 없음 → v2.html 유지');
  log('완료', TODAY, `꿀조합 ${v1.combos.length} · 재료 ${v1.ingredients.length} · 버전2 카드 ${v2.cards.length} · 구글 ${v2.google ? v2.google.length : 0}`);
})().catch((e) => { console.error(e); process.exit(1); });
