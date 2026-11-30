const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const gov = require('../gov24-snapshot.cjs');
const budget = require('../budget-search');
const municipal = require('../municipal-homepage-search.cjs');
const portal = require('../open-portal');
const { download, validateUrl } = require('../official-fetch');
const { inferInstitution, inferLeadingProvince } = require('../region-aliases');
const { records: municipalities } = require('../catalog-institutions.json');
const { search: searchInterviewNotices } = require('./interview-notices.cjs');

const PAGE_SIZE = 10;
const MAX_OFFSET = 99990;
const PORTAL_START = '20200101';
// See the budget validation notes for the reuse status of these sources.
const WEB_EXCLUDED_BUDGETS = ['안산시', '서귀포시', '동두천시', '대구광역시 북구', '경상북도'];
const SEOUL_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
});
const bundles = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript']
};
const assets = new Map(Object.entries(bundles).map(([url, [file, mime]]) =>
  [url, { mime, body: fs.readFileSync(path.join(__dirname, file)) }]));

function respond(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers
  });
  res.end(JSON.stringify(body));
}

function officialUrl(value) {
  try { validateUrl(value); return new URL(value).href; }
  catch { return null; }
}

function budgetUrl(value) {
  // The official Goheung budget page publishes the same indexed PDF paths over HTTPS.
  const legacyPrefix = 'http://www.goheung.go.kr/home/www/down/www648/2026_0/';
  if (typeof value === 'string' && value.startsWith(legacyPrefix)) value = 'https' + value.slice(4);
  return officialUrl(value);
}

function institution(parent, name) {
  return parent && name && !name.startsWith(parent) ? parent + ' ' + name : name || parent;
}

async function fetchPortal(args) {
  return portal.search(args, async (url, hops, deadline) => {
    const result = await download(url, hops, deadline, undefined, undefined, true);
    if (/정보공개포털\s*메뉴 점검 안내|점검 중인 메뉴의 이용을 일시 제한/.test(result.bytes.toString('utf8'))) {
      throw Object.assign(new Error('portal maintenance'), { code: 'PORTAL_MAINTENANCE' });
    }
    return result;
  });
}

function createServer({ portalSearch = fetchPortal, now = Date.now } = {}) {
  const active = new Map();
  const results = new Map();
  let pauseUntil = 0;
  let pauseCode = '';
  const busy = code => Object.assign(new Error(code), { code });

  function liveSearch(q, offset) {
    const date = SEOUL_DATE.format(now()).replaceAll('-', '');
    const key = JSON.stringify([q, offset, date]);
    const saved = results.get(key);
    if (saved?.expires > now()) return saved.value;
    if (active.has(key)) return active.get(key);
    if (pauseUntil > now()) throw busy(pauseCode);
    if (active.size >= 2) throw busy('PORTAL_BUSY');
    const task = Promise.resolve().then(() => portalSearch({
      q, startDate: PORTAL_START, endDate: date, page: offset / PAGE_SIZE + 1,
      scope: 'original', purpose: 'documents', deadline: now() + 8_000
    })).then(result => {
      const value = {
        items: result.items.map(x => ({
          title: x.title, region: x.institution, date: x.date, department: x.department,
          disclosure: x.disclosure, url: officialUrl(x.url)
        })),
        total: result.total,
        nextOffset: result.hasMore && offset < MAX_OFFSET ? offset + PAGE_SIZE : null,
        coverage: { startDate: PORTAL_START, endDate: date }
      };
      if (results.size >= 64) results.delete(results.keys().next().value);
      results.set(key, { value, expires: now() + 120_000 });
      return value;
    }).catch(error => {
      const maintenance = error.code === 'PORTAL_MAINTENANCE';
      const until = now() + (maintenance ? 300_000 : 60_000);
      if (until > pauseUntil) {
        pauseUntil = until;
        pauseCode = maintenance ? 'PORTAL_MAINTENANCE' : 'PORTAL_UNAVAILABLE';
      }
      throw busy(pauseCode);
    }).finally(() => active.delete(key));
    active.set(key, task);
    return task;
  }

  function savedSearch(type, args) {
    if (type === 'gov') {
      const result = gov.search({ ...args, verifiedWebEvidence: true });
      return {
        items: result.items.map(x => ({
          title: x.title, region: x.institution, url: x.url,
          ...(x.matchBasis && { matchBasis: { ...x.matchBasis, sourceUrl: officialUrl(x.matchBasis.sourceUrl) } })
        })),
        total: result.total, nextOffset: result.nextOffset,
        snapshot: result.snapshot, ambiguous: Boolean(result.ambiguousInstitution),
        coverage: { date: result.scope.fetchedAt, records: result.scope.records }
      };
    }
    if (type === 'municipal') {
      const result = municipal.search({ ...args, sourceLimit: 1, contentLimit: 1 },
        path.join(__dirname, '../data/municipal-kogl1-20261106.json'));
      return {
        items: result.items.map(x => ({
          title: x.name, region: institution(x.parent, x.institution), url: officialUrl(x.source)
        })),
        total: result.total, nextOffset: result.nextOffset,
        snapshot: result.snapshot, ambiguous: Boolean(result.ambiguousInstitution),
        coverage: { sources: result.scope.totalSources }
      };
    }
    const result = budget.search({ ...args, excludedInstitutions: WEB_EXCLUDED_BUDGETS, includeDetails: true });
    return {
      items: result.items.map(x => ({
        title: x.name, region: institution(x.parent, x.institution),
        department: x.department, amount: x.budget, unit: x.unit, page: x.page, url: budgetUrl(x.source),
        ...(x.detailEvidence && { detailEvidence: x.detailEvidence })
      })),
      total: result.totalCandidateRows, nextOffset: result.nextOffset,
      ambiguous: Boolean(result.ambiguousInstitution),
      coverage: { year: result.scope.year }, notice: result.searchNotice
    };
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return respond(res, 405, { error: '지원하지 않는 요청입니다.' }, { Allow: 'GET, HEAD' });
    }
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { return respond(res, 400, { error: '요청 주소를 확인해 주세요.' }); }
    if (url.pathname === '/health') return respond(res, 200, { status: 'ok' });
    const asset = assets.get(url.pathname);
    if (asset) {
      res.writeHead(200, { 'Content-Type': asset.mime + '; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : asset.body);
    }
    if (url.pathname !== '/api/search') return respond(res, 404, { error: '페이지를 찾을 수 없습니다.' });

    const q = (url.searchParams.get('q') || '').trim();
    const region = (url.searchParams.get('region') || '').trim();
    const type = url.searchParams.get('type') || 'gov';
    const snapshot = url.searchParams.get('snapshot');
    const rawOffset = url.searchParams.get('offset') ?? '0';
    const offset = Number(rawOffset);
    if (!q || q.length > 100 || region.length > 80 || !/^\d{1,5}$/.test(rawOffset) ||
        offset > MAX_OFFSET || offset % PAGE_SIZE || !['gov', 'budget', 'municipal', 'portal'].includes(type) ||
        (type === 'portal' && region) || (snapshot !== null &&
          (!['gov', 'municipal'].includes(type) || !/^[a-f0-9]{64}$/.test(snapshot)))) {
      return respond(res, 400, { error: '검색어와 검색 조건을 확인해 주세요.' });
    }
    try {
      const inferred = type !== 'portal' && !region && inferLeadingProvince(q, municipalities);
      const selected = region || (inferred && (inferInstitution(q, municipalities) || inferred));
      const args = { q, offset, limit: PAGE_SIZE, ...(selected && { institution: selected }) };
      const data = type === 'portal' ? await liveSearch(q, offset) : savedSearch(type, args);
      if (snapshot && snapshot !== data.snapshot) {
        return respond(res, 409, { error: '자료가 갱신됐습니다. 처음부터 검색해 주세요.', code: 'SNAPSHOT_CHANGED' });
      }
      const officialNotices = offset === 0 && (type === 'gov' || type === 'municipal')
        ? searchInterviewNotices(args) : [];
      return respond(res, 200, {
        ...data,
        ...(inferred && { inferredRegion: selected }),
        ...(officialNotices.length && { officialNotices })
      });
    } catch (error) {
      const portalErrors = {
        PORTAL_MAINTENANCE: ['정보공개포털이 정보목록과 원문정보 메뉴를 점검하고 있습니다.', 300],
        PORTAL_BUSY: ['정보공개 문서 검색 요청이 몰렸습니다. 잠시 후 다시 검색해 주세요.', 8],
        PORTAL_UNAVAILABLE: ['정보공개포털에 연결하지 못했습니다. 잠시 후 다시 검색해 주세요.', 60]
      };
      const upstream = portalErrors[error.code];
      if (upstream) {
        return respond(res, 503, { error: upstream[0], code: error.code }, { 'Retry-After': String(upstream[1]) });
      }
      console.error('Web search error (%s): %s', type, error.message);
      return respond(res, 500, { error: '검색을 완료하지 못했습니다. 잠시 후 다시 검색해 주세요.' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4174);
  createServer().listen(port, process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1'), () => {
    console.log('이웃정책 웹 준비 완료');
  });
}
module.exports = { createServer };
