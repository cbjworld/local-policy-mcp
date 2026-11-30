'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { fixed } = require('./search-quality-fixed.json');
const { cases: holdout } = require('./search-quality-holdout.json');

function request(server, { q, region, type }) {
  return new Promise(resolve => {
    const response = {
      setHeader() {},
      writeHead(status) { this.status = status; },
      end(body) { resolve({ status: this.status, ...JSON.parse(body) }); }
    };
    server.emit('request', {
      method: 'GET',
      url: '/api/search?' + new URLSearchParams({ q, region, type })
    }, response);
  });
}

function matches(item, expected) {
  if (expected.title && item.title !== expected.title) return false;
  if (expected.titleIncludes && !item.title.includes(expected.titleIncludes)) return false;
  for (const key of ['region', 'url', 'amount', 'page']) {
    if (expected[key] !== undefined && item[key] !== expected[key]) return false;
  }
  if (expected.basis === 'budget_detail' && !item.detailEvidence) return false;
  if (expected.basis && expected.basis !== 'budget_detail' && item.matchBasis?.type !== expected.basis) return false;
  if (expected.appliesTo && item.matchBasis?.appliesTo !== expected.appliesTo) return false;
  return true;
}

function score(test, response, version) {
  assert.equal(response.status, 200, test.id);
  const expected = test.expected?.[version];
  const required = expected ?? test.expect.required;
  const allowed = expected ?? test.expect.allowed;
  const expectedTotal = expected?.length ?? test.expect.total;
  const expectedAmbiguous = test.ambiguous ?? test.expect?.ambiguous;
  const top = response.items.slice(0, 3);
  const irrelevant = top.filter(item => !allowed.some(target => matches(item, target)));
  const missing = required.filter(target => !top.some(item => matches(item, target)));
  const totalPass = expectedTotal === undefined || response.total === expectedTotal;
  const ambiguityPass = expectedAmbiguous === undefined || response.ambiguous === expectedAmbiguous;
  return {
    total: response.total, returned: top.length, relevant: top.length - irrelevant.length,
    irrelevant: irrelevant.length, top, missing, totalPass, ambiguityPass,
    ambiguous: response.ambiguous, coverage: response.coverage,
    pass: totalPass && ambiguityPass && !irrelevant.length && !missing.length
  };
}

async function main() {
  const { values } = parseArgs({ options: { baseline: { type: 'string' }, json: { type: 'string' } } });
  const candidate = require('./server.cjs').createServer();
  const before = values.baseline && require(path.resolve(values.baseline, 'web/server.cjs')).createServer();
  const rows = [];

  for (const suite of [{ group: 'fixed', cases: fixed }, { group: 'holdout', cases: holdout }]) {
    for (const test of suite.cases) {
      const old = before ? score(test, await request(before, test), 'before') : null;
      const current = score(test, await request(candidate, test), 'after');
      if (suite.group === 'fixed') assert.ok(current.pass && (!old || old.pass), JSON.stringify({ id: test.id, old, current }));
      if (suite.group === 'holdout' && old) {
        assert.ok(current.irrelevant <= old.irrelevant, test.id + ' added a mismatched top result');
        assert.ok(!old.pass || current.pass, test.id + ' regressed from a passing baseline');
      }
      rows.push({ ...test, group: suite.group, before: old, after: current });
    }
  }

  if (values.json) fs.writeFileSync(values.json, JSON.stringify(rows, null, 2) + '\n');
  for (const row of rows) {
    const counts = value => value ? [value.total, value.relevant, value.returned, value.irrelevant].join('/') : '—';
    console.log(row.id, counts(row.before), '→', counts(row.after), row.after.pass ? 'PASS' : 'RESIDUAL');
  }

  if (!before && rows.some(row => row.group === 'holdout' && row.after.irrelevant)) {
    throw Error('A holdout query returned a mismatched top result.');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
