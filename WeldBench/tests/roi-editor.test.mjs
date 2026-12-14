import test from 'node:test';
import assert from 'node:assert/strict';
import {rootAt,screenToImage,zoomAt,moveBoundary,hitBoundary,RoiEditor} from '../web/roi-editor.js';

test('zoom stays anchored at the cursor and never changes image coordinates',()=>{
  const view={x:20,y:-10,scale:2},point={x:160,y:250},before=screenToImage(point,view);
  const after=screenToImage(point,zoomAt(view,point,1.6,.2,20));assert.deepEqual(after,before);
  assert.equal(zoomAt(view,point,100,.2,20).scale,20);
});
test('curved-root hit testing uses physical spacing and display zoom',()=>{
  const data={shape:[101,200],scales:[.1],roots:[[50,0],[70,100]]},roi={half:2,inner:4,outer:6,rootStart:0};
  const view={x:100,y:50,scale:2};
  assert.deepEqual(hitBoundary({x:180,y:150},view,data,roi),{key:'half',side:-1,distance:0});
  assert.equal(hitBoundary({x:340,y:150},view,data,roi).key,'outer');
  assert.equal(hitBoundary({x:340,y:150},view,{...data,shape:[101,100]},roi).key,'outer'); // visible off-image handles remain editable
  assert.equal(hitBoundary({x:220,y:150},view,data,roi),null); // root line itself is not editable
  assert.equal(rootAt(data.roots,-1),null);assert.equal(rootAt(data.roots,101),null);
});
test('dragging cannot cross adjacent ROI borders or invert left/right spacing',()=>{
  const roi={half:3,inner:5,outer:10,rootStart:0};
  for(const key of ['half','inner','outer'])for(const value of [-100,0,3,5,9.99,20,100]){
    const r=moveBoundary(roi,key,value);assert.ok(r.half>0&&r.half<r.inner&&r.inner<r.outer&&r.outer<=40);
    for(const other of ['half','inner','outer'].filter(k=>k!==key))assert.equal(r[other],roi[other]);
  }
  assert.equal(moveBoundary(roi,'half',2.74).half,2.7);
  assert.equal(moveBoundary(roi,'outer',50).outer,40);
});

test('cancelling a boundary gesture restores values, view and pointer capture',()=>{
  const calls=[];const original={half:3,inner:5,outer:10};
  const fake={gesture:{pointerId:7,roi:original,view:{x:10,y:20,scale:2},boundary:{key:'half'}},hover:{key:'half'},
    canvas:{hasPointerCapture:()=>true,releasePointerCapture:id=>calls.push(id)},onChange:roi=>calls.push(roi),draw:()=>{}};
  RoiEditor.prototype.cancel.call(fake);assert.deepEqual(calls,[original,7]);assert.deepEqual(fake.view,{x:10,y:20,scale:2});assert.equal(fake.gesture,null);
});
