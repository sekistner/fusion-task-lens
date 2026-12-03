const numberFormat = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1});
const utcFormat = new Intl.DateTimeFormat(undefined, {month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC'});
const dayFormat = new Intl.DateTimeFormat(undefined, {month:'short', day:'numeric', timeZone:'UTC'});
const stageNames = ['queue', 'planning', 'implementation', 'review', 'blocked', 'other', 'unknown'];
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const number = n => valid(n) ? numberFormat.format(n) : '—';

export function duration(seconds) {
  if (!valid(seconds)) return '—';
  if (!seconds) return '0m';
  if (seconds < 60) return '<1m';
  if (seconds < 3600) return Math.floor(seconds/60) + 'm';
  if (seconds < 86400) {
    const mins = Math.floor(seconds % 3600 / 60);
    return Math.floor(seconds/3600) + 'h' + (mins ? ' ' + mins + 'm' : '');
  }
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600);
  return days + 'd' + (hours && days < 10 ? ' ' + hours + 'h' : '');
}

export function preciseDuration(seconds) {
  if (!valid(seconds)) return '—';
  const rounded=Math.round(seconds);
  if (rounded<60) return rounded+'s';
  if (rounded<3600) return Math.floor(rounded/60)+'m'+(rounded%60?' '+rounded%60+'s':'');
  return duration(rounded);
}

export function programmeRecord(record) {
  return record?.available!==false && typeof record?.revision==='string' &&
    Number.isInteger(record.completed) && Number.isInteger(record.total) &&
    record.completed>=0 && record.total>0 && record.completed<=record.total &&
    /^[a-f0-9]{40}$/i.test(record.revision||'') ? record : null;
}

const releaseStates = ['passed','failed','otherFinished','running','waitingForSlots','waitingForDependencies','waitingForOther'];
export function releaseChecksFor(queue, scope) {
  if (queue?.available!==true || !Array.isArray(queue.checks)) return null;
  for (const check of queue.checks) {
    if (!check || !/^[a-f0-9]{32}$/.test(check.uuid) || !/^[a-f0-9]{40}$/.test(check.source) ||
        !Array.isArray(check.cards) || !Number.isFinite(Date.parse(check.enqueuedAt)) ||
        !releaseStates.every(key=>Number.isSafeInteger(check[key]) && check[key]>=0) ||
        releaseStates.reduce((total,key)=>total+check[key],0)!==check.total) return null;
  }
  return queue.checks.filter(check=>scope==='project' || check.cards.some(card=>card?.scope===scope));
}
export function waitingReleasesFor(queue, scope) {
  if (queue?.available!==true) return null;
  const rows=queue.waitingCandidates??[];
  if (!Array.isArray(rows) || rows.some(row=>!row || !/^[a-f0-9]{32}$/.test(row.queueId) ||
      !/^[a-f0-9]{40}$/.test(row.source) || !Array.isArray(row.cards) || !Number.isFinite(Date.parse(row.enqueuedAt)) ||
      (row.aheadBuildset!=null && !/^[a-f0-9]{32}$/.test(row.aheadBuildset)))) return null;
  return rows.filter(row=>scope==='project' || row.cards.some(card=>card?.scope===scope));
}

const stamp = (value, fmt = utcFormat) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? fmt.format(new Date(value)) : '—';
const pct = n => valid(n) ? number(n) + '%' : '—';
const array = v => Array.isArray(v) ? v : [];
const cardId = v => typeof v === 'string' && /^[A-Z][A-Z0-9]{0,9}-\d+$/.test(v);
function pretty(value) {
  const clean = typeof value === 'string' ? value.replace(/[_-]+/g,' ').trim() : '';
  return clean ? clean[0].toUpperCase()+clean.slice(1) : 'Unspecified';
}

function readFusion(path, token, signal) {
  const headers = {Accept:'application/json'};
  if (token) headers.Authorization = 'Bearer ' + token;
  return fetch(path, {headers, credentials:'same-origin', cache:'no-store', redirect:'error', signal});
}

export function fetchReport(token, signal) {
  return readFusion('/api/development/report',token,signal);
}

export async function fetchProjectAdmission(projectId, token, signal) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw Error('Project unavailable');
  // Both of these API reads go straight to the network in the stock service worker.
  const query=new URLSearchParams({projectId});
  const response=await readFusion('/api/executor/stats?'+query,token,signal);
  if (!response.ok) throw Error('Executor status unavailable');
  const {enginePaused,globalPause}=await response.json();
  if (typeof enginePaused !== 'boolean' || typeof globalPause !== 'boolean') throw Error('Incomplete executor status');
  return {enginePaused,globalPause,checkedAt:new Date().toISOString()};
}

export function admissionLabel(state) {
  if (typeof state?.enginePaused !== 'boolean' || typeof state.globalPause !== 'boolean') return 'Scheduling status unavailable';
  if (state.globalPause && state.enginePaused) return 'Global and project pauses active';
  if (state.globalPause) return 'Global pause active';
  if (state.enginePaused) return 'Project pause active';
  return 'Scheduling enabled';
}

const comparisonKey='development-ci-comparison-v1';
const comparisonNumber=new Intl.NumberFormat(undefined,{maximumFractionDigits:2});
const comparisonClock=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC'});
const shortLabel=value=>typeof value==='string' && value.trim().length>0 && value.length<=160;
const comparisonTime=value=>typeof value==='string' && /(?:Z|\+00:00)$/.test(value) && Number.isFinite(Date.parse(value));

function comparisonRunIdentity(value) {
  if (typeof value!=='string') return null;
  try {const url=new URL(value);return url.origin+url.pathname;} catch {return value;}
}

export async function fetchCiComparison(projectId,card,author,token,signal) {
  if (!shortLabel(projectId) || !cardId(card) || !shortLabel(author)) throw Error('Comparison source unavailable');
  const query=new URLSearchParams({projectId});
  const response=await readFusion('/api/tasks/'+card+'/documents/'+comparisonKey+'?'+query,token,signal);
  if (!response.ok) throw Error('Comparison unavailable');
  const doc=await response.json();
  if (doc?.taskId!==card || doc.key!==comparisonKey || doc.author!==author || !comparisonTime(doc.updatedAt) || !Number.isSafeInteger(doc.revision) ||
      doc.revision<1 || typeof doc.content!=='string' || doc.content.length>16384) throw Error('Unexpected comparison source');
  const bytes=new TextEncoder().encode(doc.content);
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  if (doc.contentHash!=='sha256:'+hex) throw Error('Comparison content changed');
  const record=JSON.parse(doc.content);
  const measured=Date.parse(record?.measuredAt);
  const runOk=run=>shortLabel(run?.label) && typeof run.source==='string' && /^[a-f0-9]{40}$/.test(run.source) && comparisonTime(run.startedAt) &&
    Date.parse(run.startedAt)<=measured && valid(run.runSeconds) && run.runSeconds>0 &&
    Date.parse(run.startedAt)+run.runSeconds*1000<=measured+1000 &&
    (run.queueSeconds===null || valid(run.queueSeconds)) && (run.url===null || typeof run.url==='string');
  const cases=record?.cases;
  if (record?.schema!=='development-ci-comparison/v1' || record.projectId!==projectId || !shortLabel(record.label) ||
      !comparisonTime(record.measuredAt) || measured>Date.parse(doc.updatedAt)+1000 || !runOk(record.baseline) || !runOk(record.candidate) || !cases ||
      ![cases.baseline,cases.candidate,cases.matched].every(n=>Number.isSafeInteger(n) && n>=0) ||
      cases.matched>Math.min(cases.baseline,cases.candidate) || typeof cases.sameOutcomes!=='boolean' ||
      typeof cases.sameSkipReasons!=='boolean' || ![cases.baselineSha256,cases.candidateSha256].every(s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s))) {
    throw Error('Incomplete comparison');
  }
  if (record.baseline.url!==null && comparisonRunIdentity(record.baseline.url)===comparisonRunIdentity(record.candidate.url)) {
    throw Error('Duplicate comparison run');
  }
  const comparable=cases.matched>0 && cases.matched===cases.baseline && cases.matched===cases.candidate &&
    cases.sameOutcomes && cases.sameSkipReasons && cases.baselineSha256===cases.candidateSha256;
  const reductionSeconds=comparable ? record.baseline.runSeconds-record.candidate.runSeconds : null;
  return {...record,author,revision:doc.revision,contentHash:doc.contentHash,checkedAt:new Date().toISOString(),
    comparable,reductionSeconds,reductionPercent:comparable ? 100*reductionSeconds/record.baseline.runSeconds : null};
}

async function forgetEntry(url, options, storage) {
  if (!storage) return;
  await Promise.all((await storage.keys()).map(async name => {
    const cache = await storage.open(name);
    await cache.delete(url, options);
  }));
}

export function clearLegacyReport(pageUrl, storage = globalThis.caches) {
  return forgetEntry(new URL('./report',pageUrl).href,{ignoreSearch:true,ignoreVary:true},storage);
}

export async function fetchInstallationLinks(pageUrl, storage = globalThis.caches, request = fetch) {
  const url = new URL('./links.json',pageUrl).href;
  // Stock Fusion checks Cache Storage before fetching JSON assets, even with no-store.
  await forgetEntry(url,{ignoreVary:true},storage);
  const response = await request(url,{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
  if (!response.ok) throw Error('Installation links unavailable');
  return response.json();
}

export function readDocument(payload) {
  const report = typeof payload?.content === 'string' ? JSON.parse(payload.content) : null;
  if (report?.schema !== 'development-kpis/v1' || !report.scopes?.project ||
      !Number.isFinite(Date.parse(report.generatedAt)) || !Number.isFinite(Date.parse(report.windowStart))) {
    throw Error('The reporting document has an unsupported format.');
  }
  return report;
}
export function periods(report) {
  const choices = {week:{label:'Past 7 days',windowStart:report.windowStart,scopes:report.scopes}};
  if (report.windows?.day?.scopes?.project && Number.isFinite(Date.parse(report.windows.day.windowStart))) {
    choices.day = {label:'Past 24 hours', ...report.windows.day};
  }
  return choices;
}

export function blockedTimeRows(scope) {
  const blocked = array(scope.stages).find(stage => stage.key === 'blocked');
  const causes = array(scope.coverage?.holdBreakdown);
  if (!valid(blocked?.seconds) || !blocked.seconds || !causes.length) return [];
  const keys = new Set();
  let total = 0;
  for (const cause of causes) {
    if (!cause || typeof cause.label !== 'string' || !cause.label || typeof cause.key !== 'string' ||
        !cause.key || keys.has(cause.key) || !Number.isSafeInteger(cause.seconds) || cause.seconds < 0 ||
        !Number.isSafeInteger(cause.cards) || cause.cards < 0) return [];
    keys.add(cause.key);
    total += cause.seconds;
  }
  if (total !== blocked.seconds) return [];
  return [...causes].sort((a, b) => b.seconds - a.seconds).map(cause => ({
    label: cause.label, hours: cause.seconds / 3600, share: 100 * cause.seconds / total, cards: cause.cards
  }));
}

function el(tag, text, cls) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if(text!==undefined && text!==null) node.textContent=text;
  return node;
}
function svg(tag, attrs={}) {
  const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs)) node.setAttribute(k,String(v));
  return node;
}
export function cardHref(id, projectId) {
  if (!cardId(id)) return null;
  const query=new URLSearchParams();
  if (typeof projectId==='string' && projectId) query.set('project',projectId);
  query.set('task',id);
  return '/?'+query.toString();
}
function zuulBuildsetBase(base) {
  if(typeof base!=='string') return null;
  try {
    const url=new URL(base);
    if(!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
       !/^\/t\/[a-z0-9_-]+\/buildset\/$/i.test(url.pathname)) return null;
    return url;
  } catch {return null;}
}
export function buildsetHref(base,id) {
  const url=zuulBuildsetBase(base);
  return url && typeof id==='string' && /^[a-f0-9]{32}$/i.test(id) ? new URL(id,url).href : null;
}
export function comparisonRunHref(base,value) {
  const tenant=zuulBuildsetBase(base);
  if (!tenant || typeof value!=='string') return null;
  try {
    const url=new URL(value);
    const id=url.pathname.split('/').pop();
    if (!/^[a-f0-9]{32}$/.test(id)) return null;
    const expected=new URL('../build/'+id,tenant);
    return url.href===expected.href ? expected.href : null;
  } catch {return null;}
}
function anchor(id, projectId) {
  const href=cardHref(id,projectId);
  if(!href) return el('span','—');
  const a=el('a',id,'link-card');
  a.href=href;
  return a;
}
function heading(parent,text,right) {
  const h=el('div',null,'panel-heading');h.append(el('h3',text));
  if(right) h.append(el('strong',right));
  parent.append(h);
}
function measure(parent, label, value, note) {
  const row=el('div',null,'measure');
  row.append(el('span',label),el('strong',value));parent.append(row);
  if(note) parent.append(el('p',note,'panel-note'));
}
function table(container, headers, rows, caption) {
  const area=el('div',null,'table-scroll'), t=el('table'), thead=el('thead'), tr=el('tr');
  const descriptor=el('caption',caption,'sr-only');t.append(descriptor);
  for(const [label,cls] of headers) {const th=el('th',label,cls);th.scope='col';tr.append(th);}
  thead.append(tr);t.append(thead);
  const tbody=el('tbody');
  for(const row of rows) {
    const tr=el('tr');
    row.forEach((value,i)=>{
      const td=el('td',null,headers[i][1]);
      if (value instanceof Node) td.append(value); else td.textContent=value;
      tr.append(td);
    });
    tbody.append(tr);
  }
  t.append(tbody);area.append(t);container.append(area);
}
function summary(parent, stat, label, description) {
  const tile=el('article',null,'metric');
  tile.append(el('p',label,'metric-label'),el('strong',stat),el('small',description));parent.append(tile);
}
export function cutoutDisplay(row) {
  const latest=row.latest;
  let selection='Selection unobserved';
  if (!latest) selection='Schedule unavailable';
  else if (latest.state==='selected' && Number.isSafeInteger(latest.selected) && latest.selected>=0) selection=number(latest.selected)+' selected';
  else if (latest.state==='skipped') selection='Skipped · lock held';
  else if (latest.state==='ambiguous') selection='Multiple selection records';
  const last=row.lastPublished;
  if (row.publicationState==='matched' && Number.isSafeInteger(last?.count) && last.count>0 && Number.isFinite(Date.parse(last.at))) {
    return {selection,publication:number(last.count)+' published',publicationAt:last.at};
  }
  return {selection,publication:row.publicationState==='none-observed'?'None observed in window':'Awaiting confirmation',publicationAt:null};
}

function cutoutPanel(parent, report, scope) {
  parent.replaceChildren();
  const source=report.productionCutouts;
  parent.hidden=scope!=='assay' || !source;
  if (parent.hidden) return;
  const top=el('div',null,'release-head');
  top.append(el('h2','Production cutouts'));
  if (Number.isFinite(Date.parse(source.observedAt))) top.append(el('small','Observed '+stamp(source.observedAt)+' UTC','method'));
  parent.append(top);
  if (source.available!==true || !Array.isArray(source.lanes) || !source.lanes.length) {
    parent.append(el('p','Production telemetry was unavailable at this sample.','empty'));
    return;
  }
  const grid=el('div',null,'cutout-grid');
  for (const row of source.lanes) {
    const item=el('article',null,'cutout-lane'), display=cutoutDisplay(row);
    item.append(el('h3',row.label));
    item.append(el('strong',display.publication));
    if (display.publicationAt) item.append(el('small',stamp(display.publicationAt)+' UTC batch','method'));
    const label=row.latest && Number.isFinite(Date.parse(row.latest.at)) ? 'Scheduled '+stamp(row.latest.at)+' UTC' : 'Latest schedule';
    item.append(el('div',label,'method'),el('span',display.selection));
    grid.append(item);
  }
  parent.append(grid);
  const details=el('p','Latest positive job in '+number(source.lookbackHours)+' hours. Selection and publication must match the same production pod.','panel-note');
  if (cardId(source.verificationCard)) details.append(document.createTextNode(' Verified image receipts on '),anchor(source.verificationCard,report.projectId),document.createTextNode('.'));
  parent.append(details);
}

export function deploymentSourceHref(base, revision) {
  if (typeof base!=='string' || !/^[a-f0-9]{40}$/.test(revision || '')) return null;
  try {
    const url=new URL(base);
    if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
        !url.pathname.endsWith('/commit/')) return null;
    return new URL(revision,url).href;
  } catch {return null;}
}
function workflowHref(base) {
  if (typeof base!=='string') return null;
  try {
    const url=new URL(base);
    if (url.protocol!=='https:' || url.username || url.password || url.hash || !url.pathname.endsWith('/actions') ||
        [...url.searchParams].some(([name,value])=>name!=='workflow' || !/^[a-z0-9_-]+[.]ya?ml$/i.test(value))) return null;
    return url.href;
  } catch {return null;}
}
function external(label,href) {
  const node=el(href?'a':'span',label);
  if (href) {node.href=href;node.target='_blank';node.rel='noopener noreferrer';}
  return node;
}
function comparisonPanel(parent,comparison,report,links) {
  parent.replaceChildren();
  parent.hidden=!shortLabel(links?.ciComparisonAuthor) || comparison===undefined;
  if (parent.hidden) return;
  const head=el('div',null,'release-head');
  head.append(el('h2','Measured CI comparison'));
  parent.append(head);
  if (!comparison) {
    parent.append(el('p','The original reporting document is unavailable.','method'));
    return;
  }
  const {cases,comparable,reductionSeconds,reductionPercent}=comparison;
  if (comparable) {
    const delta=comparisonNumber.format(Math.abs(reductionSeconds));
    const percent=comparisonNumber.format(Math.abs(reductionPercent));
    const headline=reductionSeconds===0 ? 'Equal execution time' :
      'Execution · '+delta+' s '+(reductionSeconds>0?'shorter':'longer')+' ('+percent+'%)';
    head.append(el('strong',headline));
  }
  parent.append(el('p',comparison.label+' · Project measurement · '+stamp(comparison.measuredAt,comparisonClock)+' UTC','method'));
  const runs=el('div',null,'availability-grid');
  for (const [role,run] of [['Baseline',comparison.baseline],['Comparison',comparison.candidate]]) {
    const group=el('div');group.append(el('h3',role+' · '+run.label));
    group.append(el('strong',comparisonNumber.format(run.runSeconds)+' s execution','availability-value'));
    group.append(el('p','Event to job start · '+(valid(run.queueSeconds)?comparisonNumber.format(run.queueSeconds)+' s':'Unmeasured'),'method'));
    const info=el('p',null,'method');
    info.append(document.createTextNode('Started '+stamp(run.startedAt,comparisonClock)+' UTC · '),
      external(run.source.slice(0,12),deploymentSourceHref(links.protectedCommitBase,run.source)));
    const href=comparisonRunHref(links.zuulBuildsetBase,run.url);
    if (href) info.append(document.createTextNode(' · '),external('Original run',href));
    group.append(info);runs.append(group);
  }
  parent.append(runs,el('p',comparable ? number(cases.matched)+' canonical cases matched, including every outcome and skip reason.' :
    number(cases.matched)+' matching cases. Equivalent case results and skip reasons have not been verified.','method'));
  const detail=el('details');detail.append(el('summary','Measurement source'));
  const source=el('p',null,'method');
  source.append(document.createTextNode('Recorded by '+comparison.author+' on '),anchor(report.reporter.cardId,report.projectId),
    document.createTextNode(' · Revision '+comparison.revision+' · Document checked '+stamp(comparison.checkedAt,comparisonClock)+' UTC'));
  detail.append(source,el('p','Document '+comparison.contentHash,'method comparison-digest'),
    el('p','Baseline cases SHA-256 '+cases.baselineSha256,'method comparison-digest'),
    el('p','Comparison cases SHA-256 '+cases.candidateSha256,'method comparison-digest'));
  parent.append(detail);
}
export function publisherRunHref(base, id) {
  const workflow=workflowHref(base);
  if (!workflow || !Number.isSafeInteger(id) || id<1) return null;
  const url=new URL(workflow);
  url.search='';
  url.pathname+='/runs/'+id;
  return url.href;
}
export function publisherRuns(data) {
  const states=['success','failure','cancelled','skipped','waiting','blocked','running'];
  if (data?.available!==true || !Number.isFinite(Date.parse(data.observedAt)) || !Array.isArray(data.runs)) return null;
  for (const run of data.runs) {
    if (!run || !Number.isSafeInteger(run.number) || run.number<1 || !/^[a-f0-9]{40}$/.test(run.source || '') ||
        !states.includes(run.state) || !Number.isFinite(Date.parse(run.createdAt)) ||
        !Array.isArray(run.attempts) || run.attempts.some(a=>!a || !Number.isSafeInteger(a.id) || a.id<1 ||
          typeof a.job!=='string' || !states.includes(a.state))) return null;
  }
  return data.runs;
}
function publisherPanel(parent,report,scope,links) {
  parent.replaceChildren();
  const data=report.protectedPublisher;
  parent.hidden=!array(data?.scopes).includes(scope);
  if (parent.hidden) return;
  const title=el('div',null,'release-head');
  title.append(el('h2','Protected image publication'));
  if (data.observedAt) title.append(el('small','Measured '+stamp(data.observedAt)+' UTC','method'));
  parent.append(title);
  const runs=publisherRuns(data);
  if (!runs) {
    parent.append(el('p','Current publisher evidence is unavailable.','empty'));
    return;
  }
  if (!runs.length) { parent.append(el('p','No matching protected workflow runs were observed.','empty')); return; }
  const stateLabel={success:'succeeded',failure:'failed',blocked:'blocked',waiting:'waiting',running:'running',cancelled:'cancelled',skipped:'skipped'};
  for (const run of runs) {
    const entry=el('article',null,'release-entry');
    const heading=el('div',null,'release-identity');
    heading.append(external('Run #'+run.number,publisherRunHref(links?.imageWorkflowUrl,run.number)),
      el('strong','Workflow '+stateLabel[run.state]),
      external(run.source.slice(0,8),deploymentSourceHref(links?.protectedCommitBase,run.source)));
    entry.append(heading,el('div','Created '+stamp(run.createdAt)+' UTC'+(run.endedAt?' · Finished '+stamp(run.endedAt)+' UTC':''),'method'));
    const totals=el('div',null,'release-states');
    const add=(name,value)=>{const item=el('span');item.append(el('strong',preciseDuration(value)),document.createTextNode(' '+name));totals.append(item);};
    add('elapsed',run.elapsedSeconds);
    if (run.historyComplete===true) {
      if (valid(run.awaitingFirstSeconds)) add('awaiting first worker',run.awaitingFirstSeconds);
      else add('before first worker',run.firstWorkerSeconds);
      if (valid(run.fromFirstWorkerSeconds)) add(run.endedAt?'from first worker to workflow finish':'since first worker started',run.fromFirstWorkerSeconds);
    }
    entry.append(totals);
    if (run.historyComplete!==true) entry.append(el('p','Attempt history is incomplete for this run.','method'));
    const attempts=array(run.attempts);
    if (attempts.length) {
      const details=el('details',null,'publisher-attempts');
      const repeated=number(run.retryAttempts)+' repeat '+(run.retryAttempts===1?'attempt':'attempts');
      details.append(el('summary',number(attempts.length)+' observed attempts · '+number(run.failedAttempts)+' failed · '+repeated));
      const clock=value=>Number.isFinite(Date.parse(value))?new Date(value).toISOString().slice(11,19):'—';
      table(details,[['Job / task'],['Outcome'],['Started UTC']],
        attempts.map(a=>[a.job+' · #'+a.id,pretty(a.state),clock(a.startedAt)]),'Original publisher attempts');
      entry.append(details);
    }
    parent.append(entry);
  }
  parent.append(el('p','Time after the first worker includes execution and later waits. Exact worker stop times are unavailable from this source. Repeats count additional task IDs under the same job name.','panel-note'));
}

function deploymentPanel(parent,report,scope,links) {
  parent.replaceChildren();
  const data=report.productionDeployment;
  parent.hidden=!Array.isArray(data?.scopes) || !data.scopes.includes(scope);
  if (parent.hidden) return;
  const title=el('div',null,'release-head');
  title.append(el('h2','Production deployment'));
  if (data.observedAt) title.append(el('small','Observed '+stamp(data.observedAt)+' UTC','method'));
  parent.append(title);
  if (data.available!==true || !Array.isArray(data.images) || !valid(data.ready) || !valid(data.desired)) {
    parent.append(el('p','Production telemetry was unavailable at this sample.','empty'));
    return;
  }
  parent.append(el('p',(data.workload || 'Workload')+' · Ready replicas '+number(data.ready)+' / '+number(data.desired)));
  for (const image of data.images) {
    if (typeof image.tag!=='string' || !/^sha256:[a-f0-9]{64}$/.test(image.digest || '') || !valid(image.readyPods)) continue;
    const details=el('details',null,'deployment-image'), summary=el('summary');
    summary.append(el('code',image.tag),document.createTextNode(' · '+number(image.readyPods)+' ready'));
    details.append(summary,el('code',image.digest));
    parent.append(details);
  }
  const comparison=data.comparison;
  if (data.complete!==true || data.stable!==true || typeof comparison?.directoryMatches!=='boolean') {
    const state=data.complete===false?'Ready image coverage is incomplete.':data.stable===false?
      'The deployment has not converged on one ready image.':'Protected source comparison unavailable.';
    parent.append(el('p',state,'method'));
  } else {
    const row=el('p',null,'deployment-source');
    const revision=comparison.directoryMatches?comparison.head:comparison.change;
    if (/^[a-f0-9]{40}$/.test(revision || '')) {
      row.append(document.createTextNode(comparison.directoryMatches?'The application directory matches protected ':
        'Application source changed on protected main '),
        external(revision.slice(0,8),deploymentSourceHref(links?.protectedCommitBase,revision)));
      if (!comparison.directoryMatches && Number.isFinite(Date.parse(comparison.changedAt))) {
        row.append(document.createTextNode(' · '+stamp(comparison.changedAt)+' UTC'));
        const age=(Date.parse(data.observedAt)-Date.parse(comparison.changedAt))/1000;
        if (valid(age)) row.append(document.createTextNode(' · '+duration(age)+' since that change'));
      }
      parent.append(row);
    }
    const cards=array(comparison.cards).filter(card=>cardId(card?.id) && (scope==='project' || card.scope===scope));
    if (cards.length) {
      const row=el('div',null,'release-identity');row.append(el('span','Integrated work in this change','method'));
      for (const card of cards) row.append(anchor(card.id,report.projectId));
      parent.append(row);
    }
  }
  const href=workflowHref(links?.imageWorkflowUrl);
  if (href) parent.append(external('Open image workflow',href));
}

function releaseQueuePanel(parent, report, scope, links) {
  parent.replaceChildren();
  const queue=report.liveReleaseQueue;
  parent.hidden=!queue;
  if (!queue) return;
  const checks=releaseChecksFor(queue,scope);
  const queued=waitingReleasesFor(queue,scope);
  const top=el('div',null,'release-head');
  top.append(el('h2','Live release queue'));
  if (queue.observedAt) top.append(el('small','Observed '+stamp(queue.observedAt)+' UTC','method'));
  parent.append(top);
  if (!checks || (!checks.length && !queued?.length)) {
    const empty=scope==='project'?'No active candidate release.':'No active release is linked to an integrated card in this scope.';
    parent.append(el('p',!checks?'The release queue was unavailable at this sample.':
      queue.partial || !queued?'Release queue coverage is incomplete for this sample.':empty,'empty'));
    return;
  }
  function identityFor(candidate) {
    const identity=el('div',null,'release-identity');
    for (const card of candidate.cards) {
      if (cardId(card?.id) && (scope==='project' || card.scope===scope)) identity.append(anchor(card.id,report.projectId));
    }
    identity.append(el('code',candidate.source.slice(0,8)));
    const elapsed=(Date.parse(queue.observedAt)-Date.parse(candidate.enqueuedAt))/1000;
    if (valid(elapsed)) identity.append(el('span',duration(elapsed)+' since admission','method'));
    return identity;
  }
  function checkLink(parent,uuid,label) {
    const href=buildsetHref(links?.zuulBuildsetBase,uuid);
    if (href) {
      const link=el('a',label);link.href=href;link.target='_blank';link.rel='noopener noreferrer';parent.append(link);
    }
  }
  for (const check of checks) {
    const entry=el('article',null,'release-entry');
    const identity=identityFor(check);
    checkLink(identity,check.uuid,'Open '+number(check.total)+'-job check');
    entry.append(identity);
    const states=el('div',null,'release-states');
    const waiting=check.waitingForSlots+check.waitingForDependencies+check.waitingForOther;
    const figures=[['Passed',check.passed],['Running',check.running],['Waiting',waiting]];
    if (check.failed) figures.push(['Failed',check.failed]);
    if (check.otherFinished) figures.push(['Other terminal results',check.otherFinished]);
    for (const [label,value] of figures) {
      const item=el('span');item.append(el('strong',number(value)),document.createTextNode(' '+label));states.append(item);
    }
    entry.append(states);
    const waits=[];
    if (check.waitingForSlots) waits.push(number(check.waitingForSlots)+' waiting for a semaphore');
    if (check.waitingForDependencies) waits.push(number(check.waitingForDependencies)+' waiting for dependencies');
    if (check.waitingForOther) waits.push(number(check.waitingForOther)+' awaiting another start condition');
    if (waits.length) entry.append(el('p',waits.join(' · '),'method'));
    parent.append(entry);
  }
  for (const candidate of queued??[]) {
    const entry=el('article',null,'release-entry');
    const identity=identityFor(candidate);
    if (candidate.aheadBuildset) checkLink(identity,candidate.aheadBuildset,'Open preceding check');
    entry.append(identity,el('p',candidate.aheadBuildset?'Queued behind the preceding release check.':'Queued for Zuul to assign release jobs.','method'));
    parent.append(entry);
  }
  if (queue.partial || !queued) parent.append(el('p','Release queue coverage is incomplete for this sample.','method'));
  if (valid(queue.slots?.inUse) && valid(queue.slots?.max)) {
    parent.append(el('p','Shared build slots in use across CI · '+number(queue.slots.inUse)+' of '+number(queue.slots.max),'method release-capacity'));
  } else {
    parent.append(el('p','Shared build-slot occupancy unavailable.','method release-capacity'));
  }
}
function programmePanel(parent,scope,report) {
  parent.replaceChildren();
  const data=scope.programme;
  parent.hidden=!data;
  if (!data) return;
  const title=el('div',null,'programme-title');
  title.append(el('h2',(scope.label||'Programme')+' development'),el('p','Current protected programme steps','method'));
  parent.append(title);
  const record=programmeRecord(data);
  if (record) {
    const count=el('div',null,'programme-count');
    count.append(el('strong',number(record.completed)+' / '+number(record.total)),el('small',number(record.total-record.completed)+' remaining'));
    const progress=el('progress');
    progress.max=record.total;progress.value=record.completed;
    progress.setAttribute('aria-label','Verified programme steps');
    count.append(progress);parent.append(count);
  } else {
    parent.append(el('p','Awaiting protected-source verification.','method'));
  }
  const evidence=el('div',null,'programme-evidence');
  const href=cardHref(data.cardId,report.projectId);
  if (href) {const link=el('a','Open step audit');link.href=href;evidence.append(link);}
  if (record) {
    const source=el('small','Protected '+record.revision.slice(0,8));
    source.title=record.revision;evidence.append(source);
    if (record.observedAt) evidence.append(el('small','Verified '+stamp(record.observedAt)+' UTC'));
  }
  parent.append(evidence);
}
function stageColor(key,i) {
  const j=stageNames.indexOf(key);return 'stage-'+(j>=0?j:Math.min(i,7));
}
function phasePanel(parent,scope) {
  const stages=array(scope.stages);
  const denom=stages.reduce((sum,s)=>sum+(valid(s.seconds)?s.seconds:0),0);
  heading(parent,'Time by stage',denom ? number(denom/3600)+' card-hours' : '');
  if (!denom) {parent.append(el('p','No measured card-time in this period.','empty'));return;}
  const chart=svg('svg',{viewBox:'0 0 1000 20',preserveAspectRatio:'none','aria-hidden':'true',class:'phase-bar'});
  let x=0;
  stages.forEach((stage,i)=>{if(!valid(stage.seconds)||stage.seconds===0) return;
    const width=1000*stage.seconds/denom;
    chart.append(svg('rect',{x,y:0,width,height:20,class:stageColor(stage.key,i)}));x+=width;
  });
  const list=el('ul',null,'phase-list');
  stages.forEach((stage,i)=>{
    const row=el('li'),text=el('span',null,'phase-label'),swatch=el('i',null,'swatch '+stageColor(stage.key,i));
    swatch.setAttribute('aria-hidden','true');
    text.append(swatch,document.createTextNode(stage.label || pretty(stage.key)));
    const value=el('strong',duration(stage.seconds),'phase-value');
    const share=pct(valid(stage.seconds)?100*stage.seconds/denom:null);
    value.append(el('small',share));value.title=number(stage.cards)+' cards';
    row.append(text,value);list.append(row);
  });
  parent.append(chart,list,el('p','Stages are exclusive within each card. Concurrent cards contribute their own elapsed time.','panel-note'));
  const causes = blockedTimeRows(scope);
  if (causes.length) {
    const section = el('section');
    section.id = 'hold-breakdown';
    const title = el('h4', 'Blocked time by cause');
    title.id = 'hold-breakdown-title';
    section.setAttribute('aria-labelledby', title.id);
    section.append(title);
    table(section, [['Cause'], ['Card-hours','numeric'], ['Share','numeric'], ['Cards','numeric']],
      causes.map(cause => [cause.label, number(cause.hours), pct(cause.share), number(cause.cards)]),
      'Causes of blocked card time');
    section.append(el('p', 'Shares use total blocked time. A card can appear under more than one cause.', 'panel-note'));
    parent.append(section);
  }
}
function flowPanel(parent,scope) {
  heading(parent,'Daily throughput');
  const daily=array(scope.throughput).filter(r=>typeof r.date==='string');
  if(!daily.length){parent.append(el('p','No daily throughput observations available.','empty'));return;}
  const series=[['started','Started','stage-3'],['completed','Completed','stage-0'],['integrated','Integrated','stage-4']];
  const members=series.filter(([key])=>daily.some(x=>valid(x[key])));
  const max=Math.max(1,...daily.flatMap(x=>members.map(([key])=>valid(x[key])?x[key]:0)));
  const w=540,h=85,margin=3,groupWidth=w/daily.length;
  const graph=svg('svg',{class:'trend',viewBox:`0 0 ${w} ${h+4}`,preserveAspectRatio:'none','aria-hidden':'true'});
  for(const a of [0,.5,1]) graph.append(svg('line',{x1:0,x2:w,y1:2+h*a,y2:2+h*a}));
  for(const [i,row] of daily.entries()){
    const barWidth=(groupWidth*.7)/Math.max(1,members.length);
    for(const [j,[key,,color]] of members.entries()){
      const n=row[key];if(!valid(n)||!n)continue;
      const height=(h-margin)*n/max;
      graph.append(svg('rect',{class:color,x:i*groupWidth+groupWidth*.15+j*barWidth,y:h+2-height,width:Math.max(.5,barWidth-1),height,rx:1}));
    }
  }
  const legend=el('div',null,'legend'); for(const [,label,color] of members) {
    const item=el('span');item.append(el('i',null,'swatch '+color),document.createTextNode(label));legend.append(item);
  }
  const axis=el('div',null,'chart-axis');axis.append(el('span',stamp(daily[0].date,dayFormat)+' UTC'));
  if(daily.length>1)axis.append(el('span',stamp(daily.at(-1).date,dayFormat)+' UTC'));
  const detail=el('details');detail.append(el('summary','Daily counts'));
  table(detail,[['Day'],...members.map(([,label])=>[label,'numeric'])],daily.map(row=>[stamp(row.date,dayFormat),...members.map(([key])=>number(row[key]))]),'Daily card counts in UTC');
  parent.append(legend,graph,axis,detail);
}
function blockersPanel(parent,scope,report) {
  const rows=array(scope.blockers);
  if(!rows.length){parent.append(el('p','No waiting cards were listed in this snapshot.','empty'));return;}
  const mapped=rows.map(row=>{
    const why=el('div',null,'reason');why.append(el('span',pretty(row.reason)));
    if(row.since) why.append(el('small','Since '+stamp(row.since)+' UTC','secondary'));
    return [anchor(row.id,report.projectId),why,anchor(row.blockerId,report.projectId),duration(row.ageSeconds)];
  });
  const columns=[['Card'],['Observed wait'],['Blocked by'],['Wait age','numeric']];
  table(parent,columns,mapped.slice(0,6),'Longest currently reported waits');
  if (mapped.length>6) {
    const detail=el('details');
    detail.append(el('summary','Show '+number(mapped.length-6)+' more recorded waits'));
    table(detail,columns,mapped.slice(6),'Other recorded waits');
    parent.append(detail);
  }
  if(valid(scope.blocked)&&scope.blocked>rows.length) parent.append(el('p','The reporting agent lists the oldest '+number(rows.length)+' of '+number(scope.blocked)+' blocked cards.','table-caption'));
}
function externalTiming(parent,label,data) {
  if (!data || data.available===false) {measure(parent,label,'Source unavailable');return;}
  const elapsed=valid(data.p50Seconds)?preciseDuration(data.p50Seconds)+' median':'No timed sample';
  const tail=valid(data.p90Seconds)?' · '+preciseDuration(data.p90Seconds)+' p90':'';
  measure(parent,label,elapsed+tail);
  const facts=[];
  if(valid(data.samples))facts.push(number(data.samples)+' timed');
  if(valid(data.passed))facts.push(number(data.passed)+' passed');
  if(valid(data.failed))facts.push(number(data.failed)+' failed');
  if(valid(data.unfinished)&&data.unfinished)facts.push(number(data.unfinished)+' unfinished');
  if(valid(data.delivered))facts.push(number(data.delivered)+' delivered');
  if(data.complete===false)facts.push('Partial source coverage');
  if(facts.length)parent.append(el('p',facts.join(' · '),'method sample-count'));
}
function qualityPanel(parent,scope,report,links) {
  heading(parent,'Review, CI and promotion');
  measure(parent,'Review queue at the sample',number(scope.inReview));
  measure(parent,'Retry events',number(scope.retryEvents));
  measure(parent,'Cards with rework',number(scope.reworkCards));
  measure(parent,'Integrated in period',number(scope.integrated));
  measure(parent,'Median / p90 lead time',duration(scope.leadP50Seconds)+' / '+duration(scope.leadP90Seconds));
  if (valid(scope.leadSamples) && valid(scope.cycleSamples)) {
    parent.append(el('p',number(scope.leadSamples)+' lead-time samples · '+number(scope.cycleSamples)+' cycle-time samples','method sample-count'));
  }
  if (scope.age) {
    measure(parent,'Current lane age · median / p90',duration(scope.age.p50Seconds)+' / '+duration(scope.age.p90Seconds));
    if(cardId(scope.age.oldestCardId)){
      const sample=el('p',null,'method sample-count');
      sample.append(document.createTextNode(number(scope.age.samples)+' aged cards · oldest '+duration(scope.age.oldestSeconds)+' · '),
        anchor(scope.age.oldestCardId,report.projectId));
      parent.append(sample);
    }
  }
  const ci=scope.ci;
  const startSamples=ci?.firstJobStartSamples??ci?.queueSamples;
  if (valid(startSamples)) {
    const p50=Object.hasOwn(ci,'firstJobStartP50Seconds')?ci.firstJobStartP50Seconds:ci.queueP50Seconds;
    measure(parent,'Median time from CI trigger to first job',preciseDuration(p50));
    parent.append(el('p',number(startSamples)+' trigger-to-start observations. Later jobs can wait for a runner, a dependency or a semaphore.','method sample-count'));
  }
  externalTiming(parent,'CI trigger to last job end',ci);
  const builds=array(scope.ci?.recentBuildsets);
  if (builds.length) {
    const details=el('details');details.id='recent-ci';
    details.append(el('summary','Recent CI buildsets ('+number(builds.length)+')'));
    for (const build of builds) {
      const row=el('div',null,'build-row');
      const name=el('b',build.pipeline||'CI');
      row.append(name,document.createTextNode(' · '+(build.result||'In progress')+' · Triggered '+stamp(build.triggeredAt??build.enqueuedAt)+' UTC'));
      if (typeof build.uuid==='string') {
        const href=buildsetHref(links?.zuulBuildsetBase,build.uuid);
        const trace=el(href?'a':'small',build.uuid,'secondary');
        if(href){trace.href=href;trace.target='_blank';trace.rel='noopener noreferrer';trace.title='Open this CI buildset';}
        row.append(trace);
      }
      const facts=build.available===false?'Attempt details unavailable.':[
        number(build.distinctJobs)+' jobs',number(build.reportedAttempts)+' attempts',
        number(build.retryAttempts)+' retries',number(build.retryLimitAttempts)+' retry limits',
        duration(build.workerSeconds)+' worker time',duration(build.retryWorkerSeconds)+' on retries'
      ].join(' · ');
      row.append(el('p',facts,'method'));
      if (array(build.votingFailures).length) {
        const more=build.votingFailureCount>build.votingFailures.length?' · '+number(build.votingFailureCount-build.votingFailures.length)+' more':'';
        row.append(el('p','Failed voting jobs · '+build.votingFailures.join(', ')+more,'method'));
      }
      const t=build.timeline;
      if (t) row.append(el('p',number(t.peakJobs)+' peak parallel jobs · '+preciseDuration(t.activeSeconds)+' with a running job · '+preciseDuration(t.idleSeconds)+' with no observed job running'+(t.lastJob?' · last to finish '+t.lastJob:''),'method'));
details.append(row);
    }
    details.append(el('p','Worker time adds elapsed time from individual attempts, including overlapping jobs.','panel-note'));
    parent.append(details);
  }
  externalTiming(parent,'Integration to protected main',scope.promotion);
  parent.append(el('p','CI and promotion timing are measured separately and can overlap card stages.','panel-note'));
}
const pressureSignals = [
  ['controllerCpu','Controller main thread','p90','% of one core','Inspect controller work during slow board or tool calls.'],
  ['cpuThrottled','Controller CPU throttling','p90','% of periods','Check the container CPU limit alongside main-thread use.'],
  ['cpuWait','Host CPU wait','p90','% of time','Check which workers compete for runnable CPU.'],
  ['memoryAvailable','Host memory available','p10','% of RAM','Compare headroom with memory stalls.'],
  ['memoryWait','Host memory stalls','p90','% of time','Inspect reclaim and competing working sets.'],
  ['ioWait','Host I/O stalls','p90','% of time','Match stalls to CI or database activity.'],
  ['diskQueue','Busiest physical disk','p90','requests in flight','Inspect the device and concurrent readers or writers.'],
  ['retransmits','Host TCP retransmissions','p90','% of sent segments','Check network loss during slow fetches or provider calls.'],
  ['dbLocks','Database lock waits','p90','waiting backends','Inspect transaction and lock duration.']
];

export function failedVotingJobs(ci) {
  const failed=new Set(['FAILURE','RETRY_LIMIT','TIMED_OUT','POST_FAILURE','NODE_FAILURE']);
  const builds=array(ci?.recentBuildsets).filter(b=>b.available && failed.has(b.result));
  return [...new Set(builds.flatMap(b=>array(b.votingFailures)))];
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const units = (n, singular, plural = singular+'s') => number(n)+' '+(n===1 ? singular : plural);

export function currentBottleneck(scope, queue, scopeKey, publisher) {
  const d=scope.diagnostics, jobs=d?.liveCi;
  const checks=releaseChecksFor(queue,scopeKey), waiting=waitingReleasesFor(queue,scopeKey);
  const releaseJobs=key=>(checks||[]).reduce((total,check)=>total+check[key],0);
  const failed=releaseJobs('failed');
  if (failed) {
    const affected=checks.filter(check=>check.failed), slotWaits=affected.reduce((n,check)=>n+check.waitingForSlots,0);
    return {tone:'failure',title:'A release check has failing jobs',target:'release',buildset:affected[0].uuid,
      evidence:units(failed,'failed job')+' across '+units(affected.length,'active release check')+
        (scopeKey==='project'?' in the project.':' linked to this programme.')+
        (slotWaits?' '+units(slotWaits,'other job')+(slotWaits===1?' was':' were')+' waiting for CI slots.':'')};
  }

  // Candidate release checks can also appear in the project queue. Compare the observations without adding them.
  const waits=[
    {key:'semaphore',release:'waitingForSlots',title:'CI jobs are waiting for slots',cause:'a semaphore'},
    {key:'nodes',title:'CI jobs are waiting for runners',cause:'a worker node'},
    {key:'dependencies',release:'waitingForDependencies',title:'CI jobs are waiting on other jobs',cause:'a prerequisite job'},
  ].map(row=>{
    const fromQueue=count(jobs?.[row.key]) ? jobs[row.key] : 0;
    const fromRelease=row.release ? releaseJobs(row.release) : 0;
    return {...row, n:Math.max(fromQueue,fromRelease), fromRelease:fromRelease>fromQueue};
  }).sort((a,b)=>b.n-a.n);
  const top=waits[0];
  if (top.n) {
    const where=top.fromRelease ? 'in linked release checks' : scopeKey==='project' ? 'in the project queue' : 'on programme card branches';
    const pool=top.key==='semaphore' && !top.fromRelease && array(jobs?.semaphores).find(p=>p?.jobs===top.n && typeof p.name==='string');
    return {tone:'wait',title:top.title,target:top.fromRelease?'release':'jobs',
      evidence:units(top.n,'job')+' '+where+' '+(top.n===1?'was':'were')+' waiting for '+(pool ? pool.name : top.cause)+'.'};
  }
  if (waiting?.length) return {tone:'wait',title:'A release is waiting to start',target:'release',
    evidence:units(waiting.length,'release candidate')+' queued for CI. The release queue shows the preceding check when one is recorded.'};

  const runs=array(publisher?.scopes).includes(scopeKey) ? publisherRuns(publisher) : null;
  const waitingImage=runs?.find(run=>['waiting','blocked'].includes(run.state) && run.historyComplete===true &&
    !run.endedAt && !run.attempts.length && valid(run.awaitingFirstSeconds));
  if (waitingImage) return {tone:'wait',title:'Image publication was waiting for its first worker',target:'publisher',
    evidence:'The publisher had waited '+preciseDuration(waitingImage.awaitingFirstSeconds)+' at its '+stamp(publisher.observedAt)+' UTC observation.'};

  const reason=Object.entries(d?.waitReasons||{}).filter(([,n])=>count(n)&&n>0).sort((a,b)=>b[1]-a[1])[0];
  if (reason) {
    const [label,n]=reason;
    const titles={'Owner pause':'Work is paused by its owner','Paused':'Work is paused','Dependency':'Cards are waiting on dependencies',
      'External dependency':'Cards are waiting on external dependencies','File lease':'Cards are waiting for a file lease',
      'Token limit':'A token budget is holding work','Capacity':'Work is waiting for execution capacity'};
    return {tone:'wait',title:titles[label]||'Cards have a recorded hold',target:'cards',
      evidence:units(n,'card')+' with the hold “'+label+'”. This is the most common recorded card hold in this scope.'};
  }
  if (scope.blocked>0) return {tone:'wait',title:'Cards have a recorded hold',target:'cards',evidence:units(scope.blocked,'card')+' marked as blocked at this observation.'};
  if (jobs?.other>0 || jobs?.paused>0) return {tone:'observe',title:'CI has pending or paused jobs',target:'jobs',
    evidence:'The sampled job states do not identify a specific resource constraint.'};
  const known=jobs && ['semaphore','nodes','dependencies','other','paused'].every(k=>count(jobs[k])) &&
    scope.blocked===0 && checks && waiting && !queue.partial;
  return known ? {tone:'quiet',title:'No recorded wait at this sample',target:'timing',evidence:'The sampled CI jobs, release queue and card holds show no current wait.'} :
    {tone:'observe',title:'Current wait data is incomplete',target:'coverage',evidence:'The available CI, release and card records do not establish a current bottleneck.'};
}

function hostBottleneck(pressure) {
  if (!pressure?.available || !count(pressure.activeBins) || pressure.activeBins<4) return null;
  const value=key=>{
    const v=pressure.readings?.[key];
    return v && valid(v.value) && count(v.samples) && v.samples>=Math.max(4,pressure.activeBins/2) ? v.value : undefined;
  };
  const ram=value('memoryAvailable'), memory=value('memoryWait'), io=value('ioWait'), disk=value('diskQueue'),
    cpu=value('controllerCpu'), cpuWait=value('cpuWait');
  let title,evidence;
  if (memory>=5 && ram<=10) {
    title='Shared-host memory pressure';evidence=pct(memory)+' memory stall time (p90) and '+pct(ram)+' available RAM (p10).';
  } else if (io>=10 && disk>=1) {
    title='Shared-host disk pressure';evidence=pct(io)+' I/O stall time and '+number(disk)+' requests in flight on the busiest disk (both p90).';
  } else if (cpu>=90 && cpuWait>=10) {
    title='Shared-host CPU pressure';evidence='The controller used '+pct(cpu)+' of one core and runnable work waited on CPU for '+pct(cpuWait)+' of time (both p90).';
  } else return null;
  return {tone:'observe',title,evidence:evidence+' Compare the affected 15-minute intervals with slow work.',target:'pressure'};
}

export function periodBottleneck(scope) {
  const ci=scope.ci, samples=ci?.samples, failed=ci?.failed;
  const hasCi=ci?.available===true && count(samples) && samples>0;
  if (hasCi && count(failed) && failed<=samples && failed>0 && failed*2>=samples) {
    const names=failedVotingJobs(ci);
    const evidence=samples===1 ? 'This was the only timed CI run in this window. ' : '';
    return {tone:'failure',title:samples===1?'One CI run failed':number(failed)+' of '+units(samples,'CI run')+' failed',
      evidence:evidence+(names.length?'Start with the failed voting checks, including '+names.slice(0,3).join(', ')+'.':'Inspect a failed run to find the check that stopped it.'),
      target:array(ci.recentBuildsets).length?'builds':'quality'};
  }
  const stages=array(scope.stages);
  const total=stages.reduce((n,r)=>n+(valid(r?.seconds)?r.seconds:0),0);
  const held=stages.find(r=>r?.key==='blocked');
  if (total && held?.seconds>total/2) {
    const cause=blockedTimeRows(scope)[0];
    return {tone:'wait',title:'Holds account for most recorded card time',target:'timing',
      evidence:pct(100*held.seconds/total)+' of accumulated card time was spent blocked.'+(cause?' The largest recorded cause was '+cause.label+' ('+number(cause.hours)+' card-hours).':'')};
  }
  const pressure=hostBottleneck(scope.diagnostics?.pressure);
  if (pressure) return pressure;
  const pair=ciTiming(ci);
  if (pair && pair.before!==pair.after) return {
    tone:'observe', title:pair.before>pair.after?'CI spent longer waiting to start':'Most CI time followed the first job',target:array(ci.recentBuildsets).length?'builds':'quality',
    evidence:pair.before>pair.after?'The median wait to start exceeded the time from the first job to completion.':'The interval after the first start includes running jobs and waits between them.',
  };
  return {tone:'observe',title:'No clear bottleneck in this period',target:'details',
    evidence:'Compare stage timing and measurement coverage. Effective token rates include tools and waiting.'};
}

function ciTiming(ci) {
  if (ci?.available!==true || !count(ci.pairedSamples) || !ci.pairedSamples ||
      !valid(ci.pairedFirstStartP50Seconds) || !valid(ci.afterFirstStartP50Seconds)) return null;
  return {before:ci.pairedFirstStartP50Seconds,after:ci.afterFirstStartP50Seconds,n:ci.pairedSamples};
}

function findingCard(label,finding,links) {
  const targets={
    publisher:['Inspect the image workflow','publisher'], release:['Inspect release jobs','release-queue'], jobs:['Inspect CI job waits','bottlenecks'],
    cards:['Trace the waiting cards','blockers'],builds:['Inspect sampled CI runs','recent-ci'],
    quality:['See CI outcomes','quality'],timing:['See time by stage','timing'],
    pressure:['Inspect host measurements','host-pressure'],coverage:['Check measurement coverage','coverage'],
    details:['Explore the measurements','bottlenecks'],
  };
  const card=el('article',null,'finding finding-'+finding.tone);
  card.append(el('p',label,'finding-label'),el('h3',finding.title),el('p',finding.evidence,'finding-evidence'));
  const [text,id]=targets[finding.target],link=el('a',text,'finding-action');
  const buildset=buildsetHref(links?.zuulBuildsetBase,finding.buildset);
  if(buildset){link.href=buildset;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open the failing CI run';}
  else link.href='#'+id;
  link.addEventListener('click',()=>{const dest=document.getElementById(id);if(dest?.tagName==='DETAILS') dest.open=true;});
  card.append(link);
  return card;
}

export function grafanaHref(value) {
  try {
    const url=new URL(value);
    if(url.protocol!=='https:' || url.username || url.password || url.hash || !/^\/d\/[\w-]+\/[\w-]+\/?$/.test(url.pathname)) return null;
    for(const [key,val] of url.searchParams){
      if(key==='var-cluster' && /^[\w.-]*$/.test(val)) continue;
      if(key==='var-instance' && /^[\w.-]+(?::[0-9]{1,5})?$/.test(val)) continue;
      return null;
    }
    return url.href;
  } catch {return null;}
}

export function availabilityFacts(data) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  const percent = (part, total) => total ? (100 * part / total).toFixed(2) + '%' : null;
  let http = null, readiness = null;
  const h = data?.http, r = data?.readiness;
  if (h?.available === true && [h.passed,h.failed,h.unknown,h.expected].every(count) &&
      h.expected > 0 && h.passed + h.failed + h.unknown === h.expected) {
    const observed = h.passed + h.failed;
    http = {...h, observed, successPercent:percent(h.passed,observed), coveragePercent:percent(observed,h.expected)};
  }
  if (r?.available === true && [r.samples,r.readySeconds,r.notReadySeconds,r.unknownSeconds].every(count) &&
      r.samples > 0 && r.readySeconds + r.notReadySeconds + r.unknownSeconds === 86400) {
    readiness = {...r, coveragePercent:percent(r.readySeconds+r.notReadySeconds,86400)};
  }
  return {http,readiness};
}

export function availabilityLogsHref(base,panelId) {
  const source = grafanaHref(base);
  if (!source || !Number.isSafeInteger(panelId) || panelId < 1) return null;
  const url = new URL(source);
  url.searchParams.set('viewPanel',String(panelId));
  url.searchParams.set('from','now-24h');
  url.searchParams.set('to','now');
  return url.href;
}

function availabilityPanel(parent,report,links) {
  const data = report.availability24h;
  parent.replaceChildren();
  parent.hidden = !data;
  if (!data) return;
  const head = el('div',null,'release-head');
  head.append(el('h2','Fusion availability · past 24 hours'));
  if (data.windowEnd) head.append(el('small','Through '+stamp(data.windowEnd)+' UTC','method'));
  parent.append(head);
  const {http,readiness} = availabilityFacts(data);
  const facts = el('div',null,'availability-grid');
  const service = el('div'), pod = el('div');
  service.append(el('h3','External HTTP health'));
  if (http) {
    service.append(el('strong',http.successPercent || 'No observed checks','availability-value'));
    service.append(el('p',number(http.passed)+' passed · '+number(http.failed)+' failed · '+number(http.unknown)+' missing.'));
    service.append(el('p',number(http.observed)+' of '+number(http.expected)+' five-minute checks observed ('+http.coveragePercent+').','method'));
    if (http.latestAt) service.append(el('p','Last observed '+stamp(http.latestAt)+' UTC.','method'));
  } else service.append(el('p','External health-check records are unavailable.','empty'));
  pod.append(el('h3','Kubernetes Pod readiness'));
  if (readiness) {
    pod.append(el('strong',preciseDuration(readiness.readySeconds)+' Ready','availability-value'));
    pod.append(el('p',preciseDuration(readiness.notReadySeconds)+' unavailable · '+preciseDuration(readiness.unknownSeconds)+' unmeasured.'));
    pod.append(el('p',readiness.coveragePercent+' time coverage across '+number(readiness.samples)+' observations.','method'));
    if (readiness.latestAt) pod.append(el('p','Last observed '+(readiness.latestReady?'Ready':'unavailable')+' at '+stamp(readiness.latestAt)+' UTC.','method'));
  } else pod.append(el('p','Historical Pod Ready observations are unavailable.','empty'));
  facts.append(service,pod);parent.append(facts);
  if (http && array(http.failures).length) {
    const detail = el('details',null,'publisher-attempts');
    const groups = http.failureGroups || http.failures.length;
    const label = groups === http.failures.length ? String(groups) : http.failures.length+' of '+groups;
    detail.append(el('summary',label+' observed failure '+(groups===1?'group':'groups')+' · UTC'));
    const at = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString().slice(5,19).replace('T',' ') : 'Unobserved';
    table(detail,[['Prior pass'],['Failed checks'],['Next pass'],['Observed result']],
      http.failures.map(f=>[at(f.before),f.checks>1?at(f.firstAt)+' – '+at(f.lastAt):at(f.firstAt),at(f.after),array(f.reasons).join(', ')]),
      'Failed external checks and adjacent successful observations');
    parent.append(detail);
  }
  parent.append(el('p','The five-minute HTTP sample cannot determine exact downtime. Pod time counts intervals between matching observations up to 90 seconds apart.','panel-note'));
  const source = availabilityLogsHref(links?.controllerDashboardUrl,links?.availabilityLogsPanelId);
  if (source) parent.append(external('Inspect external health checks in Grafana',source));
}

const missionReasons = {
  'missing-mission':'Mission missing', 'missing-milestone':'Milestone missing', 'missing-slice':'Slice missing',
  'missing-feature':'Feature missing', 'mission-not-active':'Mission inactive', 'milestone-not-active':'Milestone inactive',
  'slice-not-active':'Slice inactive', 'feature-not-implementable':'Feature cannot enter implementation',
  'plan-not-approved':'Plan needs approval'
};
export function missionQueueFacts(data) {
  if (!data || !count(data.confirmed) || !count(data.observedOnly) || !array(data.items).length) return null;
  const ids=new Set(), items=[];
  let confirmed=0;
  for (const row of data.items) {
    if (!row || !cardId(row.id) || ids.has(row.id) || !['confirmed','observed'].includes(row.state) ||
        !Object.hasOwn(missionReasons,row.reason) || typeof row.refusedAt!=='string' || !Number.isFinite(Date.parse(row.refusedAt))) return null;
    if (row.state==='confirmed') confirmed++;
    ids.add(row.id);
    items.push({...row,label:missionReasons[row.reason]});
  }
  if (confirmed>data.confirmed || items.length-confirmed>data.observedOnly) return null;
  return {confirmed:data.confirmed,observedOnly:data.observedOnly,total:data.confirmed+data.observedOnly,items};
}
function missionQueueDetails(parent,scope,report) {
  const data=missionQueueFacts(scope.diagnostics?.missionQueue);
  if (!data) return;
  const section=el('section',null,'mission-admission');
  section.setAttribute('aria-label','Mission admission');
  heading(section,'Mission admission',number(data.confirmed)+' confirmed blocked');
  const notes=[];
  if (data.observedOnly) notes.push(number(data.observedOnly)+' with only a recorded refusal');
  if (data.total>data.items.length) notes.push('Showing '+number(data.items.length)+' of '+number(data.total)+' cards');
  if (notes.length) section.append(el('p',notes.join(' · '),'panel-note'));
  const list=el('ul');
  for (const row of data.items) {
    const item=el('li'),reason=el('span',row.label);
    reason.append(el('small',row.state==='confirmed'?'Confirmed at this sample':'Latest observed refusal'));
    const evidence=el('span');
    if (typeof row.featureId==='string' && typeof row.featureStatus==='string') evidence.append(el('small',row.featureId+' · '+row.featureStatus));
    const refusal=el('small','Scheduler refusal '),when=el('time',stamp(row.refusedAt)+' UTC');
    when.dateTime=row.refusedAt;when.title=row.refusedAt;refusal.append(when);evidence.append(refusal);
    item.append(anchor(row.id,report.projectId),reason,evidence);list.append(item);
  }
  section.append(list);parent.append(section);
}
function bottleneckSummary(parent,scope,report,scopeKey,period,links,stale) {
  parent.replaceChildren();parent.hidden=!scope.diagnostics;
  if(parent.hidden) return;
  const head=el('div',null,'finding-heading'),title=el('h2','Bottleneck summary');title.id='bottleneck-summary-title';
  const cadence=valid(report.cadenceSeconds)&&report.cadenceSeconds>0?' · Reports every '+preciseDuration(report.cadenceSeconds):'';
  head.append(title,el('small',(stale?'Overdue · last sample ':'Sampled ')+stamp(report.generatedAt)+' UTC'+cadence,stale?'finding-stale':'method'));
  const grid=el('div',null,'finding-grid'),current=findingCard('At the last sample',currentBottleneck(scope,report.liveReleaseQueue,scopeKey,report.protectedPublisher),links);
  const history=findingCard(period.label,periodBottleneck(scope),links),pair=ciTiming(scope.ci);
  if(pair){
    const comparisons=el('div',null,'ci-comparison');
    comparisons.append(el('p','Median CI timing · '+units(pair.n,'completed run'),'comparison-caption'));
    for(const [label,seconds] of [['Before the first job',pair.before],['First start to completion',pair.after]]){
      const row=el('div',null,'comparison-row'),bar=el('progress');
      bar.max=Math.max(pair.before,pair.after,1);bar.value=seconds;bar.setAttribute('aria-hidden','true');
      row.append(el('span',label),bar,el('strong',preciseDuration(seconds)));comparisons.append(row);
    }
    comparisons.append(el('small','The second interval includes waits between jobs.','comparison-caption'));
    history.insertBefore(comparisons,history.lastElementChild);
  }
  grid.append(current,history);parent.append(head,grid);
  missionQueueDetails(parent,scope,report);
  const sources=el('div',null,'finding-sources'),zuul=zuulBuildsetBase(links?.zuulBuildsetBase);
  for(const [text,href] of [['Live CI queue',zuul && new URL('../status',zuul).href],['Controller in Grafana',grafanaHref(links?.controllerDashboardUrl)],['Host pressure in Grafana',grafanaHref(links?.hostDashboardUrl)]]){
    if(!href) continue;
    const a=el('a',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';sources.append(a);
  }
  if(sources.childElementCount)parent.append(sources);
}

function diagnosticsPanel(parent,scope,report) {
  const d=scope.diagnostics;
  parent.parentElement.hidden=!d;
  if (!d) return;
  const ci=scope.ci || {}, task=d.usage?.task, tool=d.usage?.tool, hb=d.usage?.heartbeat;
  const waits=Object.entries(d.waitReasons || {}).filter(([,n])=>valid(n)&&n>0).sort((a,b)=>b[1]-a[1]);
  if (waits.length) parent.append(el('p',waits.map(([reason,n])=>reason+' '+number(n)).join(' · '),'panel-note'));
  const detail=(label)=>{
    const box=el('details');box.append(el('summary',label));parent.append(box);return box;
  };
  if (ci.pairedSamples) {
    measure(parent,'CI median before / after first job',preciseDuration(ci.pairedFirstStartP50Seconds)+' / '+preciseDuration(ci.afterFirstStartP50Seconds),
      number(ci.pairedSamples)+' completed buildsets with both endpoints. Later gaps are included in the second interval.');
  }
  const jobs=d.liveCi;
  if (jobs) {
    measure(parent,'CI jobs at this observation',number(jobs.running)+' running · '+number(jobs.semaphore)+' waiting for a semaphore',
      number(jobs.items)+' live items · '+number(jobs.dependencies)+' waiting on dependencies · '+number(jobs.nodes)+' waiting for nodes · '+number(jobs.paused)+' paused · '+number(jobs.other)+' other pending.');
    if (array(jobs.semaphores).length) parent.append(el('p','Most contested semaphores · '+jobs.semaphores.map(s=>s.name+' ('+number(s.jobs)+' jobs)').join(', '),'panel-note'));
  } else parent.append(el('p','Current CI job states are unavailable.','method'));
  measure(parent,'Peak cards in active stages',number(d.peakActiveCards),duration(d.activeWallSeconds)+' with at least one card planning, implementing or in review. The project currently has '+number(report.controller?.projectSlotLimit)+' configured slots.');
  const workers=report.controller?.workers;
  if (workers) measure(parent,'Fusion worker pods now · all projects',number(workers.running)+' running · '+number(workers.pending)+' pending',
    number(workers.unschedulable)+' pending placement · '+number(workers.terminating)+' terminating · '+number(workers.other)+' in other phases.');
  else parent.append(el('p','Current Fusion worker-pod counts are unavailable.','method'));
  const readings=d.pressure?.readings;
  if (valid(readings?.controllerCpu?.value) && valid(readings?.ioWait?.value)) {
    measure(parent,'Controller main thread / host I/O stalls',pct(readings.controllerCpu.value)+' / '+pct(readings.ioWait.value),
      '90th percentile across sampled 15-minute intervals during scoped activity.');
  }
  const model=detail('Token throughput and tool time');
  if (task) {
    const n=task.buckets;
    measure(model,'Recorded task output',n ? number(task.output)+' tokens' : '—',
      number(n)+' task/model buckets wholly inside this window · '+number(task.excluded)+' overlapping or incomplete records excluded.');
    if (n) measure(model,'Recorded input / cache reads',number(task.input)+' / '+number(task.cached)+' tokens');
    measure(model,'Effective task output rate',valid(task.outputPerSecond)?number(task.outputPerSecond)+' tokens/s':'—',
      number(task.timed)+' buckets with one recorded model session on a card created in this period. Time runs from session start to final usage accounting, including tools and waits. Provider decoding speed and first-token latency are unavailable.');
    if (array(task.models).length) table(model,[['Observed model'],['Samples','numeric'],['Effective output tokens/s','numeric']],
      task.models.map(m=>[m.model,number(m.samples),number(m.outputPerSecond)]),'Task throughput by sampled model');
  } else model.append(el('p','Task token telemetry is unavailable.','empty'));
  if (hb?.samples) measure(model,'Heartbeat output rate',number(hb.outputPerSecond)+' tokens/s',number(hb.samples)+' timed completed heartbeat runs. Project totals include runs without a card.');
  if (tool) {
      measure(model,'Summed tool time',preciseDuration(tool.seconds),number(tool.timed)+' timed terminal events of '+number(tool.events)+' · '+number(tool.errors)+' tool errors. Concurrent calls each contribute their duration.');
      if (tool.slowestByTotal) measure(model,'Most measured tool time',tool.slowestByTotal.name+' · '+preciseDuration(tool.slowestByTotal.seconds));
  } else model.append(el('p','Tool timing is unavailable.','empty'));
  const host=detail('Shared controller host pressure');host.id='host-pressure';
  if (d.pressure?.available && d.pressure.activeBins) {
    const rows=pressureSignals.map(([key,label,percentile,unit,check])=>{
      const r=d.pressure.readings?.[key];
      return [label,valid(r?.value)?number(r.value)+' '+unit+' ('+percentile+')':'—',valid(r?.extreme)?number(r.extreme)+' · '+stamp(r.endAt)+' UTC':'—',number(r?.samples)+' / '+number(d.pressure.activeBins),check];
    });
    table(host,[['Signal'],['Observation'],['Worst interval ending'],['Intervals','numeric'],['Next check']],rows,'Resource pressure during scoped activity');
    host.append(el('p','15-minute intervals that overlapped an active card stage, a timed buildset or an observed live CI job. These readings cover the shared Fusion controller host. Other workloads can contribute.','panel-note'));
  } else host.append(el('p',d.pressure?.available?'No active intervals in this window.':'Host pressure telemetry is unavailable.','empty'));
  const ctl=report.controller;
  if (valid(ctl?.memoryBytes) && valid(ctl?.memoryLimitBytes)) measure(host,'Controller memory now',number(ctl.memoryBytes/2**30)+' / '+number(ctl.memoryLimitBytes/2**30)+' GiB');
  if (valid(ctl?.threads)) measure(host,'Controller container threads now',number(ctl.threads));
}

function cardLimitsPanel(parent, scope, report) {
  const limits = scope.diagnostics?.cardLimits;
  if (!limits) {
    parent.append(el('p','Card-limit measurements are unavailable for this period.','empty'));
    return;
  }
  const active = limits.active;
  const rate = active?.cards > 0 ? number(active.stopped)+' of '+units(active.cards,'card')+
    ' with a recorded session start hit a hard limit ('+pct(100*active.stopped/active.cards)+').' : null;
  measure(parent, 'Hard stops', units(limits.hard, 'stop')+' across '+units(limits.cards, 'card'), rate);
  measure(parent, 'Soft warnings', number(limits.soft));
  if (limits.hard) {
    const cell = (primary, note) => {
      const box = el('div', null, 'limit-cell');
      box.append(primary instanceof Node ? primary : el('span',primary));
      if (note) box.append(el('small',note));
      return box;
    };
    const recent = array(limits.recent);
    heading(parent, 'Recent hard stops', recent.length < limits.hard ? recent.length+' of '+limits.hard : '');
    table(parent, [['Card / stop (UTC)'],['Counted tokens'],['Limit at first observation'],['Largest token contributor'],['Last recorded session']], recent.map(hit => {
      const charge = hit.charge, top = charge?.largest, session = hit.session;
      return [
        cell(anchor(hit.id,report.projectId), stamp(hit.at)+(valid(hit.retries) ? ' · '+units(hit.retries,'recorded retry','recorded retries') : '')),
        cell(number(charge?.total), charge ? number(charge.input)+' input · '+number(charge.output)+' output · '+number(charge.writes)+' cache writes'
          : valid(hit.countedAtGrant) ? number(hit.countedAtGrant)+' recorded at the later grant' : ''),
        cell(number(hit.budget?.limit), hit.budget ? pretty(hit.budget.source)+' · seen '+stamp(hit.observedAt)+' UTC' : ''),
        cell(top?.model || 'Unknown', top ? [top.provider,number(top.tokens)+' tokens ('+pct(100*top.tokens/charge.total)+')'].filter(Boolean).join(' · ') : ''),
        cell(session?.model || 'Unknown', session ? [session.provider,pretty(session.stage),stamp(session.at)+' UTC'].filter(Boolean).join(' · ') : ''),
      ];
    }), 'Recent card budget stops and supporting evidence');
    parent.append(el('p','Token totals cover the card through the stop. Cache reads are excluded. The last session shows which model started most recently on the card.','panel-note'));
    const groups = array(limits.bySession);
    if (groups.length) {
      const detail = el('details');
      detail.append(el('summary','Hard stops by last recorded session'+(groups.length < limits.groups ? ' ('+groups.length+' of '+limits.groups+' groups)' : '')));
      table(detail,[['Provider'],['Model'],['Stage'],['Hard stops','numeric']],groups.map(g=>[
        g.provider || 'Unknown',g.model || 'Unknown',pretty(g.stage),number(g.hits),
      ]),'Observed hard stops grouped by last session');
      parent.append(detail);
    }
  }
  if (array(limits.days).length) {
    const detail = el('details');
    detail.append(el('summary','Days with observed alerts'));
    table(detail,[['Date (UTC)'],['Soft warnings','numeric'],['Hard stops','numeric']],
      limits.days.map(d=>[d.date,number(d.soft),number(d.hard)]),'Dated budget events within the selected period');
    parent.append(detail);
  }
  parent.append(el('p','Each dated warning or stop counts once. Grant records can recover earlier stops. Alerts cleared between observations can be missed.','panel-note'));
}

function reviewPanel(parent,scope) {
  heading(parent,'Review time by model');
  const rows=array(scope.reviews);
  if(!rows.length){parent.append(el('p','No paired workflow review attempts were recorded in this period.','empty'));return;}
  const labels=[['Stage'],['Observed model'],['Attempts','numeric'],['Median','numeric'],['p90','numeric'],['Approved','numeric'],['Revise','numeric'],['Other / unknown','numeric']];
  table(parent,labels,rows.map(row=>{
    const approved=valid(row.approve)&&valid(row.approveWithNotes)?row.approve+row.approveWithNotes:null;
    const other=valid(row.samples)&&valid(approved)&&valid(row.revise)?Math.max(0,row.samples-approved-row.revise):null;
    return [pretty(row.stage),row.model||'Unknown',number(row.samples),preciseDuration(row.p50Seconds),
      preciseDuration(row.p90Seconds),number(approved),number(row.revise),number(other)];
  }),'Observed workflow review durations and verdicts');
  parent.append(el('p','Attempts are paired native review events. Approved includes approvals with notes. Other covers failed, skipped or unrecorded verdicts.','panel-note'));
}
function modelPanel(parent,scope) {
  heading(parent,'Observed model sessions');
  const rows=array(scope.models);
  if(!rows.length){parent.append(el('p','No attributed model-session starts in this period.','empty'));return;}
  table(parent,[['Stage'],['Model'],['Sessions','numeric']],rows.map(row=>[pretty(row.stage),row.model??'Unspecified',number(row.sessions)]),'Observed model-session starts by stage');
  parent.append(el('p','Session starts supply the model and stage shown here.','panel-note'));
}
function previewCount(rows,total) {
  return valid(total?.observed)&&total.observed>rows.length?number(rows.length)+' of '+number(total.observed):number(rows.length);
}
function coveragePanel(parent,scope,report) {
  const heartbeat=report.reporter||{};
  const health=el('p');health.append(el('b',heartbeat.name||'Reporting agent'));
  const signal=[heartbeat.health,valid(report.cadenceSeconds)?'every '+duration(report.cadenceSeconds):null,
    heartbeat.lastSuccessfulAt?'last success '+stamp(heartbeat.lastSuccessfulAt)+' UTC':null,
    heartbeat.nextRunAt?'next '+stamp(heartbeat.nextRunAt)+' UTC':null].filter(Boolean);
  if(signal.length)health.append(document.createTextNode(' · '+signal.join(' · ')));
  parent.append(health);
  const c=scope.coverage??{};
  const p=el('p');p.append(el('b',pct(c.percent)+' attributed'),document.createTextNode(' · '+duration(c.attributedSeconds)+' assigned to a stage · '+duration(c.unknownSeconds)+' unknown.'));
  parent.append(p,el('p',number(c.cards)+' measured cards · '+number(scope.inventory)+' cards in the current inventory.','method'));
  for(const source of array(report.sources)){
    if(typeof source.name!=='string') continue;
    const line=el('p',null,'method');line.append(el('b',source.name),document.createTextNode(' · '+[source.status,source.detail].filter(v=>typeof v==='string'&&v).join(' · ')));parent.append(line);
  }
  const reasons=array(c.unknownReasons);
  if (reasons.length) {
    const details=el('details');details.id='unknown-reasons';
    details.append(el('summary','Unattributed time by cause'));
    table(details,[['Cause'],['Card time','numeric'],['Share','numeric'],['Cards','numeric']],reasons.map(row=>[
      row.label||pretty(row.key),duration(row.seconds),
      valid(row.seconds)&&valid(c.unknownSeconds)&&c.unknownSeconds>0?pct(100*row.seconds/c.unknownSeconds):'—',number(row.cards)
    ]),'Recorded causes of unattributed card time');
    const cards=array(c.largestUnknownCards);
    if (cards.length) {
      details.append(el('h3','Cards with the most unattributed time','detail-heading'));
      table(details,[['Card'],['Observed cause'],['Card time','numeric']],cards.map(row=>[
        anchor(row.id,report.projectId),pretty(row.reason),duration(row.seconds)
      ]),'Largest sources of unattributed card time');
    }
    parent.append(details);
  }
  const holds=array(c.holdObservations);
  if (holds.length) {
    const details=el('details');details.id='hold-observations';
    details.append(el('summary','Repeated hold observations ('+previewCount(holds,scope.previewCounts?.holdObservations)+')'));
    table(details,[['Card'],['Observed hold'],['Samples','numeric'],['Observed span','numeric']],holds.map(row=>[
      anchor(row.id,report.projectId),pretty(row.reason),number(row.samples),duration(row.observedSpanSeconds)
    ]),'Hold spans between consecutive observations');
    details.append(el('p','Each span runs from the first to the latest consecutive observation of the same hold.','panel-note'));
    parent.append(details);
  }
  const hist=array(scope.history);
  if(hist.length){
    const detail=el('details');
    detail.append(el('summary','Queue snapshots ('+previewCount(hist,scope.previewCounts?.history)+')'));
    table(detail,[['Sample UTC'],['In progress','numeric'],['Queued','numeric'],['Blocked','numeric'],['Review','numeric']],
      [...hist].reverse().map(v=>[stamp(v.at),number(v.wip),number(v.queued),number(v.blocked),number(v.inReview)]),'Recent reporting-agent queue snapshots');
    parent.append(detail);
  }
}

function start() {
  // Remove only the original report from any cache, even when the session has ended.
  clearLegacyReport(location.href).catch(() => {});
  const ui=id=>document.getElementById(id);
  const search=new URLSearchParams(location.search);
  let currentScope=search.get('scope')||'project';
  let currentPeriod=search.get('period')==='day'?'day':'week';
  let report,links={},linksSample=null,lastFailure='',busy=false,sessionVersion=0,admissionVersion=0;
  let comparison,comparisonVersion=0;
  let requestedSection=['#project-scheduling','#ci-comparison','#bottleneck-summary','#bottlenecks','#production','#release-queue','#cutouts','#programme','#availability','#publisher','#card-limits'].includes(location.hash)?location.hash.slice(1):null;
  const notice=msg=>{const box=ui('notice');box.className=msg?'notice':'';box.textContent=msg;};
  async function checkAdmission(projectId,token) {
    const version=++admissionVersion;
    let state;
    try {state=await fetchProjectAdmission(projectId,token,AbortSignal.timeout(6000));} catch {}
    if (version!==admissionVersion || report?.projectId!==projectId) return;
    ui('admission-label').textContent=admissionLabel(state);
    ui('admission-label').classList.toggle('finding-stale',Boolean(state?.enginePaused || state?.globalPause));
    ui('admission-time').textContent=state?'Executor checked '+stamp(state.checkedAt)+' UTC':'Live executor check unavailable';
  }
  async function checkComparison(token) {
    const author=links?.ciComparisonAuthor, projectId=report?.projectId, card=report?.reporter?.cardId;
    if (!shortLabel(author) || !shortLabel(projectId) || !cardId(card)) return;
    const version=++comparisonVersion;
    let value=null;
    try {value=await fetchCiComparison(projectId,card,author,token,AbortSignal.timeout(6000));} catch {}
    if (version!==comparisonVersion || report?.projectId!==projectId || report?.reporter?.cardId!==card || links?.ciComparisonAuthor!==author) return;
    comparison=value;comparisonPanel(ui('ci-comparison'),comparison,report,links);
    if (requestedSection==='ci-comparison') {
      requestedSection=null;
      requestAnimationFrame(()=>ui('ci-comparison').scrollIntoView({block:'start'}));
    }
  }
  function clearAdmission() {
    admissionVersion++;
    comparisonVersion++;comparison=undefined;
    ui('ci-comparison').replaceChildren();ui('ci-comparison').hidden=true;
    ui('admission-label').textContent='Checking scheduling…';
    ui('admission-label').classList.remove('finding-stale');
    ui('admission-time').textContent='';
  }
  function render(){
    if(!report)return;
    const available=periods(report);
    if(!available[currentPeriod])currentPeriod='week';
    const period=available[currentPeriod];
    if(!Object.hasOwn(period.scopes,currentScope))currentScope='project';
    const scope=period.scopes[currentScope];
    const query=new URLSearchParams(location.search);query.set('scope',currentScope);query.set('period',currentPeriod);
    history.replaceState(null,'',location.pathname+'?'+query.toString());
    const now=Date.now();
    const stale=now-Date.parse(report.generatedAt)>Math.max(900,3*(valid(report.cadenceSeconds)?report.cadenceSeconds:300))*1000;
    notice(lastFailure||(stale?'The latest reporting-agent sample is older than its expected cadence. The report below is the last available sample.':''));
    ui('dashboard').hidden=false;ui('signed-out').hidden=true;
    ui('subtitle').textContent=(scope.label||pretty(currentScope))+' · '+stamp(period.windowStart,dayFormat)+' – '+stamp(report.generatedAt,dayFormat)+' · Updated '+stamp(report.generatedAt)+' UTC';
    ui('footer-time').textContent='Sampled '+stamp(report.generatedAt)+' UTC';
    ui('admission-sample').textContent='Last report '+stamp(report.generatedAt)+' UTC · '+(scope.label||pretty(currentScope))+' had '+number(scope.queued)+' queued and '+number(scope.blocked)+' blocked.';
    const link=ui('report-link');
    link.hidden=!cardId(report.reporter?.cardId);
    if(!link.hidden)link.href=cardHref(report.reporter.cardId,report.projectId);
    const scopeRow=ui('scopes');scopeRow.replaceChildren();
    for(const [key,details] of Object.entries(period.scopes)){
      const label=key==='project'?'Project':(details.label||pretty(key));
      const button=el('button',label);button.type='button';button.setAttribute('aria-pressed',String(key===currentScope));
      button.addEventListener('click',()=>{currentScope=key;render();[...scopeRow.children].find(b=>b.getAttribute('aria-pressed')==='true')?.focus();});
      scopeRow.append(button);
    }
    const select=ui('period');select.replaceChildren();
    for(const [key,v] of Object.entries(available)){
      const opt=el('option',v.label);opt.value=key;opt.selected=currentPeriod===key;select.append(opt);
    }
    bottleneckSummary(ui('bottleneck-summary'),scope,report,currentScope,period,links,stale);
    availabilityPanel(ui('availability'),report,links);
    programmePanel(ui('programme'),scope,report);
    comparisonPanel(ui('ci-comparison'),comparison,report,links);
    releaseQueuePanel(ui('release-queue'),report,currentScope,links);
    publisherPanel(ui('publisher'),report,currentScope,links);
    deploymentPanel(ui('production'),report,currentScope,links);
    cutoutPanel(ui('cutouts'),report,currentScope);
    const cards=ui('summary');cards.replaceChildren();
    summary(cards,number(scope.completed),'Completed',number(scope.started)+' started in period');
    summary(cards,number(scope.wip),'Work in progress',number(scope.inReview)+' in review at the sample');
    summary(cards,number(scope.blocked),'Blocked at the sample',number(scope.queued)+' queued at the sample');
    summary(cards,duration(scope.cycleP50Seconds),'Median cycle time',duration(scope.leadP50Seconds)+' median lead time');
    ui('timing-note').textContent=period.label+' · UTC';
    ui('block-note').textContent='Report sampled '+stamp(report.generatedAt)+' UTC';
    for(const [id,fn] of Object.entries({diagnostics:diagnosticsPanel,'limit-panel':cardLimitsPanel,'phase-panel':phasePanel,'flow-panel':flowPanel,blockers:blockersPanel,quality:qualityPanel,models:modelPanel,reviews:reviewPanel,coverage:coveragePanel})){
      const panel=ui(id);panel.replaceChildren();fn(panel,scope,report,links);
    }
    if (requestedSection && !ui(requestedSection).hidden) {
      const target=ui(requestedSection);requestedSection=null;
      requestAnimationFrame(()=>target.scrollIntoView({block:'start'}));
    }
  }
  async function refresh(){
    if(busy)return;
    busy=true;const button=ui('refresh');button.disabled=true;button.textContent='Refreshing…';
    const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),15000);
    const session=sessionVersion;
    // Fusion 0.77's first-party board uses this same-origin session.
    let token;
    try{token=localStorage.getItem('fn.authToken');}catch{}
    try{
      const response=await fetchReport(token,abort.signal);
      if(session!==sessionVersion)return;
      if(response.status===401||response.status===403){
        linksSample=null;report=undefined;clearAdmission();ui('dashboard').hidden=true;ui('signed-out').hidden=false;ui('report-link').hidden=true;
        ui('subtitle').textContent='This report uses your Fusion sign-in.';ui('footer-time').textContent='';notice('');return;
      }
      if(!response.ok)throw Error('The reporting document could not be loaded (HTTP '+response.status+').');
      const next=readDocument(await response.json());
      if(session!==sessionVersion)return;
      if(next.projectId!==report?.projectId || next.reporter?.cardId!==report?.reporter?.cardId)clearAdmission();
      report=next;lastFailure='';render();
      const sample=report.generatedAt;
      if (sample!==linksSample) {
        linksSample=sample;
        fetchInstallationLinks(location.href).then(value=>{
          if (linksSample===sample && session===sessionVersion && report && value && typeof value==='object' &&
              !Array.isArray(value) && JSON.stringify(value)!==JSON.stringify(links)) {
            const changedAuthor=links?.ciComparisonAuthor!==value?.ciComparisonAuthor;
            links=value;
            if (changedAuthor) {comparisonVersion++;comparison=undefined;checkComparison(token);}
            render();
          }
        }).catch(()=>{if (linksSample===sample && session===sessionVersion) linksSample=null;});
      }
    }catch(error){
      if(session!==sessionVersion)return;
      lastFailure=error?.name==='AbortError'?'The report request timed out.':error.message || 'The report request failed.';
      if(report){lastFailure+=' Showing the last loaded sample.';render();}
      else {ui('subtitle').textContent='Awaiting a report from the development reporting agent.';notice(lastFailure);}
    }finally{
      clearTimeout(timer);busy=false;button.disabled=false;button.textContent='Refresh';
      if(session!==sessionVersion)refresh();
      else if(report){checkAdmission(report.projectId,token);checkComparison(token);}
    }
  }
  ui('refresh').addEventListener('click',refresh);
  ui('period').addEventListener('change',()=>{currentPeriod=ui('period').value;render();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.addEventListener('storage',e=>{
    if(e.key!=='fn.authToken' && e.key!==null)return;
    sessionVersion++;linksSample=null;report=undefined;clearAdmission();ui('dashboard').hidden=true;ui('report-link').hidden=true;
    ui('subtitle').textContent='Checking your Fusion session…';ui('footer-time').textContent='';notice('');refresh();
  });
  setInterval(()=>{if(!document.hidden)refresh();},60000);
  refresh();
}
if(typeof document!=='undefined')start();
