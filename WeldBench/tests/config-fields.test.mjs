import test from 'node:test';
import assert from 'node:assert/strict';
import {fieldDefinitions,fieldProvenance} from '../web/config-fields.js';

test('file metadata has no editable field and import assumptions stay in their own group',()=>{
  const group=Object.fromEntries(fieldDefinitions.map(([key,,,group])=>[key,group]));
  assert.equal(group.first,'crop');assert.equal(group.half,'roi');assert.equal(group.align,'rules');
  assert.equal(group.threshold,'rules');assert.equal(group.rootStart,'import');assert.equal(group.offset,'import');
  for(const key of ['scales','xmlShape','roots','segments','files'])assert.equal(group[key],undefined);
});
test('origin labels distinguish XML derived ranges, software defaults and project overrides',()=>{
  const range=fieldDefinitions.find(d=>d[0]==='first'),threshold=fieldDefinitions.find(d=>d[0]==='threshold');
  assert.deepEqual(fieldProvenance(range,'21',{first:21}),{changed:false,text:'初始：21 · XML 分段推导',group:'crop'});
  assert.equal(fieldProvenance(range,'147',{first:21}).changed,true);
  assert.match(fieldProvenance(threshold,'1',{threshold:1}).text,/软件初始值，非源文件工艺标准/);
  assert.equal(fieldProvenance(range,'',null).changed,false);
  assert.equal(fieldProvenance(range,'',{first:0}).changed,true);
});
