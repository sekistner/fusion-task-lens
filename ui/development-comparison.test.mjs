import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as dashboard from './development/dashboard.mjs';

const key='development-ci-comparison-v1';
const project='project-demo', card='DEV-20', author='demo-operations';
const measuredAt='2026-03-05T13:00:00Z';
const build='https://ci.example.test/t/demo/build/'+ 'b'.repeat(32);
const config='https://ci.example.test/t/demo/buildset/';
const run={label:'Serial',source:'1'.repeat(40),startedAt:'2026-03-05T12:00:00Z',runSeconds:125.75,queueSeconds:3600,url:build};
const cases={baseline:20,candidate:20,matched:20,sameOutcomes:true,sameSkipReasons:true,baselineSha256:'3'.repeat(64),candidateSha256:'3'.repeat(64)};
const sample={schema:'development-ci-comparison/v1',projectId:project,measuredAt,label:'Test suite',baseline:run,
  candidate:{...run,label:'Two workers',source:'2'.repeat(40),runSeconds:90.25,queueSeconds:null,url:null},cases};

function envelope(data=sample) {
  const content=JSON.stringify(data);
  return {taskId:card,key,author,revision:2,updatedAt:'2026-03-05T13:05:00Z',content,
    contentHash:'sha256:'+createHash('sha256').update(content).digest('hex')};
}

test('reads the measured comparison independently with the original project, reporting card, author and document hash',async t=>{
  let record=envelope(),status=200;
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'/api/tasks/DEV-20/documents/development-ci-comparison-v1?projectId=project-demo');
    assert.equal(options.headers.Authorization,'Bearer test-session');
    assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    return Response.json(record,{status});
  });
  const read=()=>dashboard.fetchCiComparison(project,card,author,'test-session');
  const data=await read();
  assert.equal(data.revision,2);assert.equal(data.contentHash,record.contentHash);
  assert.equal(data.comparable,true);assert.equal(data.reductionSeconds,35.5);
  assert.ok(Math.abs(data.reductionPercent-100*35.5/125.75)<1e-10);
  assert.equal(data.candidate.queueSeconds,null);assert.ok(Date.parse(data.checkedAt));
  for (const change of [{taskId:'DEV-12'},{author:'another author'},{key:'another-key'},{contentHash:'sha256:'+'1'.repeat(64)},
    {revision:0},{updatedAt:'unknown'},{updatedAt:'2026-03-05T12:59:58Z'}]) {
    record={...envelope(),...change};await assert.rejects(read());
  }
  for(const changed of [{projectId:'another-project'},{measuredAt:'unknown'},{baseline:{...run,runSeconds:-1}},
    {candidate:{...run,source:'unverified'}},{cases:{...cases,matched:99}}]) {
    record=envelope({...sample,...changed});await assert.rejects(read());
  }
  record=envelope();status=401;await assert.rejects(read());
  const attempts=mock.mock.callCount();
  await assert.rejects(dashboard.fetchCiComparison(project,'../other',author,'test-session'));
  assert.equal(mock.mock.callCount(),attempts);
});

test('allows an equal-work timing claim only when every canonical case, result and skip reason agrees',async t=>{
  let data=sample;
  t.mock.method(globalThis,'fetch',async()=>Response.json(envelope(data)));
  for (const change of [{sameSkipReasons:false},{sameOutcomes:false},{matched:19},{candidateSha256:'4'.repeat(64)},{baseline:21}]) {
    data={...sample,cases:{...cases,...change}};
    const measured=await dashboard.fetchCiComparison(project,card,author);
    assert.equal(measured.comparable,false);assert.equal(measured.reductionSeconds,null);
  }
  data={...sample,candidate:{...sample.candidate,runSeconds:144}};
  const slower=await dashboard.fetchCiComparison(project,card,author);
  assert.equal(slower.comparable,true);assert.equal(slower.reductionSeconds,-18.25);
});

test('only opens an original build under the configured Zuul tenant and deployment scheme',()=>{
  assert.equal(dashboard.comparisonRunHref(config,build),build);
  for(const other of [null,'javascript:alert(1)',build+'?token=hidden',build+'#here',build.replace('/demo/','/other/'),
    build.replace('ci.example.test','ci.example.invalid'),build.replace('/build/','/buildset/'),build.replace('https:','http:'),
    build.replace('ci.example.test','user@ci.example.test')]) {
    assert.equal(dashboard.comparisonRunHref(config,other),null);
  }
});

test('requires two completed executions and refuses two measurements of the same original run',async t=>{
  let data=sample;
  t.mock.method(globalThis,'fetch',async()=>Response.json(envelope(data)));
  const read=()=>dashboard.fetchCiComparison(project,card,author);
  for (const change of [
    {measuredAt:run.startedAt},
    {measuredAt:'2026-03-05T12:02:04Z'},
    {measuredAt:'2026-04-05T13:00:00Z',baseline:{...run,startedAt:'2026-04-05T12:00:00Z'},
      candidate:{...sample.candidate,startedAt:'2026-04-05T12:00:00Z'}},
    {candidate:{...sample.candidate,url:build}},
    {candidate:{...sample.candidate,url:build.replace('.test/', '.test:443/')}},
    {candidate:{...sample.candidate,source:[run.source]}},
    {cases:{...cases,baselineSha256:[cases.baselineSha256]}}
  ]) {
    data={...sample,...change};await assert.rejects(read());
  }
  // The issuer's observation may be rounded down to whole seconds.
  data={...sample,measuredAt:'2026-03-05T12:02:05Z',
    candidate:{...sample.candidate,source:run.source,url:build.replace('b'.repeat(32),'c'.repeat(32))}};
  assert.equal((await read()).comparable,true);
  data={...sample,baseline:{...run,url:null}};
  assert.equal((await read()).comparable,true);
});
