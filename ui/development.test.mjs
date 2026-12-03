import test from 'node:test';
import assert from 'node:assert/strict';
import { failedVotingJobs, clearLegacyReport, fetchReport, buildsetHref, cardHref, duration, periods, readDocument, programmeRecord, preciseDuration, blockedTimeRows } from './development/dashboard.mjs';

const generatedAt='2026-04-08T10:00:00Z', windowStart='2026-04-01T10:00:00Z';
const scopes={project:{wip:3}};
const sample={schema:'development-kpis/v1',generatedAt,windowStart,scopes};

test('project admission reads only the signed-in project executor flags independently of its report', async t => {
  const {fetchProjectAdmission, admissionLabel}=await import('./development/dashboard.mjs');
  let answer={enginePaused:true,globalPause:false,extra:'unused'};
  const urls=[];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    urls.push(url);
    assert.equal(url,'/api/executor/stats?projectId=proj_example');
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer example-session');
    return Response.json(answer);
  });
  const first=await fetchProjectAdmission('proj_example','example-session',AbortSignal.timeout(1000));
  assert.equal(first.enginePaused,true);
  assert.equal(first.globalPause,false);
  assert.ok(Number.isFinite(Date.parse(first.checkedAt)));
  assert.equal(first.extra,undefined);
  assert.equal(admissionLabel(first),'Project pause active');
  answer={enginePaused:false,globalPause:false};
  assert.equal(admissionLabel(await fetchProjectAdmission('proj_example','example-session')),'Scheduling enabled');
  assert.equal(admissionLabel({enginePaused:false,globalPause:true}),'Global pause active');
  assert.equal(admissionLabel({enginePaused:true,globalPause:true}),'Global and project pauses active');
  answer={enginePaused:false};
  await assert.rejects(fetchProjectAdmission('proj_example','example-session'));
  answer={enginePaused:'false',globalPause:false};
  await assert.rejects(fetchProjectAdmission('proj_example','example-session'));
  const before=urls.length;
  await assert.rejects(fetchProjectAdmission('','example-session'));
  assert.equal(urls.length,before);
});

test('an unavailable project-state request cannot report scheduling enabled',async t=>{
  const {fetchProjectAdmission, admissionLabel}=await import('./development/dashboard.mjs');
  const mock=t.mock.method(globalThis,'fetch',async (_url,options)=>{
    assert.equal(options.headers.Authorization,undefined);
    return new Response(null,{status:401});
  });
  await assert.rejects(fetchProjectAdmission('proj_example',null));
  mock.mock.mockImplementation(async()=>{throw new TypeError('network unavailable');});
  await assert.rejects(fetchProjectAdmission('proj_example',null));
  assert.equal(admissionLabel(null),'Scheduling status unavailable');
  assert.equal(admissionLabel({enginePaused:false}),'Scheduling status unavailable');
});

test('scheduled empty selections, unavailable events and actual publications stay distinct',async () => {
  const { cutoutDisplay }=await import('./development/dashboard.mjs');
  const positive={at:generatedAt,count:11};
  assert.deepEqual(cutoutDisplay({latest:{state:'selected',selected:0},lastPublished:positive,publicationState:'matched'}),
    {selection:'0 selected',publication:'11 published',publicationAt:generatedAt});
  assert.equal(cutoutDisplay({latest:{state:'skipped'},publicationState:'none-observed'}).selection,'Skipped · lock held');
  assert.equal(cutoutDisplay({latest:{state:'unobserved'},publicationState:'unconfirmed'}).publication,'Awaiting confirmation');
  assert.equal(cutoutDisplay({latest:null,publicationState:'none-observed'}).selection,'Schedule unavailable');
  assert.equal(cutoutDisplay({latest:{state:'ambiguous'},publicationState:'matched',lastPublished:{at:generatedAt,count:-1}}).publication,'Awaiting confirmation');
});

test('deployment links bind a full Git revision to the configured HTTPS commit path', async () => {
  const { deploymentSourceHref } = await import('./development/dashboard.mjs');
  const revision='a'.repeat(40), base='https://git.example.test/group/app/-/commit/';
  assert.equal(deploymentSourceHref(base,revision),base+revision);
  for (const invalid of ['javascript:alert(1)','https://user@host/commit/','https://host/commit/?next=other','https://host/actions/'])
    assert.equal(deploymentSourceHref(invalid,revision),null);
  for (const invalid of ['../other','b'.repeat(7),null]) assert.equal(deploymentSourceHref(base,invalid),null);
});

test('active release checks use scoped sources and disjoint job counts',async () => {
  const { releaseChecksFor } = await import('./development/dashboard.mjs');
  const release={uuid:'e'.repeat(32),source:'b'.repeat(40),enqueuedAt:generatedAt,total:6,passed:1,failed:1,
    otherFinished:0,running:1,waitingForSlots:2,waitingForDependencies:1,waitingForOther:0,cards:[{id:'CC-91',scope:'assay'}]};
  const queue={available:true,checks:[release]};
  assert.deepEqual(releaseChecksFor(queue,'assay'),[release]);
  assert.deepEqual(releaseChecksFor(queue,'project'),[release]);
  assert.deepEqual(releaseChecksFor(queue,'zamler'),[]);
  assert.equal(releaseChecksFor({available:false},'assay'),null);
  assert.equal(releaseChecksFor({available:true,checks:[{...release,total:5}]},'project'),null);
});

test('read a private report over the network and remove only its earlier Cache Storage entry', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    return new Response(null, {status: options.headers.Authorization ? 200 : 401});
  });
  assert.equal((await fetchReport('example-session')).status, 200);
  assert.equal((await fetchReport(null)).status, 401);
  assert.deepEqual(calls.map(call => call.url), ['/api/development/report', '/api/development/report']);
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer example-session');
  assert.equal(calls[1].options.headers.Authorization, undefined);

  const deleted = [];
  const storage = {
    keys: async () => ['first', 'second'],
    open: async name => ({delete: async (url, options) => deleted.push({name, url, options})}),
  };
  await clearLegacyReport('https://fusion.example/development/?scope=project', storage);
  assert.deepEqual(deleted, ['first', 'second'].map(name => ({
    name, url: 'https://fusion.example/development/report', options: {ignoreSearch:true, ignoreVary:true},
  })));
});

test('installation links evict only their own stale entry before an anonymous network read', async () => {
  const { fetchInstallationLinks } = await import('./development/dashboard.mjs');
  const target='https://fusion.example/development/links.json';
  const cached=new Map([[target,'old'],[target+'?separate','other'],['https://fusion.example/development/report','report']]);
  const storage={keys:async()=>['one'],open:async()=>({delete:async(url,options)=>{
    assert.deepEqual(options,{ignoreVary:true});return cached.delete(url);
  }})};
  const source={imageWorkflowUrl:'https://forge.example/team/app/actions'};
  const result=await fetchInstallationLinks('https://fusion.example/development/?scope=project#production',storage,async(url,options)=>{
    assert.equal(url,target);assert.equal(cached.has(target),false);
    assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    return {ok:true,json:async()=>source};
  });
  assert.equal(result,source);assert.deepEqual([...cached.values()],['other','report']);
});

test('show measured hold causes in descending order only when they account for the selected blocked stage', () => {
  const external = {key:'external', label:'External dependency', seconds:1800, cards:1};
  const parked = {key:'parked', label:'Engine or operator pause', seconds:5400, cards:2};
  const stage = {key:'blocked', seconds:7200};
  const scope = {stages:[stage], coverage:{holdBreakdown:[external, parked]}};
  const rows = blockedTimeRows(scope);
  assert.deepEqual(rows.map(row => [row.label, row.hours, row.share, row.cards]), [
    [parked.label, 1.5, 75, 2], [external.label, 0.5, 25, 1]
  ]);
  assert.deepEqual(scope.coverage.holdBreakdown, [external, parked]);
  assert.deepEqual(blockedTimeRows({stages:[stage]}), []);
  assert.deepEqual(blockedTimeRows({...scope, stages:[{...stage, seconds:0}]}), []);
  assert.deepEqual(blockedTimeRows({...scope, coverage:{holdBreakdown:[parked]}}), []);
  assert.deepEqual(blockedTimeRows({...scope, coverage:{holdBreakdown:[external, {...parked, key:external.key}]}}), []);
  assert.deepEqual(blockedTimeRows({...scope, coverage:{holdBreakdown:[external, {...parked, cards:null}]}}), []);
});

test('read the authenticated document and reject malformed or other report shapes',()=>{
  assert.deepEqual(readDocument({content:JSON.stringify(sample)}),sample);
  for(const payload of [{},{content:'{}'},{content:'{"schema":"development-kpis/v2"}'},{content:'<html>'}]){
    assert.throws(()=>readDocument(payload));
  }
});
test('only show independently measured reporting windows',()=>{
  assert.deepEqual(Object.keys(periods(sample)),['week']);
  assert.deepEqual(Object.keys(periods({...sample,windows:{day:{scopes,windowStart:'bad time'}}})),['week']);
  assert.equal(periods({...sample,windows:{day:{scopes,windowStart:generatedAt}}}).day.scopes,scopes);
});
test('distinguish missing timing from zero and format observed durations',()=>{
  assert.equal(duration(null),'—');
  assert.equal(duration(-1),'—');
  assert.equal(duration(0),'0m');
  assert.equal(duration(20),'<1m');
  assert.equal(duration(9000),'2h 30m');
  assert.equal(duration(100000),'1d 3h');
});

test('open a card in the project that produced the report',()=>{
  assert.equal(cardHref('DEV-12','example project'),'/?project=example+project&task=DEV-12');
  assert.equal(cardHref('DEV-12'),'/?task=DEV-12');
  assert.equal(cardHref('elsewhere','example'),null);
});

test('use only a protected source with a valid completed step count',()=>{
  const record={completed:7,total:12,revision:'a'.repeat(40)};
  assert.equal(programmeRecord(record),record);
  for(const item of [{...record,completed:13},{...record,total:0},{...record,completed:2.5},{...record,revision:'latest'},{...record,available:false},null]){
    assert.equal(programmeRecord(item),null);
  }
  assert.equal(preciseDuration(21),'21s');
  assert.equal(preciseDuration(95),'1m 35s');
  assert.equal(preciseDuration(null),'—');
});

test('link measured buildsets only to the configured native CI view',()=>{
  const id='a'.repeat(32),base='https://ci.example.invalid/t/sample/buildset/';
  assert.equal(buildsetHref(base,id),base+id);
  for(const other of ['javascript:alert(1)','https://example.invalid/elsewhere/','https://person@example.invalid/t/one/buildset/','https://ci.example.invalid/t/sample/buildset/?token=x']){
    assert.equal(buildsetHref(other,id),null);
  }
  assert.equal(buildsetHref(base,'../jobs'),null);
  assert.equal(buildsetHref('',id),null);
});

test('direct the investigation to distinct voting failures in observed failed buildsets',()=>{
  const build={available:true,result:'FAILURE',votingFailures:['compile','types']};
  assert.deepEqual(failedVotingJobs({recentBuildsets:[build,build,
    {...build,result:'SUCCESS',votingFailures:['recovered']},
    {...build,available:false,votingFailures:['unverified']}]}),['compile','types']);
  assert.deepEqual(failedVotingJobs({}),[]);
});

test('waiting candidates have a source and queue identity before a buildset exists', async () => {
  const { waitingReleasesFor } = await import('./development/dashboard.mjs');
  const candidate = {queueId:'a'.repeat(32),source:'b'.repeat(40),enqueuedAt:'2026-12-03T04:07:00Z',
    cards:[{id:'CC-91',scope:'assay'}],aheadBuildset:'c'.repeat(32)};
  const queue={available:true,checks:[],waitingCandidates:[candidate]};
  assert.deepEqual(waitingReleasesFor(queue,'assay'),[candidate]);
  assert.deepEqual(waitingReleasesFor(queue,'zamler'),[]);
  assert.deepEqual(waitingReleasesFor({available:true,checks:[]},'project'),[]);
  assert.equal(waitingReleasesFor({...queue,waitingCandidates:[{...candidate,queueId:'invalid'}]},'project'),null);
});

test('protected image run links use the configured workflow origin and an exact positive run number',async()=>{
  const { publisherRunHref }=await import('./development/dashboard.mjs');
  const base='https://forge.example/acme/project/actions?workflow=image.yml';
  assert.equal(publisherRunHref(base,12),'https://forge.example/acme/project/actions/runs/12');
  for(const id of [null,0,-1,'12','../12',Infinity]) assert.equal(publisherRunHref(base,id),null);
  for(const invalid of ['https://other.invalid/repo/commits','https://user@forge.example/org/repo/actions','javascript:alert(1)']) assert.equal(publisherRunHref(invalid,12),null);
});

test('partial or malformed publisher samples cannot disrupt other dashboard panels',async()=>{
  const { publisherRuns }=await import('./development/dashboard.mjs');
  const row={number:8,source:'c'.repeat(40),state:'waiting',createdAt:generatedAt,attempts:[]};
  const valid={available:true,observedAt:generatedAt,runs:[row]};
  assert.deepEqual(publisherRuns(valid),[row]);
  for(const sample of [undefined,{...valid,available:false},{...valid,runs:[null]},{...valid,runs:[{...row,source:'unknown'}]},{...valid,runs:[{...row,attempts:[null]}]}]) assert.equal(publisherRuns(sample),null);
});

test('the first check follows the selected programme and never double-counts release and branch jobs', async () => {
  const { currentBottleneck }=await import('./development/dashboard.mjs');
  const scope={blocked:0,diagnostics:{waitReasons:{},liveCi:{semaphore:0,dependencies:0,nodes:0,paused:0,other:0}}};
  const check={uuid:'e'.repeat(32),source:'b'.repeat(40),enqueuedAt:generatedAt,total:6,passed:1,failed:1,
    otherFinished:0,running:1,waitingForSlots:2,waitingForDependencies:1,waitingForOther:0,cards:[{id:'CC-91',scope:'assay'}]};
  const queue={available:true,slots:{inUse:6,max:6},checks:[check]};
  assert.equal(currentBottleneck(scope,queue,'assay').buildset,check.uuid);
  assert.equal(currentBottleneck(scope,queue,'zamler').tone,'quiet');
  const busy={...scope,diagnostics:{...scope.diagnostics,liveCi:{...scope.diagnostics.liveCi,semaphore:3,semaphores:[{name:'shared',jobs:3}]}}};
  const waiting={...queue,checks:[{...check,failed:0,passed:2}]};
  const finding=currentBottleneck(busy,waiting,'assay');
  assert.match(finding.evidence,/3 jobs.*programme card branches.*shared/);
  assert.match(currentBottleneck(scope,waiting,'assay').evidence,/2 jobs in linked release checks/);
  assert.equal(currentBottleneck(scope,{...queue,partial:true},'zamler').tone,'observe');
  assert.equal(currentBottleneck(scope,null,'zamler').tone,'observe');
  const held={blocked:4,diagnostics:{waitReasons:{'Token limit':1,Dependency:3}}};
  assert.match(currentBottleneck(held,null,'assay').evidence,/3 cards.*Dependency/);
});

test('period findings distinguish repeated failures, an isolated run, host pressure and insufficient data', async () => {
  const {periodBottleneck}=await import('./development/dashboard.mjs');
  const ci={available:true,samples:12,failed:12,recentBuildsets:[{available:true,result:'FAILURE',votingFailures:['compile']}]};
  assert.match(periodBottleneck({ci}).title,/12 of 12/);
  assert.match(periodBottleneck({ci}).evidence,/compile/);
  assert.match(periodBottleneck({ci:{...ci,failed:1,samples:1}}).evidence,/only timed CI run/);
  const scope={ci:{available:false},diagnostics:{pressure:{available:true,activeBins:10,readings:{
    controllerCpu:{value:95,samples:10},cpuWait:{value:20,samples:10},
    memoryAvailable:{value:8,samples:10},memoryWait:{value:8,samples:10}}}}};
  assert.match(periodBottleneck(scope).title,/memory pressure/);
  scope.diagnostics.pressure.readings.memoryWait.samples=1;
  assert.match(periodBottleneck(scope).title,/CPU pressure/);
  scope.diagnostics.pressure.readings.cpuWait.samples=1;
  assert.match(periodBottleneck(scope).title,/No clear bottleneck/);
  scope.diagnostics.pressure.readings.ioWait={value:18,samples:9};
  scope.diagnostics.pressure.readings.diskQueue={value:8,samples:9};
  assert.match(periodBottleneck(scope).title,/disk pressure/);
  assert.equal(periodBottleneck({diagnostics:{usage:{task:{outputPerSecond:1}}}}).target,'details');
  assert.equal(periodBottleneck({ci:{...ci,failed:0,pairedSamples:4,pairedFirstStartP50Seconds:300,afterFirstStartP50Seconds:20}}).title,'CI spent longer waiting to start');
  assert.equal(periodBottleneck({stages:[{key:'blocked',seconds:80},{key:'unknown',seconds:20}]}).target,'timing');
});

test('Grafana drill-downs accept dashboard and host selection from installation links',async()=>{
  const {grafanaHref}=await import('./development/dashboard.mjs');
  const url='https://grafana.example.test/d/abc/host?var-cluster=&var-instance=test-node:9100';
  assert.equal(grafanaHref(url),url);
  for(const bad of ['http://grafana.example.test/d/abc/host','https://user@host/d/abc/host',
    'https://host/d/abc/host?redirect=elsewhere','https://host/api/health',null])assert.equal(grafanaHref(bad),null);
});

test('first-worker waits require complete publisher history linked to the selected scope', async()=>{
  const {currentBottleneck}=await import('./development/dashboard.mjs');
  const scope={blocked:0,diagnostics:{waitReasons:{},liveCi:{semaphore:0,dependencies:0,nodes:0,paused:0,other:0}}};
  const queue={available:true,checks:[]};
  const run={number:1,source:'a'.repeat(40),state:'waiting',createdAt:windowStart,endedAt:null,
    historyComplete:true,attempts:[],awaitingFirstSeconds:120};
  const publisher={available:true,scopes:['assay'],observedAt:generatedAt,runs:[run]};
  assert.equal(currentBottleneck(scope,queue,'assay',publisher).target,'publisher');
  assert.equal(currentBottleneck(scope,queue,'zamler',publisher).tone,'quiet');
  assert.notEqual(currentBottleneck(scope,queue,'assay',{...publisher,runs:[{...run,historyComplete:false}]}).target,'publisher');
});

test('service availability keeps incomplete HTTP coverage and elapsed Pod readiness separate', async () => {
  const { availabilityFacts, availabilityLogsHref }=await import('./development/dashboard.mjs');
  const http={available:true,expected:10,passed:7,failed:1,unknown:2,failures:[]};
  const readiness={available:true,samples:4,readySeconds:60,notReadySeconds:60,unknownSeconds:86280};
  const data={http,readiness};
  assert.equal(availabilityFacts(data).http.successPercent,'87.50%');
  assert.equal(availabilityFacts(data).http.coveragePercent,'80.00%');
  assert.equal(availabilityFacts(data).readiness.coveragePercent,'0.14%');
  assert.equal(availabilityFacts({...data,http:{...http,unknown:0}}).http,null);
  assert.equal(availabilityFacts({...data,readiness:{...readiness,unknownSeconds:0}}).readiness,null);
  assert.equal(availabilityFacts({http:{...http,passed:0,failed:0,unknown:10}}).http.successPercent,null);
  assert.equal(availabilityFacts({}).readiness,null);
  assert.equal(availabilityLogsHref('https://metrics.example/d/svc/availability',7),
    'https://metrics.example/d/svc/availability?viewPanel=7&from=now-24h&to=now');
  assert.equal(availabilityLogsHref('https://user@metrics.example/d/svc/availability',7),null);
  assert.equal(availabilityLogsHref('https://metrics.example/d/svc/availability'),null);
});

test('current mission admission keeps confirmed blockers separate from dated refusals', async () => {
  const {missionQueueFacts} = await import('./development/dashboard.mjs');
  const item = {id:'T-42',state:'confirmed',reason:'feature-not-implementable',refusedAt:'2026-03-08T10:39:36Z',featureId:'F-EXAMPLE',featureStatus:'blocked'};
  const observed = {id:'T-43',state:'observed',reason:'missing-slice',refusedAt:'2026-03-08T10:40:00Z'};
  const source = {confirmed:3,observedOnly:1,items:[item,observed]};
  assert.deepEqual(missionQueueFacts(source),{confirmed:3,observedOnly:1,total:4,items:[{...item,label:'Feature cannot enter implementation'},{...observed,label:'Slice missing'}]});
  for(const sample of [undefined,{}, {...source,items:[]}, {...source,items:[item,item]}, {...source,confirmed:0},
    {...source,items:[{...item,id:'(invalid)'}]}, {...source,items:[{...item,refusedAt:'yesterday'}]},
    {...source,items:[{...item,state:'maybe'}]}, {...source,items:[{...item,reason:'unverified'}]}]) assert.equal(missionQueueFacts(sample),null);
});
