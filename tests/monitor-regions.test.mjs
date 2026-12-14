import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRegion,moveRange,rowActive,rangeFromBoundary} from '../web/monitor-regions.js';
import {hitRange} from '../web/roi-editor.js';

const roi={half:2,inner:4,outer:7,first:110,last:180,rootStart:100};
test('legacy monitoring can retain segment gaps with explicit historical mode',()=>{
  const historical={...roi,rangeMode:'segments'};
  const segments=[{start:120,end:140},{start:160,end:170}];
  assert.equal(rowActive(10,historical,segments),false);assert.equal(rowActive(20,historical,segments),true);
  assert.equal(rowActive(50,historical,segments),false);assert.equal(rowActive(81,historical,segments),false);
  assert.equal(classifyRegion(25,50,50,roi,.1,segments),'weld');
  assert.equal(classifyRegion(25,0,50,roi,.1,segments),'left');
  assert.equal(classifyRegion(25,100,50,roi,.1,segments),'right');
  assert.equal(classifyRegion(25,80,50,roi,.1,segments),'outside');
  assert.equal(classifyRegion(25,50,null,roi,.1,segments),'outside');
});
test('current monitoring is continuous between inclusive endpoints despite XML gaps',()=>{
  const segments=[{start:120,end:140},{start:160,end:170}];
  for(let row=10;row<=80;row++)assert.equal(rowActive(row,roi,segments),true);
  assert.equal(rowActive(9,roi,segments),false);assert.equal(rowActive(81,roi,segments),false);
  assert.equal(classifyRegion(50,50,50,roi,.1,segments),'weld');
});
test('reuse one boundary without changing the other unless their order would invert',()=>{
  const current={...roi,first:147,last:598};
  assert.deepEqual(rangeFromBoundary(current,{start:177,end:550},'first'),{...current,first:177});
  assert.deepEqual(rangeFromBoundary(current,{start:177,end:550},'last'),{...current,last:550});
  assert.deepEqual(rangeFromBoundary(current,{start:706,end:880},'first'),{...current,first:706,last:880});
  assert.deepEqual(rangeFromBoundary({...current,first:400},{start:21,end:176},'last'),{...current,first:21,last:176});
});
test('range dragging preserves ordering and configuration bounds',()=>{
  assert.equal(moveRange(roi,'first',200,250).first,180);
  assert.equal(moveRange(roi,'last',50,250).last,110);
  assert.equal(moveRange(roi,'first',-100,250).first,0);
  assert.equal(moveRange(roi,'last',999,250).last,249);
  assert.equal(moveRange(roi,'first',123.6,250).first,124);
});
test('range handles use display coordinates and expose off-image limits without changing them',()=>{
  const view={x:20,y:30,scale:2},data={shape:[60,100]};
  assert.equal(hitRange({x:120,y:50},view,data,roi).key,'first');
  assert.equal(hitRange({x:120,y:148},view,data,roi).key,'last');
  assert.equal(hitRange({x:0,y:50},view,data,roi),null);
  assert.equal(roi.last,180);
});
