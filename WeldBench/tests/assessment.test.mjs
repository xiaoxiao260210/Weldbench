import test from 'node:test';
import assert from 'node:assert/strict';
import {groupsFor,selectGroups} from '../web/assessment.js';
const result=(seam,run,state,weld,left=1)=>({seam,run,state,metrics:{weld:{p95:weld},left:{p95:left}}});
const batch={snapshot:['a','b','c','d'].map(id=>({id,label:'Job '+id,status:'confirmed'})),results:[
 result('a','1','within',.2,.5),result('a','2','within',.3,.6),
 result('b','1','review',.01),result('b','2','within',.01),
 result('c','1','suspect',2,1),result('c','2','suspect',4,2),
 result('d','1','within',.1)]};
test('stable requires all selected records, at least two, with no unresolved records',()=>{
 const g=groupsFor(batch,2);assert.deepEqual(selectGroups(g,{state:'stable'}).map(x=>x.s.id),['a']);
 assert.equal(g.find(x=>x.s.id==='b').spread,null);
 assert.equal(groupsFor(batch,1).some(x=>x.stable),false);
});
test('deviation, region and spread sorting preserve unknowns last',()=>{
 const g=groupsFor(batch,2);assert.equal(selectGroups(g)[0].s.id,'c');
 assert.equal(selectGroups(g,{sort:'spread-low'}).at(-1).spread,null);
 assert.equal(selectGroups(groupsFor(batch,2,'left'))[0].max,2);
 assert.equal(selectGroups(g,{query:'JOB C',state:'suspect'})[0].spread,2);
 assert.equal(selectGroups(g,{state:'error'}).length,0);
});
