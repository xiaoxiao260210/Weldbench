import test from 'node:test';
import assert from 'node:assert/strict';
import {heightRange,heightColor,createHeightSurface} from '../web/height-color.js';
import {texturedSection,rowFromTextureUV} from '../web/surface-texture.js';

test('height limits use both surfaces, include zero/negative heights, and exclude missing values',()=>{
  assert.deepEqual(heightRange({positions:[0,0,-4,1,0,null]},{positions:[0,0,0,1,0,8,2,0,NaN]}),[-4,8]);
  assert.equal(heightRange({positions:[0,0,null]}),null);
  const range=[-4,8];
  assert.notDeepEqual(heightColor(-4,range),heightColor(8,range));
  assert.deepEqual(heightColor(-9,range),heightColor(-4,range));
  assert.ok(heightColor(5,[5,5]).toArray().every(Number.isFinite));
});
test('height surface colors physical Z before camera recentering, without editing data',()=>{
  const surface={positions:[0,0,10,1,0,12,0,1,10,1,1,14],rows:[0,0,1,1]},before=structuredClone(surface);
  const mesh=createHeightSurface(surface,[2,2],[1,1],1,1,(x,y,z)=>[x,z-100,-y],[10,14]);
  const colors=mesh.geometry.attributes.color;
  assert.deepEqual(Array.from(colors.array.slice(0,3)),Array.from(colors.array.slice(6,9)));
  assert.ok(Math.abs(colors.getX(1)-heightColor(12,[10,14]).r)<1e-6);
  assert.equal(mesh.geometry.attributes.position.getY(0),-90);assert.equal(mesh.material.map,null);
  assert.equal(mesh.material.vertexColors,true);assert.deepEqual(surface,before);
  assert.equal(rowFromTextureUV({x:mesh.geometry.attributes.uv.getX(2)},[2,2]),1);
  for(let i=1,p=texturedSection(mesh,.5,1);i<p.length;i+=3)assert.equal(p[i],.5);
  mesh.geometry.dispose();mesh.material.dispose();
});
test('missing height corners remain holes in pseudocolor, rather than filled geometry',()=>{
  const surface={positions:[0,0,1,1,0,2,0,1,3],rows:[0,0,1]};
  assert.throws(()=>createHeightSurface(surface,[2,2],[1,1],1,1,(...p)=>p,[1,3]),/有效高度不足/);
});
