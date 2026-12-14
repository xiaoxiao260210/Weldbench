import test from 'node:test';
import assert from 'node:assert/strict';
import {correctionAt,effectiveRoot,rootControls,moveRoot} from '../web/monitor-regions.js';
import {RoiEditor,hitBoundary} from '../web/roi-editor.js';

const data={shape:[101,200],scales:[.1],roots:[[50,0],[70,100]],height:101};
const roi={half:2,inner:4,outer:6,rootStart:0,first:0,last:100,rootCorrections:[]};
test('correction keeps original curvature, physical units and covered rows',()=>{
  const r={...roi,rootCorrections:[[0,0],[50,2],[100,0]]};
  assert.equal(effectiveRoot(data,r,50),80);assert.equal(effectiveRoot(data,r,25),65);
  assert.equal(effectiveRoot(data,r,-1),null);assert.equal(correctionAt(r.rootCorrections,200),0);
  assert.equal(hitBoundary({x:220,y:150},{x:100,y:50,scale:2},data,r).key,'half');
});
test('local controls and whole translation never mutate source or another draft',()=>{
  const controls=rootControls(data,roi),index=4,changed=moveRoot(data,roi,index,1);
  assert.equal(changed.rootCorrections[index][1],1);
  assert.ok(changed.rootCorrections.every((p,i)=>p[1]===(i===index?1:0)));
  const whole=moveRoot(data,changed,index,2,true);
  assert.ok(whole.rootCorrections.every((p,i)=>p[1]===(i===index?3:2)));
  assert.deepEqual(roi.rootCorrections,[]);assert.deepEqual(data.roots,[[50,0],[70,100]]);
  assert.ok(moveRoot(data,roi,index,999).rootCorrections[index][1]<=20);
  assert.equal(controls[0][0],0);assert.equal(controls.at(-1)[0],100);
});
test('normal ROI mode cannot select a root control; explicit root mode can',()=>{
  const fake={mode:'roi',getROI:()=>roi,data,view:{x:100,y:50,scale:2}};
  const point={x:220,y:150};assert.equal(RoiEditor.prototype.hit.call(fake,point),null);
  fake.mode='root';assert.equal(RoiEditor.prototype.hit.call(fake,point).key,'root');
});
