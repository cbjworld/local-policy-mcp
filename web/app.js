'use strict';

const form = document.querySelector('#search-form');
const regionForm = document.querySelector('#region-form');
const query = document.querySelector('#query');
const region = document.querySelector('#region');
const list = document.querySelector('#list');
const officialNotices = document.querySelector('#official-notices');
const officialList = document.querySelector('#official-list');
const status = document.querySelector('#status');
const coverage = document.querySelector('#coverage');
const actions = document.querySelector('#actions');
const more = document.querySelector('#more');
const tabs = [...document.querySelectorAll('[data-type]')];
const sourceNames = {
  gov: '정부24 서비스 안내',
  budget: '예산서 원문',
  municipal: '지자체 공식 안내',
  portal: '정보공개포털 문서 정보'
};
const sourceScope = {
  gov: '정부24에 등록된 지자체 서비스명',
  budget: '수록 지자체의 일반회계 세출 사업',
  municipal: '수록된 지자체 홈페이지의 사업 안내',
  portal: '정보공개포털의 지자체 원문정보 목록'
};
const numbers = new Intl.NumberFormat('ko-KR');
const koreaDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric'
});
let current;
let request;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function setType(type) {
  tabs.forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.type === type)));
  regionForm.hidden = type === 'portal';
}

function selectedType() {
  return tabs.find(tab => tab.getAttribute('aria-pressed') === 'true').dataset.type;
}

function restore() {
  const params = new URLSearchParams(location.search);
  const type = params.get('type');
  query.value = (params.get('q') || '').slice(0, 100);
  region.value = (params.get('region') || '').slice(0, 80);
  setType(Object.hasOwn(sourceNames, type) ? type : 'gov');
  start(false);
}

function start(save = true) {
  request?.abort();
  request = null;
  const type = selectedType();
  const q = query.value.trim();
  const place = type === 'portal' ? '' : region.value.trim();
  current = { q, type, place, next: null, snapshot: null, shown: 0 };
  if (save) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (type !== 'gov') params.set('type', type);
    if (place) params.set('region', place);
    const suffix = params.size ? '?' + params : '';
    if (location.search !== suffix) history.pushState(null, '', '/' + suffix);
  }
  list.replaceChildren();
  officialList.replaceChildren();
  officialNotices.hidden = true;
  list.removeAttribute('aria-busy');
  more.hidden = true;
  actions.replaceChildren();
  actions.hidden = true;
  coverage.textContent = sourceScope[type];
  status.textContent = '사업 이름을 입력하면 관련 자료가 여기에 표시됩니다.';
  if (q) load(0);
}

function dateRange(date) {
  if (!/^\d{8}$/.test(date || '')) return '';
  return date.slice(0, 4) + '.' + date.slice(4, 6) + '.' + date.slice(6, 8);
}

function coverageText(type, value) {
  if (!value) return sourceScope[type];
  if (type === 'gov') {
    const date = new Date(value.date);
    return Number.isFinite(date.getTime()) ? koreaDate.format(date) + ' 수집 · 정부24 지자체 서비스' : sourceScope.gov;
  }
  if (type === 'budget') return (value.year || '2026') + '년 본예산 · 수록 지자체의 일반회계 세출';
  if (type === 'municipal') return '공공누리 제1유형 · 공식 홈페이지 ' + numbers.format(value.sources) + '개 수록';
  return dateRange(value.startDate) + ' ~ ' + dateRange(value.endDate) + ' · 지자체 원문정보 문서';
}

function renderItem(item, type, heading = 'h3') {
  const card = element('li');
  const rawDate = String(item.date || '').slice(0, 8);
  const meta = [item.region, item.department, dateRange(rawDate), item.disclosure,
    item.year && item.year + '년', item.sourceKind].filter(Boolean);
  const title = item.title || '제목 없음';
  if (meta.length) card.append(element('p', meta.join(' · '), 'meta'));
  card.append(element(heading, title));
  if (item.matchBasis?.type === 'parent_program') {
    card.append(element('p', '광역 사업 · ' + item.matchBasis.appliesTo + ' 포함', 'meta'));
  }
  if (type === 'budget' && Number.isFinite(item.amount) && item.unit) {
    const unit = item.unit === '원' ? '원' : ' ' + item.unit;
    const page = item.page ? ' · 원문 ' + item.page + '쪽' : '';
    card.append(element('p', '편성액 ' + numbers.format(item.amount) + unit + page, 'meta'));
  }
  if (item.detailEvidence?.text) {
    card.append(element('p', '산출내역 · ' + item.detailEvidence.text, 'meta'));
  }
  const sources = [[item.url, sourceNames[type]]];
  if (item.matchBasis?.sourceUrl && item.matchBasis.sourceUrl !== item.url) {
    sources.push([item.matchBasis.sourceUrl, '기관 공식 안내']);
  }
  for (const [url, label] of sources) {
    if (!url) continue;
    const link = element('a', label + ' ↗', 'source');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', [label, item.region, title, '새 창'].filter(Boolean).join(' · '));
    card.append(link);
  }
  return card;
}

function action(label, listener) {
  const button = element('button', label);
  button.type = 'button';
  button.addEventListener('click', listener);
  actions.append(button);
  actions.hidden = false;
}

function switchType(type) {
  setType(type);
  start();
}

async function load(offset) {
  if (!current?.q || request) return;
  const search = current;
  const controller = new AbortController();
  request = controller;
  const params = new URLSearchParams({ q: search.q, type: search.type, offset });
  if (search.place) params.set('region', search.place);
  if (offset && search.snapshot) params.set('snapshot', search.snapshot);
  status.textContent = offset ? '다음 결과를 불러오는 중입니다.' : '검색 중입니다.';
  list.setAttribute('aria-busy', 'true');
  actions.replaceChildren();
  actions.hidden = true;
  more.disabled = true;
  try {
    const response = await fetch('/api/search?' + params, { signal: controller.signal });
    const data = await response.json();
    if (current !== search) return;
    if (!response.ok) {
      const error = new Error(data.error || '검색을 완료하지 못했습니다.');
      error.code = data.code;
      throw error;
    }
    list.append(...data.items.map(item => renderItem(item, search.type)));
    if (!offset) {
      const notices = data.officialNotices || [];
      officialList.replaceChildren(...notices.map(item => renderItem(item, 'municipal', 'h4')));
      officialNotices.hidden = !notices.length;
    }
    search.shown += data.items.length;
    search.next = data.nextOffset;
    search.snapshot = data.snapshot;
    more.hidden = search.next == null;
    coverage.textContent = coverageText(search.type, data.coverage);
    const supplement = officialList.children.length;
    const count = data.total ? '“' + search.q + '” ' + numbers.format(data.total) + '건 · ' + numbers.format(search.shown) + '건 표시' :
      supplement ? '수록 목록 0건' : '수록 자료에 “' + search.q + '”와 일치하는 항목이 없습니다.';
    const officialCount = supplement ? '지자체 공식 안내 ' + numbers.format(supplement) + '건' : '';
    const place = data.inferredRegion ? data.inferredRegion + '에서 검색' : '';
    const ambiguity = data.ambiguous ? '같은 이름의 지역이 있습니다. 시·도 이름을 함께 입력해 주세요.' : '';
    status.textContent = [count, officialCount, place, ambiguity, data.notice].filter(Boolean).join(' · ');
    if (offset) list.children[search.shown - data.items.length]?.querySelector('a')?.focus();
  } catch (error) {
    if (current !== search || controller.signal.aborted) return;
    status.textContent = error.code === 'SNAPSHOT_CHANGED' ? '자료가 갱신됐습니다. 처음부터 검색해 주세요.' :
      error instanceof TypeError || error instanceof SyntaxError ? '검색 서버에 연결하지 못했습니다. 다시 시도해 주세요.' : error.message;
    more.hidden = true;
    if (error.code === 'SNAPSHOT_CHANGED') action('처음부터 검색', () => start(false));
    else action(offset ? '다음 결과 다시 불러오기' : '다시 시도', () => load(offset));
    if (search.type === 'portal') {
      action('정부24에서 검색', () => switchType('gov'));
      action('지자체 예산에서 검색', () => switchType('budget'));
      if (error.code === 'PORTAL_MAINTENANCE') {
        const link = element('a', '정보공개포털 점검 안내 ↗');
        link.href = 'https://www.open.go.kr/othicInfo/infoList/infoList.do';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        actions.append(link);
      }
    }
  } finally {
    if (request === controller) {
      request = null;
      list.removeAttribute('aria-busy');
      more.disabled = false;
    }
  }
}

form.addEventListener('submit', event => { event.preventDefault(); start(); });
regionForm.addEventListener('submit', event => { event.preventDefault(); start(); });
tabs.forEach(tab => tab.addEventListener('click', () => switchType(tab.dataset.type)));
document.querySelectorAll('[data-query]').forEach(button => button.addEventListener('click', () => {
  query.value = button.dataset.query;
  start();
}));
more.addEventListener('click', () => { if (current.next != null) load(current.next); });
addEventListener('popstate', restore);
restore();
