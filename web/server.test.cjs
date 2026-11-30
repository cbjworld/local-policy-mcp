const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { createServer } = require('./server.cjs');

async function start(t, options) {
  const server = createServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));

  async function search(params) {
    const url = new URL('/api/search', `http://127.0.0.1:${server.address().port}`);
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  }

  return { server, search };
}

test('government results include official service URLs and the dataset collection date', async t => {
  const { search } = await start(t);
  const result = await search({ type: 'gov', q: '청년 면접' });
  assert.equal(result.status, 200);
  assert.equal(result.body.items.length, 10);
  assert.equal(result.body.nextOffset, 10);
  assert.match(result.body.snapshot, /^[a-f0-9]{64}$/);

  const catalog = require('../data/gov24-national-20261110.json');
  assert.equal(result.body.coverage.date, catalog.fetchedAt);
  assert.equal(result.body.coverage.records, catalog.records.length);
  for (const item of result.body.items) {
    const url = new URL(item.url);
    assert.match(url.hostname, /^(?:[a-z0-9-]+\.)*gov\.kr$/);
    assert.ok(catalog.records.some(row => row.title === item.title && row.url === item.url));
  }

  const next = await search({ type: 'gov', q: '청년 면접', offset: result.body.nextOffset, snapshot: result.body.snapshot });
  assert.equal(next.status, 200);
  assert.equal(next.body.total, result.body.total);
  assert.equal(next.body.snapshot, result.body.snapshot);
  assert.ok(next.body.items.every(x => !result.body.items.some(y => y.url === x.url)));
  const changed = await search({ type: 'gov', q: '청년 면접', offset: 10, snapshot: '0'.repeat(64) });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, 'SNAPSHOT_CHANGED');
});

test('the public budget search omits excluded rows and keeps verified original references', async t => {
  const { search } = await start(t);
  const budget = require('../budget-search');
  const exclusions = [
    { q: '청년부동산 중개보수 및 이사비', region: '안산시' },
    { q: '산후조리비', region: '서귀포시' },
    { q: '주민자치센터 운영', region: '동두천시' },
    { q: '부패방지업무추진', region: '대구광역시 북구' },
    { q: '사회적약자범죄전담여청수사팀역량강화', region: '경상북도' }
  ];
  for (const { q, region } of exclusions) {
    assert.ok(budget.search({ q, institution: region }).items.length > 0);
  }
  for (const params of [...exclusions, { q: '안산시 ' + exclusions[0].q }]) {
    const result = await search({ type: 'budget', ...params });
    assert.equal(result.status, 200, params.region ?? params.q);
    assert.deepEqual(result.body.items, [], params.region ?? params.q);
    assert.equal(result.body.total, 0, params.region ?? params.q);
    assert.equal(result.body.nextOffset, null, params.region ?? params.q);
  }

  const result = await search({ type: 'budget', q: '산후조리', region: '서울특별시 종로구' });
  assert.equal(result.status, 200);
  assert.equal(result.body.coverage.year, 2026);
  const item = result.body.items.find(row => row.title === '서울형 산후조리경비지원사업(보조)');
  assert.ok(item);
  assert.equal(item.region, '서울특별시 종로구');
  assert.equal(item.amount, 341_000);
  assert.equal(item.unit, '천원');
  assert.equal(item.page, 750);
  assert.equal(new URL(item.url).hostname, 'www.jongno.go.kr');
  const recycling = await search({ type: 'budget', q: '음식물처리기', region: '고흥군' });
  const goheung = recycling.body.items.find(row => row.title.includes('감량처리기'));
  assert.ok(goheung);
  assert.equal(goheung.amount, 30_000);
  assert.match(goheung.url, /^https:\/\/www\.goheung\.go\.kr\/home\/www\/down\/www648\/2026_0\/.*\.pdf$/);
  const includedDistrict = await search({ type: 'budget', q: '관광', region: '경주시' });
  assert.equal(includedDistrict.status, 200);
  assert.ok(includedDistrict.body.items.some(row => row.region === '경상북도 경주시'));
});

test('municipal search respects the region and identifies the source collection', async t => {
  const { search } = await start(t);
  const result = await search({ type: 'municipal', q: '이사비', region: '용인시' });
  assert.equal(result.status, 200);
  assert.ok(result.body.coverage.sources >= 1);
  assert.match(result.body.snapshot, /^[a-f0-9]{64}$/);
  const item = result.body.items.find(row => row.title.includes('무주택 청년 부동산 중개보수비·이사비 지원'));
  assert.ok(item);
  assert.equal(item.region, '경기도 용인시');
  assert.equal(new URL(item.url).hostname, 'www.yongin.go.kr');
  assert.ok(result.body.items.every(row => row.region === '경기도 용인시'));
  const changed = await search({ type: 'municipal', q: '이사비', region: '구미시', snapshot: result.body.snapshot });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.code, 'SNAPSHOT_CHANGED');
});

test('province in the query restricts results to that province unless a region was specified', async t => {
  const { search } = await start(t);
  const implied = await search({ type: 'gov', q: '부산 산후조리' });
  const explicit = await search({ type: 'gov', q: '산후조리', region: '부산광역시' });
  assert.equal(implied.body.inferredRegion, '부산광역시');
  assert.ok(implied.body.total > 0);
  assert.deepEqual(implied.body.items, explicit.body.items);
  assert.ok(implied.body.items.every(item => item.region.startsWith('부산광역시')));
});

test('portal maintenance pauses requests and differs from a successful empty search', async t => {
  let current = Date.parse('2026-11-29T18:00:00Z');
  let calls = 0;
  const { search } = await start(t, {
    now: () => current,
    portalSearch() {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('maintenance'), { code: 'PORTAL_MAINTENANCE' });
      return { items: [], total: 0, hasMore: false };
    }
  });

  const initial = await search({ type: 'portal', q: '청년 면접' });
  assert.equal(initial.status, 503);
  assert.equal(initial.body.code, 'PORTAL_MAINTENANCE');
  assert.equal(initial.headers.get('retry-after'), '300');
  assert.equal(initial.body.total, undefined);

  current += 299_000;
  const paused = await search({ type: 'portal', q: '산후조리' });
  assert.equal(paused.status, 503);
  assert.equal(paused.body.code, 'PORTAL_MAINTENANCE');
  assert.equal(calls, 1);

  current += 1_000;
  const recovered = await search({ type: 'portal', q: '청년 면접' });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.total, 0);
  assert.deepEqual(recovered.body.items, []);
  assert.equal(recovered.body.nextOffset, null);
  assert.equal(calls, 2);
});

test('portal searches propagate offsets, report the Korean date range and stop at the page cap', async t => {
  const calls = [];
  const { search } = await start(t, {
    now: () => Date.parse('2026-11-29T18:00:00Z'),
    portalSearch(args) {
      calls.push(args);
      return {
        items: [{ title: '운전면허 자진반납 지원 계획', institution: '고양시', date: '20261130',
          url: 'https://www.open.go.kr/othicInfo/infoList/infoListDetl.do?prdnNstRgstNo=Example' }],
        total: 100_002, hasMore: true
      };
    }
  });

  const params = { type: 'portal', q: '운전면허 반납' };
  const first = await search(params);
  assert.equal(first.status, 200);
  assert.equal(first.body.items[0].region, '고양시');
  assert.equal(new URL(first.body.items[0].url).hostname, 'www.open.go.kr');
  assert.equal(first.body.coverage.startDate, '20200101');
  assert.equal(first.body.coverage.endDate, '20261130');
  assert.equal(first.body.nextOffset, 10);

  const next = await search({ ...params, offset: 10 });
  assert.equal(next.status, 200);
  assert.equal(next.body.nextOffset, 20);
  const last = await search({ ...params, offset: 99990 });
  assert.equal(last.status, 200);
  assert.equal(last.body.nextOffset, null);
  for (const offset of ['5', '100000', '1e1']) {
    const invalid = await search({ ...params, offset });
    assert.equal(invalid.status, 400);
  }
  assert.deepEqual(calls.map(call => call.page), [1, 2, 10_000]);
  assert.ok(calls.every(call => call.startDate === '20200101' && call.endDate === '20261130'));
});

test('overlapping identical portal searches share work and a third distinct search waits', { timeout: 12_000 }, async t => {
  const entered = new Map(['청년 면접', '산후조리'].map(q => [q, Promise.withResolvers()]));
  const release = Promise.withResolvers();
  const calls = [];
  const { server, search } = await start(t, {
    async portalSearch({ q }) {
      calls.push(q);
      entered.get(q)?.resolve();
      await release.promise;
      return { items: [], total: 0, hasMore: false };
    }
  });

  const send = q => search({ type: 'portal', q });
  const requests = [];
  async function startSearch(q, observed) {
    const response = send(q);
    requests.push(response);
    await Promise.race([observed, response.then(result => {
      assert.fail(`Portal search returned ${result.status} before starting: ${q}`);
    })]);
  }
  try {
    await startSearch('청년 면접', entered.get('청년 면접').promise);
    await startSearch('청년 면접', once(server, 'request'));
    await startSearch('산후조리', entered.get('산후조리').promise);

    const busy = await send('운전면허 반납');
    assert.equal(busy.status, 503);
    assert.equal(busy.body.code, 'PORTAL_BUSY');
    assert.equal(busy.headers.get('retry-after'), '8');
    assert.deepEqual(calls, ['청년 면접', '산후조리']);
  } finally {
    release.resolve();
    await Promise.allSettled(requests);
  }

  const [first, duplicate, second] = await Promise.all(requests);
  assert.equal(first.status, 200);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(duplicate.body, first.body);
  assert.equal(second.status, 200);
  const retried = await send('운전면허 반납');
  assert.equal(retried.status, 200);
  assert.deepEqual(calls, ['청년 면접', '산후조리', '운전면허 반납']);
});
