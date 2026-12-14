import test from 'node:test';
import assert from 'node:assert/strict';
import {layerParams,layerCaption} from '../web/image-layers.js';

test('edge enhancement is an explicit intensity X view and keeps existing derivative directions',()=>{
  assert.deepEqual(layerParams('intensity:1:x:edge'),{source:'intensity',order:'1',direction:'x',mode:'edge'});
  assert.deepEqual(layerParams('height:2:xy'),{source:'height',order:'2',direction:'xy',mode:'derivative'});
  assert.throws(()=>layerParams('height:1:x:edge'));
  const text=layerCaption({mode:'edge',range:[10,200],unit:'强度单位/mm'});
  assert.match(text,/黑底亮边/);assert.match(text,/非自动分割/);assert.doesNotMatch(text,/蓝负/);
});
