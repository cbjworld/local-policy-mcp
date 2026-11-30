'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('./server.cjs');
const { cases } = require('./search-followup.fixtures.json');

function call(server, { type, q, region }, offset = 0, snapshot = '') {
  return new Promise((resolve, reject) => {
    const response = {
      setHeader() {},
      writeHead(status) { this.status = status; },
      end(body) {
        try {
          assert.equal(this.status, 200, body);
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      }
    };
    const params = new URLSearchParams({ type, q, offset: String(offset) });
    if (region) params.set('region', region);
    if (snapshot) params.set('snapshot', snapshot);
    server.emit('request', { method: 'GET', url: '/api/search?' + params }, response);
  });
}

function noticeFields(rows = []) {
  return rows.map(({ region, url, year }) => ({ region, url, year }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

test('frozen web controls preserve primary results and return only the expected official notices', async t => {
  const server = createServer();

  for (const fixture of cases) {
    await t.test(fixture.id + ' ' + fixture.q, async () => {
      let snapshot = '';
      for (const expected of fixture.baseline) {
        const { offset, ...baseline } = expected;
        const data = await call(server, fixture, offset, snapshot);
        if (data.snapshot) {
          assert.match(data.snapshot, /^[a-f0-9]{64}$/);
          if (snapshot) assert.equal(data.snapshot, snapshot);
          snapshot = data.snapshot;
        }

        const append = fixture.append ?? [];
        const retained = {
          items: data.items.slice(0, baseline.items.length),
          total: data.total - append.length,
          nextOffset: data.nextOffset,
          ambiguous: data.ambiguous,
          coverage: data.coverage
        };
        assert.equal(JSON.stringify(retained), JSON.stringify(baseline), 'primary results changed');
        assert.equal(data.items.length, baseline.items.length + append.length);
        for (const [i, expectedItem] of append.entries()) {
          const item = data.items[baseline.items.length + i];
          assert.equal(item.region, expectedItem.region);
          assert.equal(item.title, expectedItem.title);
          assert.equal(new URL(item.url).searchParams.get('svcId'), expectedItem.serviceId);
          assert.equal(item.matchBasis?.type, 'alternate_name');
          if (item.matchBasis?.sourceUrl !== expectedItem.sourceUrl) {
            // Either the official Seoul program and its Guro branch or a direct Guro source.
            assert.equal(new URL(item.matchBasis.sourceUrl).hostname, 'www.guro.go.kr');
          }
        }

        assert.deepEqual(noticeFields(data.officialNotices), noticeFields(offset ? [] : fixture.notices));
      }
    });
  }
});

test('qualified Dongnae and Yangsan queries retain the agency notice in both saved sources', async t => {
  const server = createServer();
  const checks = [
    { q: '부산 동래구 면접비', region: '', expected: cases.find(fixture => fixture.id === 'F02').notices },
    { q: '청년 면접비 지원', region: '경상남도 양산시', expected: cases.find(fixture => fixture.id === 'F03').notices }
  ];

  for (const { expected, ...query } of checks) {
    for (const type of ['gov', 'municipal']) {
      await t.test(type + ' ' + query.q, async () => {
        const result = await call(server, { ...query, type });
        assert.deepEqual(noticeFields(result.officialNotices), noticeFields(expected));
        assert.equal(result.total, 0);
      });
    }
  }
});
