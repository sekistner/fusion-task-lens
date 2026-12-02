import test from 'node:test';
import assert from 'node:assert/strict';
import { cardHref, duration, periods, readDocument } from './development/dashboard.mjs';

const generatedAt='2026-04-08T10:00:00Z', windowStart='2026-04-01T10:00:00Z';
const scopes={project:{wip:3}};
const sample={schema:'development-kpis/v1',generatedAt,windowStart,scopes};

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
