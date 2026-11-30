const assert=require('node:assert/strict');
const {search}=require('./gov24-snapshot.cjs');

const run=(q,institution,options={})=>search({q,institution,verifiedWebEvidence:true,...options});
const guro='서울특별시 구로구';
const dongdaemun='서울특별시 동대문구';
const gwanak='서울특별시 관악구';
const seoulJung='서울특별시 중구';
const seoulSupport='611000000170';

for(const [q,region,id,source] of [
 ['산후조리원 비용 지원',guro,'316000000136','https://www.guro.go.kr/health/contents.do?key=4450'],
 ['반려동물 진료비',guro,'316000000151','https://news.seoul.go.kr/env/archives/567583'],
 ['취약계층 반려동물 진료비',dongdaemun,'305000000130','https://news.seoul.go.kr/env/archives/567583']
]){
 assert.equal(search({q,institution:region}).total,0);
 const result=run(q,region);
 assert.equal(result.total,1);
 assert.equal(result.items[0].serviceId,id);
 assert.deepEqual(result.items[0].matchBasis,{type:'alternate_name',sourceUrl:source});
}

const explicitPetName='취약계층 반려동물 의료비 지원';
assert.deepEqual(run(explicitPetName,guro).items,search({q:explicitPetName,institution:guro}).items);
assert.equal(run('구로구 반려동물 진료비').items[0].serviceId,'316000000151');
assert.equal(run('반려동물 진료비',dongdaemun).items[0].serviceId,'305000000130');
assert.equal(run('반려동물 진료비','서울특별시 영등포구').total,0);
assert.equal(run('길고양이 진료비',guro).total,0);
assert.equal(run('반려동물 진료비 예방접종',guro).total,0);

const brokerage='부동산 중개수수료';
const cityOnly=run(brokerage,gwanak);
assert.equal(cityOnly.total,1);
assert.equal(cityOnly.items[0].serviceId,seoulSupport);
assert.equal(cityOnly.items[0].institution,'서울특별시');
assert.deepEqual(cityOnly.items[0].matchBasis,{
 type:'parent_program',appliesTo:gwanak,sourceUrl:'https://www.seoul.go.kr/news/news_notice.do?nttNo=463813'
});

const first=run(brokerage,seoulJung,{limit:1});
assert.equal(first.total,2);
assert.equal(first.nextOffset,1);
assert.equal(first.items[0].serviceId,'301000000116');
assert.equal(first.items[0].matchBasis,undefined);
const second=run(brokerage,seoulJung,{offset:first.nextOffset,limit:1,snapshot:first.snapshot});
assert.equal(second.snapshot,first.snapshot);
assert.equal(second.nextOffset,null);
assert.equal(second.items[0].serviceId,seoulSupport);
assert.throws(()=>search({q:brokerage,institution:seoulJung,snapshot:first.snapshot}),/변경/);

assert.equal(run(brokerage,'중구').total,1);
assert.equal(run(brokerage,'부산광역시 중구').total,0);
assert.equal(run('산후조리원 비용 운영',guro).total,0);
assert.equal(run('반려동물 진료비 예방접종',dongdaemun).total,0);
assert.equal(run('면접비','경상남도 양산시').total,0);
assert.equal(run('면접준비금','부산광역시 동래구').total,0);
assert.equal(run('청년',gwanak).total,search({q:'청년',institution:gwanak}).total);
console.log('PASS: verified aliases, province applicability, exact-first order, snapshots and negative controls');
