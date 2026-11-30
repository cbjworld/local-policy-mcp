'use strict';

const { records } = require('../catalog-institutions.json');
const { inferInstitution, inferLeadingProvince, matchesRegion, queryWithoutRegion, regionTerms } = require('../region-aliases');

const notices = [
  {
    parent: '부산광역시', institution: '동래구', year: 2026,
    title: '청년 성장+ 면접준비금 지원사업', sourceKind: '사업 안내',
    url: 'https://www.dongnae.go.kr/index.dongnae?menuCd=DOM_000000105011008000'
  },
  {
    parent: '경상남도', institution: '양산시', year: 2026,
    title: '2026년 양산시 청년 면접비 지원사업', sourceKind: '보도자료',
    url: 'https://www.yangsan.go.kr/portal/saeol/news/view.do?mid=0105010000&newsEpctNo=27927'
  }
];

const shortNames = { 동래: '동래구', 양산: '양산시' };
const benefit = /^(?:2026년?)?(?:(?:청년)?면접(?:준비금|수당|비)(?:지원(?:사업)?|사업)?|청년면접(?:지원(?:사업)?)?)(?:안내)?$/u;
const dongnaeProgram = /^(?:2026년?)?청년성장\+면접준비금(?:지원(?:사업)?)?(?:안내)?$/u;

function search({ q, institution } = {}) {
  if (typeof q !== 'string' || !q.trim()) return [];

  const raw = q.normalize('NFKC').trim().replace(/\s+/g, ' ').replace(/[?!.。]+$/u, '').trim();
  const placeQuery = raw.replace(/^2026년? /u, '');
  const province = inferLeadingProvince(placeQuery, records);
  const parts = placeQuery.split(' ');
  const locality = province ? 1 : 0;
  if (parts.length > locality + 1 && Object.hasOwn(shortNames, parts[locality])) {
    parts[locality] = shortNames[parts[locality]];
  }
  const fullQuery = parts.join(' ');
  const district = inferInstitution(fullQuery, records);
  const scopes = [institution?.trim(), province, district].filter(Boolean);
  const topic = scopes.reduce((value, scope) => queryWithoutRegion(value, scope), fullQuery).replace(/\s+/g, '');
  const regionalTerms = scopes.map(regionTerms);

  return notices
    .filter(notice => regionalTerms.every(terms => matchesRegion(terms, notice)) &&
      (benefit.test(topic) || (notice.institution === '동래구' && dongnaeProgram.test(topic))))
    .map(({ title, parent, institution: local, url, year, sourceKind }) => ({
      title, region: parent + ' ' + local, url, year, sourceKind
    }));
}

module.exports = { search };
