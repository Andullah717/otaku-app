'use strict';

/* ===== constants ===== */
const ANI = 'https://graphql.anilist.co';
const TVM = 'https://api.tvmaze.com';
const TMDB = 'https://api.themoviedb.org/3';
const TMDB_IMG = 'https://image.tmdb.org/t/p/w342';
const TMDB_BIG = 'https://image.tmdb.org/t/p/w780';

const SKEY = 'otaku.settings.v1';
const LKEY = 'otaku.list.v1';
const CACHE_PREFIX = 'otaku.cache.';

const mainEl = document.getElementById('main');
const titleEl = document.getElementById('screen-title');
const backBtn = document.getElementById('back-btn');
const toastEl = document.getElementById('toast');

/* ===== storage ===== */
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

let settings = Object.assign({ tmdbKey: '', geminiKey: '', readerProxy: '' }, LS.get(SKEY, {}));
function saveSettings() { LS.set(SKEY, settings); }

let myList = LS.get(LKEY, []);
function saveList() { LS.set(LKEY, myList); }

function hasKey() { return !!(settings.tmdbKey && settings.tmdbKey.trim()); }

/* ===== tiny cache ===== */
function cacheGet(key) { return LS.get(CACHE_PREFIX + key, null); }
async function cached(key, ttl, fn) {
  const hit = cacheGet(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  try {
    const v = await fn();
    LS.set(CACHE_PREFIX + key, { t: Date.now(), v });
    return v;
  } catch (err) {
    if (hit) return hit.v;
    throw err;
  }
}
function clearCache() {
  try {
    Object.keys(localStorage).forEach((k) => { if (k.indexOf(CACHE_PREFIX) === 0) localStorage.removeItem(k); });
  } catch (e) {}
}

/* ===== fetch helpers ===== */
async function jfetch(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function ani(query, variables) {
  const data = await jfetch(ANI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: query, variables: variables || {} })
  });
  if (data.errors && data.errors.length) throw new Error(data.errors[0].message || 'AniList error');
  return data.data;
}

async function tmdb(path, params) {
  const p = Object.assign({ api_key: (settings.tmdbKey || '').trim(), language: 'ar' }, params || {});
  const qs = Object.keys(p).filter((k) => p[k] !== undefined && p[k] !== null && p[k] !== '')
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(p[k])).join('&');
  return jfetch(TMDB + path + '?' + qs);
}

/* ===== text helpers ===== */
function stripHtml(s) {
  if (!s) return '';
  const d = document.createElement('div');
  d.innerHTML = String(s).replace(/<br\s*\/?>/gi, '\n');
  return (d.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function timeAgo(ts) {
  const d = Math.round((ts * 1000 - Date.now()) / 60000);
  if (d < 0) return 'فات';
  if (d < 60) return 'بعد ' + d + ' دقيقة';
  const h = Math.round(d / 60);
  if (h < 24) return 'بعد ' + h + ' ساعة';
  return 'بعد ' + Math.round(h / 24) + ' يوم';
}
function todayKey() { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

const FORMAT_AR = {
  TV: 'مسلسل', TV_SHORT: 'قصير', MOVIE: 'فيلم', SPECIAL: 'خاص', OVA: 'OVA', ONA: 'ONA',
  MUSIC: 'موسيقى', MANGA: 'مانجا', NOVEL: 'رواية', ONE_SHOT: 'قصة قصيرة'
};
const STATUS_AR = { RELEASING: 'بيتنزل', FINISHED: 'خلص', NOT_YET_RELEASED: 'لسه', CANCELLED: 'اتلغى', HIATUS: 'واقف' };
const TMDB_STATUS_AR = { 'Released': 'اتعرض', 'Post Production': 'بعد التصوير', 'In Production': 'بيتصور', 'Planned': 'مخطط', 'Rumored': 'كلام لسه', 'Canceled': 'اتلغى', 'Cancelled': 'اتلغى', 'Returning Series': 'مستمر', 'Ended': 'خلص', 'Pilot': 'حلقة تجريبية' };
const COUNTRY_AR = { JP: 'ياباني', KR: 'كوري', CN: 'صيني', TW: 'تايواني' };

function kindLabel(item) {
  if (item.src === 'anilist') {
    if (item.kind === 'anime') return FORMAT_AR[item.format] || 'أنمي';
    if (item.format === 'NOVEL') return 'رواية ' + (COUNTRY_AR[item.country] || '');
    return 'مانجا ' + (COUNTRY_AR[item.country] || '');
  }
  if (item.src === 'tmdb') return item.kind === 'movie' ? 'فيلم' : 'مسلسل';
  return 'مسلسل';
}

/* ===== normalize ===== */
const MEDIA_F = 'id type format status seasonYear countryOfOrigin episodes chapters volumes averageScore popularity isAdult genres title { romaji english native } coverImage { large color } description(asHtml: false) startDate { year month day } nextAiringEpisode { episode airingAt }';

function normAni(m) {
  if (!m) return null;
  const t = m.title || {};
  const main = t.english || t.romaji || t.native || '';
  const alt = (t.native && t.native !== main) ? t.native : (t.romaji && t.romaji !== main ? t.romaji : '');
  const isNovel = m.format === 'NOVEL';
  return {
    src: 'anilist', id: m.id,
    kind: m.type === 'ANIME' ? 'anime' : 'manga',
    title: main, alt: alt,
    cover: m.coverImage && m.coverImage.large ? m.coverImage.large : null,
    score: m.averageScore ? Math.round(m.averageScore) : null,
    year: m.seasonYear || (m.startDate && m.startDate.year) || null,
    format: m.format, country: m.countryOfOrigin, status: m.status,
    genres: m.genres || [],
    desc: stripHtml(m.description || ''),
    total: m.type === 'ANIME' ? (m.episodes || null) : (isNovel ? (m.chapters || m.volumes || null) : (m.chapters || null)),
    unit: m.type === 'ANIME' ? 'حلقة' : (isNovel ? 'فصل' : 'فصل'),
    next: m.nextAiringEpisode || null,
    release: (m.startDate && m.startDate.year) ? [m.startDate.year, m.startDate.month, m.startDate.day].filter(Boolean).join('-') : null
  };
}

function normTmdb(m, kind) {
  const isTv = kind === 'tv';
  return {
    src: 'tmdb', id: m.id, kind: kind,
    title: m.title || m.name || '',
    alt: m.original_title || m.original_name || '',
    cover: m.poster_path ? TMDB_IMG + m.poster_path : null,
    backdrop: m.backdrop_path ? TMDB_BIG + m.backdrop_path : null,
    score: m.vote_average ? Math.round(m.vote_average * 10) : null,
    year: (m.release_date || m.first_air_date || '').slice(0, 4) || null,
    genres: (m.genres || []).map((g) => g.name),
    desc: m.overview || '',
    total: isTv ? (m.number_of_episodes || null) : null,
    unit: isTv ? 'حلقة' : 'دقيقة',
    release: m.release_date || m.first_air_date || null,
    tmdbStatus: m.status || '',
    lang: m.original_language || ''
  };
}

function normTv(s) {
  const img = s.image || {};
  return {
    src: 'tvmaze', id: s.id, kind: 'tv',
    title: s.name || '', alt: '',
    cover: img.medium || img.original || null,
    score: null,
    year: (s.premiered || '').slice(0, 4) || null,
    genres: s.genres || [],
    desc: stripHtml(s.summary || ''),
    total: null, unit: 'حلقة',
    release: s.premiered || '',
    tmdbStatus: s.status || '',
    lang: s.language || '',
    network: (s.network && s.network.name) || (s.webChannel && s.webChannel.name) || ''
  };
}

/* ===== list helpers ===== */
function keyOf(item) {
  return item.src === 'tmdb' ? 'tmdb-' + item.kind + ':' + item.id : item.src + ':' + item.id;
}
function findInList(key) { return myList.filter((x) => x.key === key)[0] || null; }

const LIST_STATUS = {
  watching: 'بشاهده', reading: 'بقرأه', completed: 'خلصته', planned: 'مخطط', paused: 'واقف'
};

function addToList(item, status) {
  const key = keyOf(item);
  const existing = findInList(key);
  if (existing) {
    existing.status = status || existing.status;
    existing.updatedAt = Date.now();
  } else {
    myList.unshift({
      key: key, src: item.src, id: item.id, kind: item.kind,
      title: item.title, cover: item.cover, year: item.year,
      status: status || (item.kind === 'anime' || item.kind === 'tv' ? 'watching' : 'reading'),
      progress: 0, total: item.total || null, unit: item.unit || '',
      updatedAt: Date.now()
    });
  }
  saveList();
}

function removeFromList(key) {
  myList = myList.filter((x) => x.key !== key);
  saveList();
}

/* ===== UI bits ===== */
let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}
function setTitle(t) { titleEl.textContent = t; document.title = t + ' — أوتاكو'; }

function cardHTML(item) {
  const href = '#/d/' + item.src + '/' + (item.src === 'tmdb' ? item.kind + '/' : '') + item.id;
  const meta = [item.year, kindLabel(item)].filter(Boolean).join(' · ');
  return '<a class="card" href="' + href + '">' +
    '<div class="poster">' +
      (item.cover ? '<img loading="lazy" src="' + esc(item.cover) + '" alt="' + esc(item.title) + '">' : '') +
      (item.score ? '<span class="score">' + item.score + '%</span>' : '') +
    '</div>' +
    '<div class="t">' + esc(item.title) + '</div>' +
    '<div class="m">' + esc(meta) + '</div>' +
  '</a>';
}

function rowHTML(items) {
  if (!items || !items.length) return '<p class="empty">مفيش حاجة هنا دلوقتي.</p>';
  return '<div class="row-scroll">' + items.map(cardHTML).join('') + '</div>';
}

function gridHTML(items) {
  if (!items || !items.length) return '<p class="empty">مفيش نتايج.</p>';
  return '<div class="grid">' + items.map(cardHTML).join('') + '</div>';
}

function sectionHTML(title, sub, inner, moreHref) {
  return '<section class="section"><div class="section-head"><h2>' + esc(title) + '</h2>' +
    (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') +
    (moreHref ? '<a class="more" href="' + moreHref + '">المزيد</a>' : '') +
    '</div>' + inner + '</section>';
}

function skeletonRow() {
  let s = '<div class="row-scroll">';
  for (let i = 0; i < 5; i++) s += '<div class="skel-card"><div class="p skel"></div><div class="l skel"></div></div>';
  return s + '</div>';
}

function keyCardHTML() {
  return '<div class="note warn">قسم الأفلام والمسلسلات محتاج مفتاح TMDB مجاني. ' +
    '<a href="#/settings">افتح الإعدادات</a> وحطّ المفتاح، وهتلاقي الأفلام الجديدة والمسلسلات الكورية والصينية هنا على طول.</div>';
}

function errorHTML(err) {
  return '<div class="note warn">حصلت مشكلة في التحميل: ' + esc(err.message || err) + '<br>جرّب تحديث الصفحة، أو افتح تاني لما النت يرجع.</div>';
}

/* ===== HOME ===== */
const HOME_Q = 'query($t:Int,$w:Int){' +
  ' trending: Page(perPage:16){ media(type:ANIME, sort:TRENDING_DESC, isAdult:false){ ' + MEDIA_F + ' } }' +
  ' airing: Page(perPage:24){ airingSchedules(airingAt_greater:$t, airingAt_lesser:$w, sort:TIME){ airingAt episode media{ ' + MEDIA_F + ' } } }' +
  ' newManga: Page(perPage:16){ media(type:MANGA, sort:START_DATE_DESC, isAdult:false){ ' + MEDIA_F + ' } }' +
  ' novels: Page(perPage:16){ media(type:MANGA, format:NOVEL, sort:POPULARITY_DESC, isAdult:false){ ' + MEDIA_F + ' } }' +
  '}';

async function viewHome() {
  setTitle('أوتاكو');
  mainEl.innerHTML = sectionHTML('بيتنزل النهاردة', '', skeletonRow()) +
    sectionHTML('الأكثر رواجًا', '', skeletonRow()) + sectionHTML('روايات', '', skeletonRow());

  const now = Math.floor(Date.now() / 1000);
  const weekEnd = now + 7 * 86400;

  let html = '';

  // continue row from his list
  const cont = myList.filter((x) => x.status === 'watching' || x.status === 'reading').slice(0, 12);
  if (cont.length) {
    html += sectionHTML('كمّل اللي بدأته', cont.length + ' في قائمتك', rowHTML(cont.map((x) => ({
      src: x.src, id: x.id, kind: x.kind, title: x.title, cover: x.cover, year: x.year
    }))), '#/list');
  }

  try {
    const d = await cached('home:' + todayKey(), 20 * 60 * 1000, () => ani(HOME_Q, { t: now, w: weekEnd }));
    const airing = ((d.airing && d.airing.media) || []).map((s) => {
      const m = normAni(s.media);
      if (!m) return null;
      m.airingAt = s.airingAt; m.episode = s.episode;
      return m;
    }).filter(Boolean);

    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    const todayList = airing.filter((m) => m.airingAt * 1000 <= endOfToday.getTime());

    if (todayList.length) {
      const rows = todayList.slice(0, 16).map((m) => {
        const t = new Date(m.airingAt * 1000).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
        return { src: 'anilist', id: m.id, kind: m.kind, title: m.title + ' — ح ' + m.episode, cover: m.cover, year: t, score: m.score, format: m.format };
      });
      html += sectionHTML('بيتنزل النهاردة', 'مواعيد الحلقات', rowHTML(rows));
    }

    const trending = ((d.trending && d.trending.media) || []).map(normAni).filter(Boolean);
    html += sectionHTML('الأكثر رواجًا في الأنمي', '', rowHTML(trending), '#/browse?type=anime');

    const newManga = ((d.newManga && d.newManga.media) || []).map(normAni).filter((m) => m && m.format !== 'NOVEL');
    html += sectionHTML('مانجا بدأت قريب', '', rowHTML(newManga), '#/browse?type=manga');

    const novels = ((d.novels && d.novels.media) || []).map(normAni).filter(Boolean);
    html += sectionHTML('روايات (لايت نوفل وروايات صينية وكورية)', '', rowHTML(novels), '#/browse?type=novel');
  } catch (err) {
    html += errorHTML(err);
  }

  // films + series
  if (hasKey()) {
    try {
      const [nowPlaying, onAir] = await Promise.all([
        cached('tmdb:now:' + todayKey(), 60 * 60 * 1000, () => tmdb('/movie/now_playing', { region: 'EG', page: 1 })),
        cached('tmdb:onair:' + todayKey(), 60 * 60 * 1000, () => tmdb('/tv/on_the_air', { page: 1 }))
      ]);
      const films = ((nowPlaying && nowPlaying.results) || []).map((m) => normTmdb(m, 'movie')).filter(Boolean);
      html += sectionHTML('في السينما دلوقتي', 'من TMDB', rowHTML(films.slice(0, 16)), '#/browse?type=movie');
      const tv = ((onAir && onAir.results) || []).map((m) => normTmdb(m, 'tv')).filter(Boolean);
      html += sectionHTML('مسلسلات بيتنزل دلوقتي', '', rowHTML(tv.slice(0, 16)), '#/browse?type=tv');
    } catch (err) {
      html += '<div class="note warn">مفتاح TMDB مش شغال (' + esc(err.message || err) + '). راجع الإعدادات.</div>';
    }
  } else {
    html += sectionHTML('أفلام ومسلسلات', '', keyCardHTML());
  }

  // keyless series schedule fallback
  if (!hasKey()) {
    try {
      const sch = await cached('tvmaze:week:' + todayKey(), 60 * 60 * 1000, async () => {
        const days = [];
        for (let i = 0; i < 3; i++) {
          const d0 = new Date(Date.now() + i * 86400000);
          const iso = d0.toISOString().slice(0, 10);
          const list = await jfetch(TVM + '/schedule?date=' + iso);
          days.push.apply(days, (list || []).filter((x) => x.show && (x.show.weight || 0) >= 90).slice(0, 10));
        }
        return days;
      });
      const shows = [];
      const seen = {};
      (sch || []).forEach((x) => {
        const s = x.show;
        if (!s || seen[s.id]) return;
        seen[s.id] = 1;
        const n = normTv(s);
        n.title = s.name + ' — ح ' + (x.number || '?');
        shows.push(n);
      });
      html += sectionHTML('مسلسلات بتنزل الأيام دي (بدون مفتاح)', 'من TVmaze', rowHTML(shows.slice(0, 16)));
    } catch (e) {}
  }

  mainEl.innerHTML = html || '<p class="empty">مفيش حاجة تتحمّل دلوقتي.</p>';
}

/* ===== SEARCH ===== */
const SEARCH_ANI = 'query($q:String){ Page(perPage:18){ media(search:$q, isAdult:false, sort:SEARCH_MATCH){ ' + MEDIA_F + ' } } }';

async function viewSearch(params) {
  setTitle('بحث');
  const q0 = params.get('q') || '';
  mainEl.innerHTML =
    '<div class="searchbar"><input id="q" type="search" placeholder="اسم أنمي، مانجا، رواية، فيلم أو مسلسل…" value="' + esc(q0) + '" autocomplete="off">' +
    '<button id="go" type="button">بحث</button></div>' +
    '<div class="chips" id="filters"></div><div id="results"></div>';

  const input = document.getElementById('q');
  const resultsEl = document.getElementById('results');
  let all = [];
  let filter = 'all';

  const chips = [
    ['all', 'الكل'], ['anime', 'أنمي'], ['manga', 'مانجا'], ['novel', 'روايات'],
    ['movie', 'أفلام'], ['tv', 'مسلسلات']
  ];
  const filtersEl = document.getElementById('filters');
  filtersEl.innerHTML = chips.map((c) => '<button class="chip' + (c[0] === 'all' ? ' on' : '') + '" data-f="' + c[0] + '">' + c[1] + '</button>').join('');
  filtersEl.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    filter = b.dataset.f;
    Array.prototype.forEach.call(filtersEl.children, (x) => x.classList.toggle('on', x === b));
    paint();
  });

  function paint() {
    let items = all;
    if (filter !== 'all') items = all.filter((x) => x.type === filter);
    if (!items.length) { resultsEl.innerHTML = '<p class="empty">' + (all.length ? 'مفيش نتايج في التصنيف ده.' : 'اكتب حاجة فوق وابدأ البحث.') + '</p>'; return; }
    const groups = {};
    items.forEach((x) => { (groups[x.type] = groups[x.type] || []).push(x.item); });
    const order = ['anime', 'manga', 'novel', 'movie', 'tv'];
    const names = { anime: 'أنمي', manga: 'مانجا', novel: 'روايات', movie: 'أفلام', tv: 'مسلسلات' };
    resultsEl.innerHTML = order.filter((k) => groups[k] && groups[k].length)
      .map((k) => sectionHTML(names[k], groups[k].length + ' نتيجة', gridHTML(groups[k]))).join('');
  }

  async function run() {
    const q = input.value.trim();
    if (q.length < 2) { toast('اكتب حرفين على الأقل'); return; }
    resultsEl.innerHTML = '<p class="loading">بيدوّر…</p>';
    history.replaceState(null, '', '#/search?q=' + encodeURIComponent(q));
    const out = [];
    const tasks = [];

    tasks.push(cached('s:ani:' + q, 6 * 60 * 60 * 1000, () => ani(SEARCH_ANI, { q: q })).then((d) => {
      ((d && d.Page && d.Page.media) || []).forEach((m) => {
        const n = normAni(m);
        if (!n) return;
        out.push({ type: n.kind === 'anime' ? 'anime' : (n.format === 'NOVEL' ? 'novel' : 'manga'), item: n });
      });
    }).catch(() => {}));

    if (hasKey()) {
      tasks.push(cached('s:tmdb:' + q, 6 * 60 * 60 * 1000, () => tmdb('/search/multi', { query: q, page: 1, include_adult: 'false' })).then((d) => {
        ((d && d.results) || []).forEach((m) => {
          if (m.media_type !== 'movie' && m.media_type !== 'tv') return;
          const n = normTmdb(m, m.media_type);
          out.push({ type: m.media_type, item: n });
        });
      }).catch(() => {}));
    } else {
      tasks.push(cached('s:tv:' + q, 6 * 60 * 60 * 1000, () => jfetch(TVM + '/search/shows?q=' + encodeURIComponent(q))).then((d) => {
        (d || []).forEach((x) => { if (x.show) out.push({ type: 'tv', item: normTv(x.show) }); });
      }).catch(() => {}));
    }

    await Promise.all(tasks);
    all = out;
    if (!out.length) {
      resultsEl.innerHTML = '<p class="empty">مفيش نتايج. جرّب الاسم بالإنجليزي.</p>' + (hasKey() ? '' : keyCardHTML());
      return;
    }
    paint();
  }

  document.getElementById('go').addEventListener('click', run);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  if (q0) run(); else paint();
}

/* ===== BROWSE ===== */
const BROWSE_TYPES = [
  ['anime', 'أنمي'], ['manga', 'مانجا'], ['manhwa', 'مانهوا كوري'], ['manhua', 'مانوا صيني'],
  ['novel', 'روايات'], ['novel-cn', 'روايات صينية'], ['novel-kr', 'روايات كورية'],
  ['movie', 'أفلام'], ['tv', 'مسلسلات'], ['kdrama', 'دراما كورية']
];

const ANI_GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo',
  'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports',
  'Supernatural', 'Thriller'];

const GENRE_AR = {
  Action: 'أكشن', Adventure: 'مغامرة', Comedy: 'كوميدي', Drama: 'دراما', Ecchi: 'إيتشي',
  Fantasy: 'فانتازيا', Horror: 'رعب', 'Mahou Shoujo': 'ماجيكال جيرل', Mecha: 'ميكا', Music: 'موسيقى',
  Mystery: 'غموض', Psychological: 'نفسي', Romance: 'رومانسي', 'Sci-Fi': 'خيال علمي',
  'Slice of Life': 'حياة يومية', Sports: 'رياضة', Supernatural: 'خارق للطبيعة', Thriller: 'إثارة'
};

const BROWSE_Q = 'query($type:MediaType,$format:MediaFormat,$country:CountryCode,$genre:String,$sort:[MediaSort],$page:Int){' +
  ' Page(perPage:24, page:$page){ media(type:$type, format:$format, countryOfOrigin:$country, genre:$genre, sort:$sort, isAdult:false){ ' + MEDIA_F + ' } } }';

async function viewBrowse(params) {
  setTitle('تصفح');
  let type = params.get('type') || 'anime';
  let genre = params.get('genre') || '';
  let sort = params.get('sort') || 'popular';

  mainEl.innerHTML =
    '<div class="chips" id="types">' + BROWSE_TYPES.map((t) => '<button class="chip' + (t[0] === type ? ' on' : '') + '" data-t="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
    '<div class="chips" id="genres"></div>' +
    '<div class="chips" id="sorts"></div>' +
    '<div id="out"></div>';

  const out = document.getElementById('out');

  function isAniType(t) { return ['anime', 'manga', 'manhwa', 'manhua', 'novel', 'novel-cn', 'novel-kr'].indexOf(t) >= 0; }

  function paintGenres() {
    const gEl = document.getElementById('genres');
    if (isAniType(type)) {
      gEl.innerHTML = '<button class="chip' + (!genre ? ' on' : '') + '" data-g="">كل التصنيفات</button>' +
        ANI_GENRES.map((g) => '<button class="chip' + (g === genre ? ' on' : '') + '" data-g="' + g + '">' + (GENRE_AR[g] || g) + '</button>').join('');
    } else {
      gEl.innerHTML = '';
    }
  }

  function paintSorts() {
    const sEl = document.getElementById('sorts');
    const opts = isAniType(type)
      ? [['popular', 'الأكثر شعبية'], ['score', 'الأعلى تقييم'], ['new', 'الأحدث']]
      : [['popular', 'الأكثر شعبية'], ['score', 'الأعلى تقييم'], ['new', 'الأحدث']];
    sEl.innerHTML = opts.map((o) => '<button class="chip' + (o[0] === sort ? ' on' : '') + '" data-s="' + o[0] + '">' + o[1] + '</button>').join('');
  }

  let page = 1;
  let loading = false;
  let done = false;

  async function load(reset) {
    if (loading) return;
    loading = true;
    if (reset) { page = 1; done = false; out.innerHTML = skeletonRow() + skeletonRow(); }

    try {
      let items = [];
      if (isAniType(type)) {
        const vars = { page: page };
        if (type === 'anime') { vars.type = 'ANIME'; }
        else { vars.type = 'MANGA'; }
        if (type === 'manhwa') vars.country = 'KR';
        if (type === 'manhua') vars.country = 'CN';
        if (type.indexOf('novel') === 0) { vars.format = 'NOVEL'; if (type === 'novel-cn') vars.country = 'CN'; if (type === 'novel-kr') vars.country = 'KR'; }
        if (type === 'novel') vars.format = 'NOVEL';
        if (genre) vars.genre = genre;
        vars.sort = sort === 'score' ? ['SCORE_DESC'] : (sort === 'new' ? ['START_DATE_DESC'] : ['POPULARITY_DESC']);
        const d = await cached('br:' + type + ':' + genre + ':' + sort + ':' + page, 6 * 60 * 60 * 1000, () => ani(BROWSE_Q, vars));
        items = ((d && d.Page && d.Page.media) || []).map(normAni).filter(Boolean);
      } else if (hasKey()) {
        const kind = type === 'movie' ? 'movie' : 'tv';
        const params2 = { page: page, sort_by: sort === 'score' ? 'vote_average.desc' : (sort === 'new' ? 'primary_release_date.desc' : 'popularity.desc') };
        if (sort === 'score') params2['vote_count.gte'] = 200;
        if (genre) params2.with_genres = genre;
        if (type === 'kdrama') params2.with_original_language = 'ko';
        if (kind === 'tv' && sort === 'new') params2.sort_by = 'first_air_date.desc';
        const d = await cached('brt:' + type + ':' + genre + ':' + sort + ':' + page, 6 * 60 * 60 * 1000, () => tmdb('/discover/' + kind, params2));
        items = ((d && d.results) || []).map((m) => normTmdb(m, kind)).filter(Boolean);
        if (genre) {
          const gname = (TMDB_GENRES[genre] || '');
          items.forEach((i) => { if (gname && !i.genres.length) i.genres = [gname]; });
        }
      } else {
        out.innerHTML = keyCardHTML() + '<p class="empty">المسلسلات والأفلام هنا محتاجة مفتاح TMDB.</p>';
        loading = false;
        return;
      }

      if (!items.length) done = true;
      const html = gridHTML(items);
      if (reset) out.innerHTML = '';
      out.insertAdjacentHTML('beforeend', html);
      const btn = document.getElementById('more-btn');
      if (btn) btn.remove();
      if (!done) {
        out.insertAdjacentHTML('beforeend', '<div style="text-align:center;margin:16px 0"><button class="btn" id="more-btn" type="button">حمّل أكتر</button></div>');
        document.getElementById('more-btn').addEventListener('click', () => { page++; load(false); });
      }
    } catch (err) {
      out.innerHTML = errorHTML(err);
    }
    loading = false;
  }

  document.getElementById('types').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    type = b.dataset.t; genre = '';
    Array.prototype.forEach.call(document.getElementById('types').children, (x) => x.classList.toggle('on', x === b));
    paintGenres(); paintSorts(); load(true);
  });
  document.getElementById('genres').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    genre = b.dataset.g;
    Array.prototype.forEach.call(document.getElementById('genres').children, (x) => x.classList.toggle('on', x === b));
    load(true);
  });
  document.getElementById('sorts').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    sort = b.dataset.s;
    Array.prototype.forEach.call(document.getElementById('sorts').children, (x) => x.classList.toggle('on', x === b));
    load(true);
  });

  paintGenres(); paintSorts(); load(true);
}

const TMDB_GENRES = { '28': 'أكشن', '12': 'مغامرة', '16': 'أنيميشن', '35': 'كوميدي', '80': 'جريمة', '99': 'وثائقي', '18': 'دراما', '10751': 'عائلي', '14': 'فانتازيا', '36': 'تاريخي', '27': 'رعب', '10402': 'موسيقى', '9648': 'غموض', '10749': 'رومانسي', '878': 'خيال علمي', '53': 'إثارة', '10752': 'حرب', '37': 'غرب أمريكي' };

/* ===== DETAIL ===== */
const DETAIL_Q = 'query($id:Int){ Media(id:$id){ ' + MEDIA_F +
  ' bannerImage duration siteUrl tags { name rank isMediaSpoiler } staff(perPage:4){ nodes { name { full } } }' +
  ' relations { edges { relationType node { id type format title { romaji english } coverImage { large } } } }' +
  ' recommendations(perPage:10, sort:RATING_DESC){ nodes { mediaRecommendation { ' + MEDIA_F + ' } } } } }';

async function viewDetail(src, parts) {
  setTitle('…');
  mainEl.innerHTML = '<p class="loading">بيحمّل…</p>';
  try {
    let item = null, extra = '';
    if (src === 'anilist') {
      const id = parseInt(parts[0], 10);
      const d = await cached('d:ani:' + id, 6 * 60 * 60 * 1000, () => ani(DETAIL_Q, { id: id }));
      const m = d && d.Media;
      if (!m) throw new Error('مش موجود');
      item = normAni(m);
      item.backdrop = m.bannerImage || (m.coverImage && m.coverImage.large);
      item.duration = m.duration;
      item.siteUrl = m.siteUrl;
      item.staff = (m.staff && m.staff.nodes || []).map((s) => s.name.full).join('، ');
      item.tags = (m.tags || []).filter((t) => !t.isMediaSpoiler).slice(0, 8).map((t) => t.name);
      if (m.nextAiringEpisode) item.next = m.nextAiringEpisode;
      const recs = ((m.recommendations && m.recommendations.nodes) || []).map((r) => normAni(r.mediaRecommendation)).filter(Boolean);
      extra = recs.length ? sectionHTML('مقترحات شبهه', '', rowHTML(recs)) : '';
      const rel = ((m.relations && m.relations.edges) || []).map((e) => {
        const n = e.node; if (!n) return null;
        return { src: 'anilist', id: n.id, kind: n.type === 'ANIME' ? 'anime' : 'manga', title: (n.title && (n.title.english || n.title.romaji)) || '', cover: n.coverImage && n.coverImage.large, format: n.format, country: 'JP' };
      }).filter(Boolean);
      if (rel.length) extra += sectionHTML('أجزاء ومواسم مرتبطة', '', rowHTML(rel));
    } else if (src === 'tmdb') {
      const kind = parts[0], id = parseInt(parts[1], 10);
      const d = await cached('d:tmdb:' + kind + ':' + id, 6 * 60 * 60 * 1000, () => tmdb('/' + kind + '/' + id, {}));
      item = normTmdb(d, kind);
      item.backdrop = d.backdrop_path ? TMDB_BIG + d.backdrop_path : item.cover;
      item.desc = d.overview || '';
      item.runtime = d.runtime || (d.episode_run_time && d.episode_run_time[0]) || null;
      item.seasons = d.number_of_seasons || null;
      item.episodes = d.number_of_episodes || null;
      item.total = kind === 'tv' ? item.episodes : null;
      item.networks = ((d.networks || d.production_companies || []).map((x) => x.name).slice(0, 2).join('، '));
      item.siteUrl = 'https://www.themoviedb.org/' + kind + '/' + id;
      item.tmdbStatus = d.status || '';
      item.homepage = d.homepage || '';
    } else {
      const id = parseInt(parts[0], 10);
      const d = await cached('d:tv:' + id, 6 * 60 * 60 * 1000, () => jfetch(TVM + '/shows/' + id + '?embed[]=nextepisode'));
      item = normTv(d);
      item.backdrop = (d.image && (d.image.original || d.image.medium)) || item.cover;
      item.siteUrl = d.url;
      item.network = (d.network && d.network.name) || (d.webChannel && d.webChannel.name) || '';
      item.airtime = d.schedule ? ((d.schedule.days || []).join('، ') + ' ' + (d.schedule.time || '')) : '';
      item.tmdbStatus = d.status || '';
      item.episodes = d.number_of_episodes || null;
      if (d._embedded && d._embedded.nextepisode) {
        const ne = d._embedded.nextepisode;
        item.next = { episode: ne.number, airingAt: Math.floor(new Date(ne.airstamp).getTime() / 1000) };
      }
    }

    const key = keyOf(item);
    const inList = findInList(key);
    const stats = [];
    if (item.score) stats.push([item.score + '%', 'التقييم']);
    if (item.year) stats.push([item.year, 'السنة']);
    if (item.total) stats.push([item.total, item.unit === 'دقيقة' ? 'دقيقة' : item.unit]);
    else if (item.episodes) stats.push([item.episodes, 'حلقة']);
    if (item.status || item.tmdbStatus) stats.push([STATUS_AR[item.status] || TMDB_STATUS_AR[item.tmdbStatus] || item.tmdbStatus, 'الحالة']);

    let html = '';
    html += '<div class="hero">' +
      (item.backdrop ? '<img class="bg" src="' + esc(item.backdrop) + '" alt="">' : '') +
      '<div class="veil"></div><div class="info"><h2>' + esc(item.title) + '</h2>' +
      (item.alt && item.alt !== item.title ? '<div class="alt">' + esc(item.alt) + '</div>' : '') +
      '<div class="tags"><span>' + esc(kindLabel(item)) + '</span>' +
      (item.country ? '<span>' + esc(COUNTRY_AR[item.country] || item.country) + '</span>' : '') +
      (item.genres || []).slice(0, 3).map((g) => '<span>' + esc(GENRE_AR[g] || g) + '</span>').join('') +
      '</div></div></div>';

    if (stats.length) {
      html += '<div class="stat-row">' + stats.slice(0, 4).map((s) => '<div class="stat"><b>' + esc(s[0]) + '</b><span>' + esc(s[1]) + '</span></div>').join('') + '</div>';
    }

    html += '<div class="actions">';
    if (inList) {
      html += '<button class="btn primary" data-act="inlist">✓ في قائمتك — ' + esc(LIST_STATUS[inList.status] || '') + '</button>';
      html += '<button class="btn ghost" data-act="remove">شيله</button>';
    } else {
      const dflt = (item.kind === 'anime' || item.kind === 'tv') ? 'watching' : 'reading';
      html += '<button class="btn primary" data-act="add" data-status="' + dflt + '">+ أضف لقائمتي</button>';
      html += '<button class="btn ghost" data-act="add" data-status="planned">مخطط</button>';
    }
    if (item.siteUrl) html += '<a class="btn ghost" href="' + esc(item.siteUrl) + '" target="_blank" rel="noopener">المصدر ↗</a>';
    html += '</div>';

    if (item.next && item.next.airingAt) {
      html += '<div class="note info">الحلقة الجاية: ' + esc(item.next.episode) + ' — ' + esc(timeAgo(item.next.airingAt)) + '</div>';
    }

    html += '<div class="block"><h3>القصة</h3><p dir="auto">' + (item.desc ? esc(item.desc) : 'مفيش وصف متاح.') + '</p>' +
      (item.desc ? '<button class="btn ghost tr-btn" id="tr-btn" type="button">ترجم للعربية</button><div id="tr-out" class="tr-out" hidden></div>' : '') + '</div>';

    if ((item.genres || []).length) {
      html += '<div class="block"><h3>التصنيفات</h3><div class="genres">' +
        item.genres.map((g) => '<span>' + esc(GENRE_AR[g] || g) + '</span>').join('') + '</div></div>';
    }

    const info = [];
    if (item.format) info.push(['النوع', FORMAT_AR[item.format] || item.format]);
    if (item.country) info.push(['بلد الأصل', COUNTRY_AR[item.country] || item.country]);
    if (item.duration) info.push(['مدة الحلقة', item.duration + ' دقيقة']);
    if (item.runtime) info.push(['المدة', item.runtime + ' دقيقة']);
    if (item.seasons) info.push(['المواسم', item.seasons]);
    if (item.episodes) info.push(['الحلقات', item.episodes]);
    if (item.staff) info.push(['العمل', item.staff]);
    if (item.network) info.push(['القناة', item.network]);
    if (item.networks) info.push(['الإنتاج', item.networks]);
    if (item.airtime) info.push(['الميعاد', item.airtime]);
    if (item.release) info.push(['البداية', item.release]);
    if (info.length) {
      html += '<div class="block"><h3>تفاصيل</h3><p>' + info.map((r) => r[0] + ': ' + r[1]).join('\n') + '</p></div>';
    }

    html += extra;
    mainEl.innerHTML = html;
    setTitle(item.title);
    bindDetailTranslate(item);

    mainEl.addEventListener('click', function onClick(e) {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act;
      if (act === 'add') {
        addToList(item, b.dataset.status);
        toast('اتضاف لقائمتك');
        viewDetail(src, parts);
      } else if (act === 'remove') {
        removeFromList(key);
        toast('اتشال من قائمتك');
        viewDetail(src, parts);
      } else if (act === 'inlist') {
        location.hash = '#/list';
      }
    }, { once: true });
  } catch (err) {
    mainEl.innerHTML = errorHTML(err);
  }
}

/* ===== MY LIST ===== */
async function viewList() {
  setTitle('قائمتي');
  let filter = 'all';

  function counts() {
    const c = { all: myList.length };
    Object.keys(LIST_STATUS).forEach((k) => { c[k] = myList.filter((x) => x.status === k).length; });
    return c;
  }

  function paint() {
    const c = counts();
    const tabs = [['all', 'الكل (' + c.all + ')']].concat(Object.keys(LIST_STATUS).map((k) => [k, LIST_STATUS[k] + ' (' + (c[k] || 0) + ')']));
    const items = filter === 'all' ? myList : myList.filter((x) => x.status === filter);
    let html = '<div class="statusbar">' + tabs.map((t) => '<button class="' + (t[0] === filter ? 'on' : '') + '" data-f="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>';

    if (!myList.length) {
      html += '<div class="empty">قائمتك فاضية. دوّر على أي حاجة واضغط "أضف لقائمتك" وهتلاقيها هنا، وبتتحفظ على تليفونك.</div>';
    } else if (!items.length) {
      html += '<div class="empty">مفيش حاجة في القسم ده.</div>';
    } else {
      html += '<div class="rows">' + items.map((x) => {
        const href = '#/d/' + x.src + '/' + (x.src === 'tmdb' ? x.kind + '/' : '') + x.id;
        const total = x.total ? ' / ' + x.total : '';
        return '<div class="row-item">' +
          '<a class="thumb" href="' + href + '">' + (x.cover ? '<img loading="lazy" src="' + esc(x.cover) + '" alt="">' : '') + '</a>' +
          '<div class="body"><a href="' + href + '" style="text-decoration:none;color:inherit"><div class="title">' + esc(x.title) + '</div></a>' +
          '<div class="meta"><span class="pill ' + x.status + '">' + esc(LIST_STATUS[x.status] || '') + '</span> ' +
          (x.year ? esc(x.year) + ' · ' : '') + '<span dir="ltr">' + x.progress + (x.total ? ' / ' + x.total : '') + '</span> ' + esc(x.unit || '') + '</div>' +
          '<div class="actions" style="margin:6px 0 0">' +
            '<button class="btn small" data-p="-" data-k="' + esc(x.key) + '">−</button>' +
            '<button class="btn small" data-p="+" data-k="' + esc(x.key) + '">+</button>' +
            '<button class="btn small ghost" data-cyc="' + esc(x.key) + '">تغيير الحالة</button>' +
            '<button class="btn small ghost" data-del="' + esc(x.key) + '">حذف</button>' +
          '</div></div></div>';
      }).join('') + '</div>';
    }
    mainEl.innerHTML = html;
  }

  mainEl.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.f) { filter = t.dataset.f; paint(); return; }
    if (t.dataset.p) {
      const it = findInList(t.dataset.k);
      if (!it) return;
      it.progress = Math.max(0, (it.progress || 0) + (t.dataset.p === '+' ? 1 : -1));
      if (it.total && it.progress >= it.total) { it.progress = it.total; it.status = 'completed'; }
      it.updatedAt = Date.now();
      saveList(); paint();
      return;
    }
    if (t.dataset.cyc) {
      const it = findInList(t.dataset.cyc);
      if (!it) return;
      const order = ['watching', 'reading', 'planned', 'completed', 'paused'];
      it.status = order[(order.indexOf(it.status) + 1) % order.length];
      it.updatedAt = Date.now();
      saveList(); paint();
      return;
    }
    if (t.dataset.del) {
      removeFromList(t.dataset.del);
      toast('اتشال');
      paint();
    }
  });

  paint();
}

/* ===== SETTINGS ===== */
async function viewSettings() {
  setTitle('إعدادات');
  const k = settings.tmdbKey || '';
  mainEl.innerHTML =
    '<div class="note info">الأنمي والمانجا والمانهوا والروايات شغالة على طول من AniList من غير أي مفتاح. الأفلام والمسلسلات من TMDB ومحتاجة مفتاح مجاني بيتحط مرة واحدة هنا.</div>' +
    '<div class="block"><h3>مفتاح TMDB</h3>' +
      '<div class="field"><label for="tmdbkey">API Key (v3 auth)</label>' +
      '<input id="tmdbkey" type="text" dir="ltr" placeholder="32 حرف/رقم" value="' + esc(k) + '" autocomplete="off" spellcheck="false">' +
      '<div class="hint">هتلاقيه في themoviedb.org ← الإعدادات ← API ← "API Key (v3 auth)". المفتاح ده للقراءة بس وبيتشحن مع التطبيق زي أي مفتاح عميل عام.</div></div>' +
      '<div class="actions"><button class="btn primary" id="savekey">حفظ</button><button class="btn" id="testkey">اختبر المفتاح</button></div>' +
      '<div id="keystate"></div>' +
    '</div>' +
    '<div class="block"><h3>مفتاح Gemini (اختياري)</h3>' +
      '<div class="field"><label for="gemkey">Google AI Studio API Key</label>' +
      '<input id="gemkey" type="text" dir="ltr" placeholder="AIza..." value="' + esc(settings.geminiKey || '') + '" autocomplete="off" spellcheck="false">' +
      '<div class="hint">المفتاح بيتحفظ على تليفونك بس، ومش بيتبعت لأي حد غير جوجل وقت الترجمة. لو حطيته، ترجمة الفصول بتبقى أدق بكتير لأن الموديل بيقرأ الجملة اللي جانبها؛ من غيره الترجمة المجانية زي ما هي.</div></div>' +
      '<div class="actions"><button class="btn primary" id="savegem">حفظ المفتاح</button><button class="btn ghost" id="cleargem">امسح المفتاح</button></div>' +
      '<div id="gemstate"><div class="hint">طلبات الترجمة اللي اتعملت: ' + geminiCalls() + '</div></div>' +
    '</div>' +
    '<div class="block"><h3>البيانات والخصوصية</h3><p>قائمتك محفوظة على تليفونك بس (localStorage)، مفيش حساب ولا سيرفر بيستقبلها. آخر بيانات بتتخزن مؤقتًا عشان التطبيق يفتح أوفلاين.</p>' +
      '<div class="actions" style="margin-top:10px"><button class="btn ghost" id="clearcache">امسح الكاش</button></div></div>' +
    '<div class="block"><h3>تثبيت على التليفون</h3><p>أندرويد (كروم): من قائمة ⋮ اختار "إضافة إلى الشاشة الرئيسية".\nآيفون (سفاري): زر المشاركة ← "إضافة إلى الشاشة الرئيسية".</p></div>' +
    '<div class="block"><h3>مصادر البيانات</h3><p>AniList (أنمي، مانجا، مانهوا، روايات) — بدون مفتاح.\nTMDB (أفلام ومسلسلات) — بمفتاح مجاني.\nTVmaze (مسلسلات) — بدون مفتاح، بيستخدم لما مفيش مفتاح TMDB.</p></div>' +
    '<div class="block"><h3>عن التطبيق</h3><p>نسخة 1.0 — تطبيق ويب مثبّت (PWA) بيشتغل أوفلاين بعد أول فتحة.</p></div>';

  document.getElementById('savekey').addEventListener('click', () => {
    settings.tmdbKey = document.getElementById('tmdbkey').value.trim();
    saveSettings(); clearCache();
    document.getElementById('keystate').innerHTML = settings.tmdbKey ? '<div class="note ok">اتحفظ. افتح الرئيسية وهتلاقي الأفلام.</div>' : '<div class="note warn">المفتاح فاضي، الأفلام هتختفي.</div>';
  });

  document.getElementById('testkey').addEventListener('click', async () => {
    settings.tmdbKey = document.getElementById('tmdbkey').value.trim();
    saveSettings();
    const st = document.getElementById('keystate');
    st.innerHTML = '<div class="note info">بجرّب…</div>';
    try {
      const d = await tmdb('/movie/now_playing', { region: 'EG', page: 1 });
      const n = (d.results || []).length;
      st.innerHTML = '<div class="note ok">المفتاح شغال — رجّع ' + n + ' فيلم في السينما دلوقتي.</div>';
      clearCache();
    } catch (e) {
      st.innerHTML = '<div class="note warn">المفتاح مش شغال (' + esc(e.message) + '). اتأكد إنه مفتاح v3 من غير مسافات.</div>';
    }
  });

  document.getElementById('savegem').addEventListener('click', () => {
    settings.geminiKey = document.getElementById('gemkey').value.trim();
    saveSettings();
    document.getElementById('gemstate').innerHTML = settings.geminiKey
      ? '<div class="note ok">اتحفظ. ترجمة الفصول هتستخدم Gemini من دلوقتي. لو المفتاح غلط أو خلصت الحصة، الترجمة المجانية بترجع لوحدها.</div>'
      : '<div class="hint">مفيش مفتاح، الترجمة المجانية زي ما هي.</div>';
  });

  document.getElementById('cleargem').addEventListener('click', () => {
    settings.geminiKey = '';
    saveSettings();
    document.getElementById('gemkey').value = '';
    document.getElementById('gemstate').innerHTML = '<div class="hint">المفتاح اتمسح، الترجمة المجانية زي ما هي.</div>';
  });

  document.getElementById('clearcache').addEventListener('click', () => { clearCache(); toast('الكاش اتمسح'); });
}


/* ===== TRANSLATION ===== */
const TRKEY = 'otaku.trcache.v1';
let trCache = LS.get(TRKEY, {});
let trDirty = false;
function trSaveSoon() { if (trDirty) { LS.set(TRKEY, trCache); trDirty = false; } }
setInterval(trSaveSoon, 4000);
function trHash(s) { let h = 5381; for (let i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) | 0; } return 'h' + (h >>> 0); }
function trCached(text, tl) { return trCache[tl + '|' + trHash(text)] || ''; }
function trStore(text, tl, out) { trCache[tl + '|' + trHash(text)] = out; trDirty = true; }

async function translateOnce(text, tl) {
  tl = tl || 'ar';
  text = String(text || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const hit = trCached(text, tl);
  if (hit) return hit;
  // 1) Google gtx (no key, CORS open)
  try {
    const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=auto&tl=' + tl +
      '&q=' + encodeURIComponent(text.slice(0, 3500));
    const r = await fetch(u);
    if (r.ok) {
      const j = await r.json();
      const out = ((j && j[0]) || []).map((p) => (p && p[0]) || '').join('').trim();
      if (out) { trStore(text, tl, out); return out; }
    }
  } catch (e) {}
  // 2) MyMemory fallback (no key)
  try {
    const u = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text.slice(0, 450)) + '&langpair=autodetect|' + tl;
    const r = await fetch(u);
    if (r.ok) {
      const j = await r.json();
      const out = ((j && j.responseData && j.responseData.translatedText) || '').trim();
      if (out && !/^MYMEMORY WARNING/i.test(out)) { trStore(text, tl, out); return out; }
    }
  } catch (e) {}
  return '';
}

async function translate(text, tl) {
  for (let i = 0; i < 3; i++) {
    const out = await translateOnce(text, tl);
    if (out) return out;
    await new Promise((r) => setTimeout(r, 900 + i * 1400));
  }
  return '';
}

const GCALLS = 'otaku.gemini.calls.v1';
function geminiCalls() { return LS.get(GCALLS, 0) || 0; }
function geminiBump() { const n = geminiCalls() + 1; LS.set(GCALLS, n); return n; }

async function geminiTranslatePage(items, key) {
  if (!key || !items || !items.length) return null;
  const prompt =
    'You translate manga speech bubbles into Modern Standard Arabic for an Egyptian reader.\n' +
    'The input is a JSON array of the bubbles of one manga page in reading order. ' +
    'Each item has id, text, before (the previous bubble) and after (the next bubble).\n' +
    'The text comes from OCR and may contain reading errors: merged words, stray symbols, wrong letters. ' +
    'Use before and after to repair obvious errors, then translate the repaired line.\n' +
    'Reply with a JSON array only, same length, same ids: [{"id": 0, "ar": "..."}]. ' +
    'Arabic inside ar only, no commentary, no transliteration, no Latin words unless the line has a name.\n\n' +
    JSON.stringify(items);
  const u = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=' +
    encodeURIComponent(key);
  const r = await fetch(u, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    })
  });
  if (!r.ok) throw new Error('gemini ' + r.status);
  const j = await r.json();
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts;
  const raw = Array.isArray(parts) ? parts.map((x) => (x && x.text) || '').join('') : '';
  const clean = raw.replace(/^\s*```(json)?/i, '').replace(/```\s*$/, '').trim();
  if (!clean) return null;
  const arr = JSON.parse(clean);
  if (!Array.isArray(arr)) return null;
  const map = {};
  arr.forEach((o) => {
    if (o && o.id != null && typeof o.ar === 'string' && o.ar.trim()) map[o.id] = o.ar.trim();
  });
  return map;
}

function bindDetailTranslate(item) {
  const btn = mainEl.querySelector('#tr-btn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    const out = mainEl.querySelector('#tr-out');
    btn.disabled = true; btn.textContent = 'بيترجم…';
    out.hidden = false;
    out.innerHTML = '<p class="loading">بيترجم…</p>';
    const rows = [];
    const desc = await translate(item.desc || '');
    if (desc) rows.push(['القصة', desc]);
    const tt = await translate(item.title || '');
    if (tt) rows.push(['الاسم', tt]);
    const gs = (item.genres || []).slice(0, 6);
    if (gs.length) {
      const g = await translate(gs.join(', '));
      if (g) rows.push(['التصنيفات', g]);
    }
    if (rows.length) {
      out.innerHTML = rows.map((r) => '<div class="tr-line"><span class="tr-tag">' + esc(r[0]) + '</span><p dir="rtl">' + esc(r[1]) + '</p></div>').join('') +
        '<div class="tr-note">ترجمة آلية من جوجل — بتتحفظ على جهازك فمش بتتبعت تاني.</div>';
    } else {
      out.innerHTML = '<div class="note warn">الترجمة مش متاحة دلوقتي (يمكن مفيش نت).</div>';
    }
    btn.disabled = false; btn.textContent = 'ترجم للعربية';
  });
}

/* ===== IMAGE OCR + TRANSLATION ===== */
const TESS_VER = '5.1.1';
const TESS_LIB = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@' + TESS_VER + '/dist/tesseract.min.js',
  'https://unpkg.com/tesseract.js@' + TESS_VER + '/dist/tesseract.min.js'
];
const TESS_WORKER = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@' + TESS_VER + '/dist/worker.min.js',
  'https://unpkg.com/tesseract.js@' + TESS_VER + '/dist/worker.min.js'
];
const TESS_CORE = [
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0',
  'https://unpkg.com/tesseract.js-core@5.1.0'
];
const TESS_LANG = [
  { base: 'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_fast@main', gzip: false, probe: '/eng.traineddata' },
  { base: 'https://tessdata.projectnaptha.com/4.0.0', gzip: true, probe: '/eng.traineddata.gz' }
];

function loadScriptOnce(src) {
  return new Promise((res, rej) => {
    const ex = document.querySelector('script[data-src="' + src + '"]');
    if (ex) { if (ex.dataset.done) return res(); ex.addEventListener('load', () => res()); ex.addEventListener('error', () => rej(new Error('script'))); return; }
    const s = document.createElement('script');
    s.src = src; s.dataset.src = src; s.async = true;
    s.onload = () => { s.dataset.done = '1'; res(); };
    s.onerror = () => rej(new Error('script'));
    document.head.appendChild(s);
  });
}

async function reachable(u) {
  try { const r = await fetch(u, { method: 'HEAD', mode: 'cors' }); if (r.ok) return true; } catch (e) {}
  try { const r = await fetch(u, { mode: 'cors', headers: { Range: 'bytes=0-0' } }); return r.ok || r.status === 206; } catch (e) { return false; }
}

async function firstOk(list, probeFor, label) {
  for (let i = 0; i < list.length; i++) {
    if (await reachable(probeFor(list[i]))) return list[i];
  }
  throw new Error('مش قادر يحمّل ' + label + ' من أي سيرفر');
}

let tessEnvPromise = null;
function tessEnv() {
  if (tessEnvPromise) return tessEnvPromise;
  tessEnvPromise = (async () => {
    for (let i = 0; i < TESS_LIB.length; i++) {
      try { await loadScriptOnce(TESS_LIB[i]); if (window.Tesseract) break; } catch (e) {}
    }
    if (!window.Tesseract) throw new Error('مش قادر يحمّل محرك القراءة (tesseract.min.js)');
    const workerPath = await firstOk(TESS_WORKER, (x) => x, 'ملف العامل (worker.min.js)');
    const corePath = await firstOk(TESS_CORE, (x) => x + '/tesseract-core-simd.wasm.js', 'نواة القراءة (wasm)');
    const lang = await firstOk(TESS_LANG, (x) => x.base + x.probe, 'بيانات اللغة');
    return { workerPath: workerPath, corePath: corePath, langPath: lang.base, gzip: lang.gzip };
  })().catch((e) => { tessEnvPromise = null; throw e; });
  return tessEnvPromise;
}

async function ensureTesseract() { await tessEnv(); }

function detectBubbles(canvas) {
  try {
    const f = Math.min(1, 700 / canvas.width);
    const w = Math.max(1, Math.round(canvas.width * f));
    const h = Math.max(1, Math.round(canvas.height * f));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    g.drawImage(canvas, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const total = w * h;
    const white = new Uint8Array(total);
    for (let i = 0; i < total; i++) white[i] = px[i * 4] >= 190 ? 1 : 0;
    const lab = new Int32Array(total).fill(-1);
    const stack = new Int32Array(total);
    const comps = [];
    for (let s0 = 0; s0 < total; s0++) {
      if (!white[s0] || lab[s0] !== -1) continue;
      const id = comps.length;
      let sp = 0;
      stack[sp++] = s0; lab[s0] = id;
      let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && white[p - 1] && lab[p - 1] === -1) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (x < w - 1 && white[p + 1] && lab[p + 1] === -1) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (y > 0 && white[p - w] && lab[p - w] === -1) { lab[p - w] = id; stack[sp++] = p - w; }
        if (y < h - 1 && white[p + w] && lab[p + w] === -1) { lab[p + w] = id; stack[sp++] = p + w; }
      }
      comps.push({ id: id, minX: minX, minY: minY, maxX: maxX, maxY: maxY, count: count });
    }
    const out = [];
    comps.forEach((c) => {
      const bw = c.maxX - c.minX + 1, bh = c.maxY - c.minY + 1;
      if (bw < 0.05 * w || bh < 0.03 * h) return;
      const fill = c.count / (bw * bh);
      if (fill < 0.55) return;
      if (c.count > 0.25 * total) return;
      let dark = 0;
      for (let y = c.minY; y <= c.maxY; y++) {
        for (let x = c.minX; x <= c.maxX; x++) {
          const p = y * w + x;
          if (lab[p] !== c.id && px[p * 4] < 120) dark++;
        }
      }
      const txt = dark / c.count;
      if (txt < 0.015 || txt > 0.35) return;
      out.push({ x0: c.minX / f, y0: c.minY / f, x1: (c.maxX + 1) / f, y1: (c.maxY + 1) / f });
    });
    return out;
  } catch (e) { return []; }
}

function prepOcrImage(src, want) {
  return new Promise((resolve) => {
    const done = (v) => resolve(v);
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth, h = img.naturalHeight;
          if (!w || !h) return done({ canvas: null, scale: 1 });
          const cap = 4200;
          const base = Math.max(1, Math.min(2, cap / Math.max(w, h)));
          const scale = want ? Math.max(1, Math.min(2, Math.min(want, cap / Math.max(w, h)))) : base;
          if (scale <= 1.02) return done({ canvas: null, scale: 1 });
          const cv = document.createElement('canvas');
          cv.width = Math.round(w * scale);
          cv.height = Math.round(h * scale);
          const g = cv.getContext('2d');
          g.imageSmoothingEnabled = true;
          g.imageSmoothingQuality = 'high';
          g.drawImage(img, 0, 0, cv.width, cv.height);
          const id = g.getImageData(0, 0, cv.width, cv.height);
          const d = id.data;
          for (let i = 0; i < d.length; i += 4) {
            const v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
            d[i] = v; d[i + 1] = v; d[i + 2] = v;
          }
          g.putImageData(id, 0, 0);
          done({ canvas: cv, scale: scale });
        } catch (e) { done({ canvas: null, scale: 1 }); }
      };
      img.onerror = () => done({ canvas: null, scale: 1 });
      img.src = src;
    } catch (e) { done({ canvas: null, scale: 1 }); }
  });
}

async function ocrImage(src, lang, onProgress, wantScale) {
  const env = await tessEnv();
  const worker = await Tesseract.createWorker(lang, 1, {
    workerPath: env.workerPath,
    corePath: env.corePath,
    langPath: env.langPath,
    gzip: env.gzip,
    logger: onProgress || function () {}
  });
  await worker.setParameters({ tessedit_pageseg_mode: '3' });
  const prep = await prepOcrImage(src, wantScale);
  const res = await worker.recognize(prep.canvas || src);
  await worker.terminate();
  const data = (res && res.data) || { text: '' };
  data.__scale = prep.scale || 1;
  data.__bubbles = prep.canvas ? detectBubbles(prep.canvas) : [];
  return data;
}


function buildBlocks(data) {
  const out = [];
  const pushBlock = (lines) => {
    const ls = (lines || []).filter((l) => (l.text || '').trim().length > 1);
    if (!ls.length) return;
    const text = ls.map((l) => l.text.trim()).join(' ').replace(/\s+/g, ' ').trim();
    if (text.length < 2) return;
    const bb = { x0: 1e9, y0: 1e9, x1: 0, y1: 0 };
    let conf = 0;
    ls.forEach((l) => {
      const q = l.bbox || {};
      if (q.x0 != null) bb.x0 = Math.min(bb.x0, q.x0);
      if (q.y0 != null) bb.y0 = Math.min(bb.y0, q.y0);
      if (q.x1 != null) bb.x1 = Math.max(bb.x1, q.x1);
      if (q.y1 != null) bb.y1 = Math.max(bb.y1, q.y1);
      conf += (l.confidence || 0);
    });
    if (bb.x0 === 1e9) return;
    out.push({ text: text, conf: Math.round(conf / ls.length), bbox: bb, lines: ls });
  };

  if (Array.isArray(data.blocks) && data.blocks.length) {
    data.blocks.forEach((b) => {
      ((b.paragraphs) || []).forEach((p) => pushBlock(p.lines));
    });
  }
  if (!out.length && Array.isArray(data.lines) && data.lines.length) {
    const ls = data.lines.filter((l) => (l.text || '').trim().length > 1 && l.bbox);
    ls.sort((a, b) => (a.bbox.y0 - b.bbox.y0) || (a.bbox.x0 - b.bbox.x0));
    let group = [];
    let lastY1 = -1, avgH = 0;
    ls.forEach((l) => {
      const h = Math.max(1, l.bbox.y1 - l.bbox.y0);
      avgH = avgH ? (avgH * 0.7 + h * 0.3) : h;
      if (!group.length || (l.bbox.y0 - lastY1) < avgH * 1.2) {
        group.push(l);
      } else {
        pushBlock(group);
        group = [l];
      }
      lastY1 = l.bbox.y1;
    });
    pushBlock(group);
  }
  return out;
}

function renderOverlay(resEl, src, blocks) {
  const weak = blocks.some((b) => (b.conf || 0) < 45);
  resEl.innerHTML = '<div class="block"><h3>الترجمة على الصورة</h3>' +
    (weak ? '<div class="note warn">في فقاعات اتقرت بثقة ضعيفة. ده اللي طلع بالظبط — جرّب صورة أوضح أو قص الفقاعة لوحدها.</div>' : '') +
    '<div class="ov-wrap"><img id="ov-img" alt=""><div id="ov-layer"></div></div>' +
    '<div class="ov-modes"><button class="btn ghost ov-mode" data-mode="src" type="button">الأصل</button><button class="btn ghost ov-mode is-on" data-mode="ar" type="button">عربي</button><button class="btn ghost ov-mode" data-mode="both" type="button">الاتنين</button></div>' +
    '<div class="tr-note">دوس على أي فقاعة تشوف النص الأصلي، ودوس تاني ترجع للعربي.</div>' +
    '<div class="tr-note">الترجمة آلية وبتتحفظ على جهازك.</div></div>';

  let mode = 'ar';
  const img = mainEl.querySelector('#ov-img');
  const layer = mainEl.querySelector('#ov-layer');
  img.src = src;

  function pct(v, total) { return (v / total) * 100; }

  function splitChunks(text, weights) {
    var words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return weights.map(function () { return ''; });
    var n = weights.length;
    var total = weights.reduce(function (a, b) { return a + b; }, 0) || n;
    var out = [];
    var idx = 0;
    for (var i = 0; i < n; i++) {
      var left = n - i;
      var want = i === n - 1 ? words.length - idx : Math.round(words.length * (weights[i] / total));
      want = Math.max(1, Math.min(want, words.length - idx - (left - 1)));
      out.push(words.slice(idx, idx + want).join(' '));
      idx += want;
    }
    return out;
  }

  function place() {
    let fallbackCount = 0;
    const nw = img.naturalWidth || 1;
    const nh = img.naturalHeight || 1;
    let html = '';
    blocks.forEach((b, bi) => {
      if (!String(b.ar || '').trim()) return;
      let rs = (b.rects && b.rects.length) ? b.rects.slice() : (b.bbox ? [b.bbox] : []);
      if (!rs.length) return;
      rs.sort(function (a, c) { return a.y0 - c.y0; });
      const weights = rs.map(function (r) { return Math.max(1, r.x1 - r.x0); });
      const arText = String(b.ar || '').trim();
      const chunks = splitChunks(arText, weights);
      const lineTexts = (b.lines || []).map(function (l) { return String((l && l.text) || '').trim(); });
      function boxText(li) {
        const own = String(chunks[li] || '').trim();
        if (own) return own;
        const src = String(lineTexts[li] || '').trim();
        if (src) { fallbackCount++; return src; }
        return arText;
      }
      rs.forEach(function (r, li) {
        const h = Math.max(1, r.y1 - r.y0);
        const nextY = (li + 1 < rs.length) ? rs[li + 1].y0 : (r.y1 + h * 0.6);
        const gap = Math.max(0, nextY - r.y1);
        html += '<div class="ov" data-b="' + bi + '" data-l="' + li + '"' +
          ' data-top="' + pct(r.y0, nh) + '" data-h="' + pct(h, nh) + '"' +
          ' data-next="' + pct(nextY, nh) + '" data-gap="' + pct(gap, nh) + '"' +
          ' style="left:' + pct(r.x0, nw) + '%;top:' + pct(r.y0, nh) + '%;width:' + pct(r.x1 - r.x0, nw) + '%;height:' + pct(h, nh) + '%">' +
          esc(boxText(li)) + '</div>';
      });
    });
    layer.innerHTML = html;
    window.__ovFallback = fallbackCount;
    fitBoxes();
    setMode(mode);
  }

  function fitOne(el) {
    const hPct = parseFloat(el.getAttribute('data-h')) || 1;
    const gPct = parseFloat(el.getAttribute('data-gap')) || 0;
    el.style.height = hPct + '%';
    let fs = 8;
    el.style.fontSize = fs + 'px';
    while (fs < 26 && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) {
      fs++;
      el.style.fontSize = fs + 'px';
    }
    if (fs === 8) {
      el.style.height = (hPct + gPct * 0.9) + '%';
      fs = 8;
      el.style.fontSize = fs + 'px';
      while (fs < 26 && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth) {
        fs++;
        el.style.fontSize = fs + 'px';
      }
    }
    el.style.fontSize = Math.max(8, fs - 1) + 'px';
  }

  function fitBoxes() {
    layer.querySelectorAll('.ov').forEach(fitOne);
  }

  function setMode(m) {
    mode = m || 'ar';
    layer.classList.toggle('ov-off', mode === 'src');
    layer.classList.toggle('ov-both', mode === 'both');
    layer.querySelectorAll('.ov').forEach(function (el) {
      if (mode === 'both') {
        const top = parseFloat(el.getAttribute('data-top')) || 0;
        const h = parseFloat(el.getAttribute('data-h')) || 0;
        const next = parseFloat(el.getAttribute('data-next')) || 0;
        const belowTop = top + h;
        el.style.top = (belowTop + h <= next ? belowTop : Math.max(0, top - h)) + '%';
        el.style.height = h + '%';
        el.style.fontSize = '';
        el.style.fontSize = Math.max(8, Math.min(18, Math.round(el.clientHeight * 0.62))) + 'px';
      } else {
        el.style.top = (parseFloat(el.getAttribute('data-top')) || 0) + '%';
        fitOne(el);
      }
    });
    Array.prototype.forEach.call(mainEl.querySelectorAll('.ov-mode'), function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-mode') === mode);
    });
  }

  function afterPlace() { drawDebug(); }
  if (img.complete && img.naturalWidth) { place(); afterPlace(); }
  else img.addEventListener('load', function () { place(); afterPlace(); });

  layer.addEventListener('click', (e) => {
    const ov = e.target.closest('.ov');
    if (!ov) return;
    const b = blocks[+ov.dataset.i];
    if (!b) return;
    ov.classList.toggle('ov-src');
    ov.textContent = ov.classList.contains('ov-src') ? b.text : (b.ar || '');
  });
  Array.prototype.forEach.call(mainEl.querySelectorAll('.ov-mode'), (b) => {
    b.addEventListener('click', () => setMode(b.getAttribute('data-mode')));
  });
}

async function viewTr() {
  setTitle('ترجمة صورة');
  mainEl.innerHTML =
    '<div class="note info">اختار صورة صفحة مانجا أو رواية، والتطبيق يقرا النص منها ويترجمه عربي. القراءة بتحصل على جهازك بمحرك مفتوح (Tesseract) والترجمة من جوجل — من غير أي مفتاح ولا حساب.</div>' +
    '<div class="block"><h3>الصورة</h3>' +
      '<div class="field"><label for="ocr-lang">اللغة اللي في الصورة</label>' +
        '<select id="ocr-lang"><option value="eng">إنجليزي</option><option value="chi_sim">صيني (مبسط)</option><option value="chi_tra">صيني (تقليدي)</option><option value="kor">كوري</option></select>' +
        '<div class="hint">اختار نفس لغة الصفحة. لو غلط، النص هيطلع حروف مبعثرة.</div></div>' +
      '<div class="field"><label for="ocr-file">صورة من تليفونك</label><input type="file" id="ocr-file" accept="image/*">' +
        '<div class="hint">بتتقري على جهازك ومش بتترفع لأي سيرفر.</div></div>' +
      '<div class="field"><label for="ocr-url">أو رابط صورة</label><input type="url" id="ocr-url" dir="ltr" placeholder="https://..."></div>' +
      '<div class="actions"><button class="btn primary" id="ocr-go" type="button">اقرا وترجم</button></div>' +
    '</div>' +
    '<div id="ocr-status" class="note info" hidden></div>' +
    '<div id="ocr-preview" class="ocr-preview" hidden></div>' +
    '<div id="ocr-result"></div>' +
    '<div class="block"><h3>الحدود بصراحة</h3><p>الصفحات المطبوعة والفقاعات الأفقية بتتقرا كويس. المانجا اليابانية اللي بنص عمودي، والخطوط المزخرفة أو المكتوبة بالإيد، بتطلع ناقصة أو غلط. الترجمة آلية، فالأسماء والمصطلحات الخاصة ممكن تتترجم حرفيًا. مفيش ترجمة للصور اللي فيها نص جوه الرسم نفسه.</p></div>';

  const fileEl = mainEl.querySelector('#ocr-file');
  const urlEl = mainEl.querySelector('#ocr-url');
  const langEl = mainEl.querySelector('#ocr-lang');
  const goEl = mainEl.querySelector('#ocr-go');
  const statusEl = mainEl.querySelector('#ocr-status');
  const prevEl = mainEl.querySelector('#ocr-preview');
  const resEl = mainEl.querySelector('#ocr-result');
  let picked = null;

  fileEl.addEventListener('change', () => {
    const f = fileEl.files && fileEl.files[0];
    if (!f) return;
    picked = URL.createObjectURL(f);
    urlEl.value = '';
    prevEl.hidden = false;
    prevEl.innerHTML = '<img alt="الصورة المختارة" src="' + picked + '">';
    resEl.innerHTML = '';
  });

  goEl.addEventListener('click', async () => {
    let src = picked;
    if (!src && urlEl.value.trim()) {
      const u = urlEl.value.trim();
      let b = null;
      try {
        const r = await fetch(u, { mode: 'cors' });
        if (!r.ok) throw new Error('http ' + r.status);
        b = await r.blob();
        if (!/^image\//.test(b.type || '')) throw new Error('notimg');
      } catch (e) {
        resEl.innerHTML = '<div class="note warn">الرابط ده مش متقرؤ من التطبيق. أغلب المواقع بتمنع تطبيق على نطاق تاني إنه يقرا صورها (حماية اسمها CORS)، والمتصفح بيدي نفس رسالة "مفيش نت" في الحالة دي.<br>الحل: نزّل الصورة على تليفونك واختارها من "صورة من تليفونك"، أو جرّب رابط صورة من موقع بيسمح بالقراءة.</div>';
        return;
      }
      src = URL.createObjectURL(b);
      prevEl.hidden = false;
      prevEl.innerHTML = '<img alt="الصورة" src="' + esc(src) + '">';
    }
    if (!src) { toast('اختار صورة أو رابط الأول'); return; }
    goEl.disabled = true;
    statusEl.hidden = false;
    statusEl.textContent = 'بيحمّل محرك القراءة… (أول مرة بس)';
    resEl.innerHTML = '';
    try {
      const data = await ocrImage(src, langEl.value, (m) => {
        if (m && m.status === 'recognizing text') statusEl.textContent = 'بيقرا الصورة… ' + Math.round((m.progress || 0) * 100) + '%';
        else if (m && m.status) statusEl.textContent = 'بيجهّز… ' + m.status;
      });
      const blocks = buildBlocks(data);
      const usable = blocks.filter((b) => b.text.length > 1);
      if (!usable.length) {
        statusEl.hidden = true;
        resEl.innerHTML = '<div class="note warn">مفيش نص اتقرا. جرّب صورة أوضح، أو غيّر اللغة، أو قص الصفحة على الفقاعة.</div>';
        goEl.disabled = false;
        return;
      }
      const todo = usable.slice(0, 25);
      const out = [];
      for (let i = 0; i < todo.length; i++) {
        statusEl.textContent = 'بيترجم… ' + (i + 1) + ' / ' + todo.length;
        let ar = await translate(todo[i].text);
        if (!ar || !String(ar).trim() || String(ar).trim() === String(todo[i].text).trim()) {
          const parts = [];
          const ls = todo[i].lines || [];
          for (let k = 0; k < ls.length; k++) {
            const one = await translate(String((ls[k] && ls[k].text) || '').trim());
            if (one && String(one).trim()) parts.push(String(one).trim());
          }
          if (parts.length) ar = parts.join(' ');
        }
        out.push({ text: todo[i].text, ar: ar || todo[i].text, conf: todo[i].conf, bbox: todo[i].bbox, lineCount: (todo[i].lines || []).length, lines: todo[i].lines,
          rects: (todo[i].lines || []).map((l) => l.bbox).filter(Boolean) });
      }
      statusEl.hidden = true;
      renderOverlay(resEl, src, out);
    } catch (e) {
      statusEl.hidden = true;
      const msg = String((e && e.message) || e);
      if (/^مش قادر/.test(msg)) {
        resEl.innerHTML = '<div class="note warn">' + esc(msg) + '. جرّب تاني بعد شوية، ولو كل مرة بيحصل كده قوللي.</div>';
        goEl.disabled = false;
        return;
      }
      const blocked = /NetworkError|Load failed|Failed to fetch|NetworkError|CORS|importScripts/i.test(msg);
      resEl.innerHTML = blocked
        ? '<div class="note warn">القراءة اتوقفت عند تحميل حاجة من برّه. أغلب السبب إن الموقع مانع القراءة من تطبيق تاني (CORS) أو محرك القراءة نفسه مش بيتحمّل. جرّب صورة من تليفونك بدل الرابط، واتأكد إن النت شغال.</div>'
        : '<div class="note warn">القراءة فشلت (' + esc(msg) + '). جرّب تاني.</div>';
    }
    goEl.disabled = false;
  });
}

/* ===== ROUTER ===== */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const i = h.indexOf('?');
  const path = i >= 0 ? h.slice(0, i) : h;
  const qs = i >= 0 ? h.slice(i + 1) : '';
  return { parts: path.split('/').filter(Boolean), params: new URLSearchParams(qs) };
}

function setActiveTab(name) {
  document.querySelectorAll('.tabbar a').forEach((a) => {
    a.classList.toggle('active', a.dataset.tab === name);
  });
}

async function route() {
  const { parts, params } = parseHash();
  const name = parts[0] || 'home';
  backBtn.hidden = !(name === 'd');
  window.scrollTo(0, 0);

  if (name === 'home') { setActiveTab('home'); return viewHome(); }
  if (name === 'search') { setActiveTab('search'); return viewSearch(params); }
  if (name === 'browse') { setActiveTab('browse'); return viewBrowse(params); }
  if (name === 'list') { setActiveTab('list'); return viewList(); }
  if (name === 'settings') { setActiveTab('settings'); return viewSettings(); }
  if (name === 'tr') { setActiveTab('tr'); return viewTr(); }
  if (name === 'd') {
    setActiveTab('');
    const src = parts[1];
    const rest = parts.slice(2);
    return viewDetail(src, rest);
  }
  location.hash = '#/home';
}

backBtn.addEventListener('click', () => {
  if (history.length > 1) history.back(); else location.hash = '#/home';
});

window.addEventListener('hashchange', route);

/* خزّن البيانات persistent عشان المتصفح ما يمسحهاش لو المساحة قلت */
try {
  if (navigator.storage && navigator.storage.persisted) {
    navigator.storage.persisted().then(function (p) { if (!p && navigator.storage.persist) navigator.storage.persist(); }).catch(function () {});
  }
} catch (e) {}


/* امسح بيانات اللغة اليابانية القديمة من الكاش — مش محتاجينها وبتاخد 34 ميجا */
try {
  var _rq = indexedDB.open('keyval-store');
  _rq.onsuccess = function () {
    var _db = _rq.result;
    if (!_db.objectStoreNames.length) { _db.close(); return; }
    var _tx = _db.transaction(_db.objectStoreNames[0], 'readwrite');
    var _st = _tx.objectStore(_db.objectStoreNames[0]);
    var _cur = _st.openCursor();
    _cur.onsuccess = function (e) {
      var c = e.target.result;
      if (!c) { _db.close(); return; }
      if (String(c.key).indexOf('jpn') > -1) c.delete();
      c.continue();
    };
  };
} catch (e) {}
window.addEventListener('DOMContentLoaded', route);
if (document.readyState !== 'loading') route();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    let reloaded = false;
    function reloadOnce() {
      if (reloaded || sessionStorage.getItem('otaku.sw.reloaded') === '1') return;
      reloaded = true;
      sessionStorage.setItem('otaku.sw.reloaded', '1');
      location.reload();
    }
    navigator.serviceWorker.addEventListener('controllerchange', reloadOnce);
    navigator.serviceWorker.register('sw.js').then((reg) => {
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) reloadOnce();
        });
      });
      reg.update().catch(() => {});
    }).catch(() => {});
  });
}
