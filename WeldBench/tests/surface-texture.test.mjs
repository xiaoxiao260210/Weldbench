import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {textureUV,rowFromTextureUV,surfaceTopology,createTexturedSurface,texturedSection,replaceSurfaceImage} from '../web/surface-texture.js';
import {CloudView} from '../web/scene.js';

const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
function grid(h,w,step=1){
  const positions=[],rows=[];
  for(let r=0;r<h;r+=step)for(let c=0;c<w;c+=step){positions.push(c,r,r+c);rows.push(r);}
  return {positions,rows};
}
test('transposed non-square image keeps native left/right and scan-row orientation',()=>{
  const [u0,v0]=textureUV(0,0,[3,2]),[u1,v1]=textureUV(2,1,[3,2]);
  close(u0,1/6);close(v0,.75);close(u1,5/6);close(v1,.25);
  assert.equal(rowFromTextureUV({x:u0},[3,2]),0);assert.equal(rowFromTextureUV({x:u1},[3,2]),2);
});
test('mesh topology respects sampling and leaves cells with missing height corners empty',()=>{
  const full=grid(5,5,2),topology=surfaceTopology(full,[5,5],[1,1],2,2);
  assert.equal(topology.indices.length,24);
  const missing={positions:[...full.positions],rows:[...full.rows]};missing.positions.splice(4*3,3);missing.rows.splice(4,1);
  assert.equal(surfaceTopology(missing,[5,5],[1,1],2,2).indices.length,0);
  assert.equal(full.positions.length,27); // topology never edits source points
});
test('surface uses the corresponding image without changing geometry or measurement values',()=>{
  const surface=grid(3,2),before=[...surface.positions],image={width:3,height:2};
  const mesh=createTexturedSurface(surface,[3,2],[1,1],1,1,image,(x,y,z)=>[x,y,z]);
  assert.equal(mesh.material.map.image,image);assert.equal(mesh.material.map.flipY,true);
  assert.equal(mesh.material.map.colorSpace,THREE.SRGBColorSpace);assert.equal(mesh.material.toneMapped,false);
  assert.deepEqual(surface.positions,before);assert.equal(mesh.geometry.index.count,12);
  assert.throws(()=>createTexturedSurface(surface,[3,2],[1,1],1,1,{width:2,height:3},(x,y,z)=>[x,y,z]),/尺寸/);
  mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();
});
test('section marker intersects the textured triangles at the exact selected scan plane',()=>{
  const surface={positions:[0,0,0,1,0,0,0,1,1,1,1,2],rows:[0,0,1,1]};
  const mesh=createTexturedSurface(surface,[2,2],[1,1],1,1,{width:2,height:2},(x,y,z)=>[x,y,z]);
  const points=texturedSection(mesh,.5,1);assert.equal(points.length,12);
  for(let i=1;i<points.length;i+=3)close(points[i],.5);
  close(Math.min(...points.filter((_,i)=>i%3===0)),0);close(Math.max(...points.filter((_,i)=>i%3===0)),1);
  assert.deepEqual(texturedSection(mesh,3,1),[]);
  mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();
});

test('switching derivative layers reuses geometry, UVs and texture while preserving alpha support',()=>{
  const surface=grid(3,2),original={width:3,height:2},first={width:3,height:2},second={width:3,height:2};
  const mesh=createTexturedSurface(surface,[3,2],[1,1],1,1,original,(...p)=>p);
  const geometry=mesh.geometry,uv=[...geometry.attributes.uv.array],positions=[...geometry.attributes.position.array],map=mesh.material.map;
  for(const image of [first,second,original]){
    const version=map.version;replaceSurfaceImage(mesh,image,[3,2]);
    assert.equal(map.image,image);assert.equal(mesh.material.map,map);assert.ok(map.version>version);
    assert.equal(mesh.geometry,geometry);assert.deepEqual([...geometry.attributes.uv.array],uv);assert.deepEqual([...geometry.attributes.position.array],positions);
    assert.equal(map.flipY,true);assert.equal(mesh.material.alphaTest,.05);
  }
  const version=map.version;replaceSurfaceImage(mesh,original,[3,2]);assert.equal(map.version,version);
  assert.throws(()=>replaceSurfaceImage(mesh,{width:2,height:3},[3,2]),/尺寸/);assert.equal(map.image,original);
  geometry.dispose();map.dispose();mesh.material.dispose();
});

test('review swaps the matched pair atomically and rejects unregistered original dimensions',()=>{
  const surface=grid(3,2),original={width:3,height:2},make=()=>createTexturedSurface(surface,[3,2],[1,1],1,1,original,(...p)=>p);
  const reference=make(),current=make(),view={data:{shape:[3,2]},host:{dataset:{}},referenceTexture:reference,currentTexture:current};
  const pair={reference:{width:3,height:2},current:{width:3,height:2}};
  CloudView.prototype.setTextureImages.call(view,pair,'height:2:xy');
  assert.equal(reference.material.map.image,pair.reference);assert.equal(current.material.map.image,pair.current);assert.equal(view.host.dataset.textureLayer,'height:2:xy');
  assert.throws(()=>CloudView.prototype.setTextureImages.call(view,{reference:original,current:{width:5,height:2}},'bad'),/尺寸/);
  assert.equal(reference.material.map.image,pair.reference);assert.equal(current.material.map.image,pair.current);assert.equal(view.host.dataset.textureLayer,'height:2:xy');
  for(const mesh of [reference,current]){mesh.geometry.dispose();mesh.material.map.dispose();mesh.material.dispose();}
});
