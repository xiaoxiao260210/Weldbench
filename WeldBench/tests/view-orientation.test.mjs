import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {defaultViewDirection,comparisonViewDirection,scanToWorld,scanRowDelta,displayRatioMode,scanDisplayScale} from '../web/view-orientation.js';
import {createTexturedSurface,rowFromTextureUV} from '../web/surface-texture.js';
import {CloudView} from '../web/scene.js';
import {ReferenceView} from '../web/reference-view.js';

test('both default views preserve image left/right, scan start/end, and increasing physical Z',()=>{
  const project=(x,row,z,camera)=>new THREE.Vector3(...scanToWorld(x,row,z,[500,400],[.1,.1],20)).project(camera);
  for(const direction of [defaultViewDirection(),comparisonViewDirection()]){
    const camera=new THREE.PerspectiveCamera(40,1,.01,1000);camera.position.set(...direction.map(v=>v*100));camera.lookAt(0,0,0);camera.updateMatrixWorld();
    const start=project(20,0,20,camera),end=project(20,50,20,camera);
    assert.ok(start.y>end.y,'scan start must be higher on screen');
    const left=project(10,25,20,camera),right=project(30,25,20,camera);
    assert.ok(left.x<right.x,'image left/right must match the default 3D view');
    const low=project(20,25,18,camera),high=project(20,25,22,camera);
    assert.ok(high.y>low.y,'increasing physical Z must still project upward');
  }
});

test('image ratio normalizes only the scan display axis and reverses range dragging in original rows',()=>{
  const scales=[.053,.08,.0079];assert.equal(displayRatioMode(undefined),'image');assert.equal(displayRatioMode('physical'),'physical');
  const image=scanDisplayScale('image',scales),physical=scanDisplayScale('physical',scales);
  assert.equal(image,.053/.08);assert.equal(physical,1);
  // One row and one column have equal display length, while physical pitch stays anisotropic.
  assert.ok(Math.abs(.08*image-.053)<1e-12);
  for(const factor of [image,physical])assert.ok(Math.abs(scanRowDelta(40*.08*factor,.08,factor)-40)<1e-10);
  assert.deepEqual(scales,[.053,.08,.0079]);
});

test('both viewer switches transform the display root without editing geometry, UV, selection or input data',()=>{
  for(const Viewer of [ReferenceView,CloudView]){
    const data={shape:[4,3],scales:[.053,.08,.0079],surface:{heights:[[58,59]],zCenter:58},metrics:{p95:1.23}},before=structuredClone(data);
    const raw={positions:[],rows:[]};for(let r=0;r<4;r++)for(let c=0;c<3;c++){raw.positions.push(c*.053,r*.08,58);raw.rows.push(r);}
    const mesh=createTexturedSurface(raw,data.shape,data.scales,1,1,{width:4,height:3},(x,y,z)=>scanToWorld(x,y,z,data.shape,data.scales,58));
    const root=new THREE.Group();root.add(mesh);const geometry=mesh.geometry,position=[...geometry.attributes.position.array],uv=[...geometry.attributes.uv.array],texture=mesh.material.map;
    const camera=new THREE.PerspectiveCamera(40,1,.01,10000);camera.position.set(1,10,5);
    const controls={target:new THREE.Vector3(),update(){camera.lookAt(this.target);}};
    const view=Object.assign(Object.create(Viewer.prototype),{data,camera,controls,host:{dataset:{}},displayGroup:root,group:root,reference:mesh,current:mesh,points:mesh,ratioMode:'physical',scanScale:1,row:2,section:{row:2},displayMode:'texture',resize(){},resizeView(){},update(){}});
    for(const mode of ['image','physical','image']){
      const direction=camera.position.clone().sub(controls.target).normalize();
      view.setRatioMode(mode);assert.equal(root.scale.z,scanDisplayScale(mode,data.scales));assert.equal(root.scale.x,1);assert.equal(root.scale.y,1);
      assert.ok(camera.position.clone().sub(controls.target).normalize().distanceTo(direction)<1e-12);
      assert.deepEqual(data,before);assert.deepEqual([...geometry.attributes.position.array],position);assert.deepEqual([...geometry.attributes.uv.array],uv);assert.equal(mesh.material.map,texture);assert.equal(view.row,2);assert.equal(view.displayMode,'texture');
      // A ray aimed at the same raw row still returns the same image row in both modes.
      const target=new THREE.Vector3(...scanToWorld(.053,.08,58,data.shape,data.scales,58)).applyMatrix4(root.matrixWorld);
      const ray=new THREE.Raycaster(target.clone().add(new THREE.Vector3(0,10,0)),new THREE.Vector3(0,-1,0));
      const hit=ray.intersectObject(mesh,false)[0];assert.ok(hit);assert.equal(rowFromTextureUV(hit.uv,data.shape),1);
    }
    geometry.dispose();texture.dispose();mesh.material.dispose();
  }
});

test('ROI handles are hit-tested at transformed screen positions in either ratio mode',()=>{
  const camera=new THREE.PerspectiveCamera(40,400/700,.01,1000);camera.position.set(1,30,20);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const root=new THREE.Group(),handles=new THREE.Group(),handle=new THREE.Object3D();handle.position.set(0,0,10);root.add(handles);handles.add(handle);
  const view={camera,handles,host:{clientWidth:400,clientHeight:700}};
  for(const scale of [1,.053/.08]){
    root.scale.z=scale;root.updateMatrixWorld(true);
    const p=handle.getWorldPosition(new THREE.Vector3()).project(camera);
    assert.equal(ReferenceView.prototype.hit.call(view,(p.x+1)*200,(1-p.y)*350),handle);
  }
});

test('3D range dragging follows the same scan direction as geometry and preserves height sign',()=>{
  const shape=[850,512],scales=[.053,.08],z=60,center=57;
  const a=scanToWorld(10,100*scales[1],z,shape,scales,center),b=scanToWorld(10,140*scales[1],z,shape,scales,center);
  assert.ok(Math.abs(scanRowDelta(b[2]-a[2],scales[1])-40)<1e-10);
  assert.equal(a[0],b[0]);assert.equal(a[1],3);assert.equal(b[1],3);
  assert.equal(scanRowDelta(-4,.08),-50);
});
