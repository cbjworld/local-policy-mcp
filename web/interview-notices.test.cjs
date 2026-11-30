'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { search } = require('./interview-notices.cjs');

const dongnae = {
  title: '청년 성장+ 면접준비금 지원사업',
  region: '부산광역시 동래구',
  url: 'https://www.dongnae.go.kr/index.dongnae?menuCd=DOM_000000105011008000',
  year: 2026,
  sourceKind: '사업 안내'
};
const yangsan = {
  title: '2026년 양산시 청년 면접비 지원사업',
  region: '경상남도 양산시',
  url: 'https://www.yangsan.go.kr/portal/saeol/news/view.do?mid=0105010000&newsEpctNo=27927',
  year: 2026,
  sourceKind: '보도자료'
};

test('matches official titles and bounded equivalent phrases', () => {
  assert.deepEqual(search({ q: '청년 면접' }), [dongnae, yangsan]);
  assert.deepEqual(search({ q: '면접 비용' }), []);
  assert.deepEqual(search({ q: '면접 수당 지원 사업' }), [dongnae, yangsan]);
  assert.deepEqual(search({ q: dongnae.title }), [dongnae]);
  assert.deepEqual(search({ q: yangsan.title }), [yangsan]);
});

test('honors explicit and typed municipalities including short names', () => {
  assert.deepEqual(search({ q: '면접준비금', institution: '부산광역시 동래구' }), [dongnae]);
  assert.deepEqual(search({ q: '청년 면접비', institution: '경남 양산' }), [yangsan]);
  assert.deepEqual(search({ q: '2026년 경남 양산 면접비' }), [yangsan]);
  assert.deepEqual(search({ q: '부산 동래 청년 면접 수당' }), [dongnae]);
  assert.deepEqual(search({ q: '양산시에서 면접비를' }), []);
  assert.deepEqual(search({ q: '양산시에서 면접비?' }), [yangsan]);
  assert.deepEqual(search({ q: '양산시 면접비', institution: '부산' }), []);
  assert.deepEqual(search({ q: '부산 양산시 면접비' }), []);
  assert.deepEqual(search({ q: '양산시 동래구 면접비' }), []);
});

test('does not attach notices to unrelated places, support types or years', () => {
  for (const institution of ['부산광역시 사상구', '부산 북구', '울산 북구', '경상남도 창원시', '서울', '중구']) {
    assert.deepEqual(search({ q: '청년 면접비', institution }), [], institution);
  }
  for (const q of ['면접', '면접정장 대여', '청년 면접비 및 정장', 'AI 면접', '면접비 중장년', '간호사 면접', '면접 교통비', '2025년 면접비', '2027년 양산시 면접비']) {
    assert.deepEqual(search({ q }), [], q);
  }
});
