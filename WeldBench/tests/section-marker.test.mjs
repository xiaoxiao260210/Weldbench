import test from 'node:test';
import assert from 'node:assert/strict';
import {SectionMarker,profileSegments,sampledProfile,clampSectionRow} from '../web/section-marker.js';
import {RoiEditor,sectionRowAt} from '../web/roi-editor.js';

test('section selection follows image coordinates at high zoom and rejects margins',()=>{
  const view={x:-200,y:-14000,scale:32},shape=[1400,512];
  assert.equal(sectionRowAt({x:400,y:14800},view,shape),900);
  assert.equal(sectionRowAt({x:-201,y:0},view,shape),null);
  assert.equal(clampSectionRow(999,600),599);assert.equal(clampSectionRow(null,600),null);
});
test('profile locator uses measured heights and never bridges missing samples',()=>{
  const points=profileSegments([0,1,null,2,3],10,.1,.08,4),expected=[0,.8,0,.4,.8,1,1.2,.8,2,1.6,.8,3];
  assert.equal(points.length,expected.length);points.forEach((value,i)=>assert.ok(Math.abs(value-expected[i])<1e-10));
  const surface={rows:[2,2,2,4],positions:[0,2,10,2,2,11,6,2,13,0,4,20]};
  assert.deepEqual(sampledProfile(surface,8,2,1,2),[10,11,null,13]);
});
test('marker has visible screen width and updates geometry instead of a fixed height plane',()=>{
  const marker=new SectionMarker();marker.resize(400,300);marker.setPositions([0,0,12,1,0,13]);
  assert.equal(marker.visible,true);assert.equal(marker.material.depthTest,false);assert.equal(marker.material.linewidth,3);
  assert.equal(marker.geometry.attributes.instanceStart.getZ(0),12);assert.equal(marker.geometry.attributes.instanceEnd.getZ(0),13);
  marker.geometry.dispose();marker.material.dispose();
});
test('clicking a ROI boundary selects a section without editing ROI; panning does not select',()=>{
  const changes=[],rows=[],canvas={hasPointerCapture:()=>false};
  const fake={data:{shape:[101,200]},view:{x:0,y:0,scale:2},mode:'roi',canvas,point:e=>({x:e.clientX,y:e.clientY}),
    getROI:()=>({half:3,inner:5,outer:10}),onChange:r=>changes.push(r),onRow:r=>rows.push(r),draw:()=>{},
    gesture:{pointerId:1,point:{x:100,y:100},view:{x:0,y:0,scale:2},boundary:{key:'half',side:1}}};
  fake.move=e=>RoiEditor.prototype.move.call(fake,e);
  RoiEditor.prototype.finish.call(fake,{pointerId:1,clientX:100,clientY:100});
  assert.deepEqual(changes,[]);assert.deepEqual(rows,[50]);
  fake.gesture={pointerId:1,point:{x:100,y:100},view:{x:0,y:0,scale:2},boundary:null};
  RoiEditor.prototype.finish.call(fake,{pointerId:1,clientX:120,clientY:130});
  assert.deepEqual(rows,[50]);assert.deepEqual(fake.view,{x:20,y:30,scale:2});
});
