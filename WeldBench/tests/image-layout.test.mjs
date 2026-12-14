import test from 'node:test';
import assert from 'node:assert/strict';
import {drawVerticalImage,rowFromImagePoint} from '../web/image-layout.js';

test('vertical image swaps display axes while preserving transverse left and right',()=>{
  const calls=[];const ctx=Object.fromEntries(['save','restore','translate','transform','drawImage'].map(k=>[k,(...args)=>calls.push([k,...args])]));
  const image={width:1800,height:512};drawVerticalImage(ctx,image,10,20,128,450);
  assert.deepEqual(calls,[['save'],['translate',10,20],['transform',0,1,1,0,0,0],['drawImage',image,0,0,450,128],['restore']]);
});
test('vertical image selection follows Y and rejects letterbox margins',()=>{
  const bounds={x:40,y:10,w:120,h:400};
  assert.equal(rowFromImagePoint(50,10,bounds,801),0);
  assert.equal(rowFromImagePoint(50,210,bounds,801),400);
  assert.equal(rowFromImagePoint(140,210,bounds,801),400);
  assert.equal(rowFromImagePoint(50,410,bounds,801),800);
  assert.equal(rowFromImagePoint(39,210,bounds,801),null);
  assert.equal(rowFromImagePoint(80,9,bounds,801),null);
});
