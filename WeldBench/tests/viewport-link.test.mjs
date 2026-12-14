import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {imageViewport,canvasViewport,sameViewport,CameraImageViewport} from '../web/viewport-link.js';
import {RoiEditor} from '../web/roi-editor.js';

test('canonical image region round-trips across pane sizes and high zoom',()=>{
  for(const view of [{centerCol:253,centerRow:735,spanRows:95},{centerCol:-10,centerRow:1200,spanRows:2000}])for(const [w,h] of [[400,720],[800,600]]){
    assert.ok(sameViewport(view,imageViewport(canvasViewport(view,w,h),w,h)));
  }
  const editor=Object.assign(Object.create(RoiEditor.prototype),{data:{shape:[1000,512]},canvas:{clientWidth:400,clientHeight:720},baseScale:.688,draw(){}});
  editor.setViewport({centerCol:250,centerRow:735,spanRows:95});assert.ok(sameViewport(editor.getViewport(),{centerCol:250,centerRow:735,spanRows:95}));
  editor.setViewport({centerCol:250,centerRow:735,spanRows:.1});assert.equal(editor.getViewport().centerRow,735);assert.ok(editor.getViewport().spanRows>20);
});

function fixture(){
  const camera=new THREE.PerspectiveCamera(40,400/720,.01,10000);camera.position.set(10,100,65);
  class Controls extends THREE.EventDispatcher{constructor(){super();this.target=new THREE.Vector3();this.enableDamping=true;}update(){camera.lookAt(this.target);camera.updateMatrixWorld();this.dispatchEvent({type:'change'});}}
  const controls=new Controls(),data={shape:[1000,512],scales:[.053,.08,.0079],metrics:{p95:2.3}},events=[],mode={image:true};
  const link=new CameraImageViewport({camera,controls,host:{dataset:{}},enabled:()=>mode.image,data:()=>data,scanScale:()=>.053/.08,focusHeight:()=>2,onView:view=>events.push(view)});
  return {camera,controls,data,events,mode,link};
}
test('2D sets the native scan focus and 3D zoom/pan returns the same row and scale without a feedback callback',async()=>{
  const f=fixture(),before=structuredClone(f.data),view={centerCol:300,centerRow:700,spanRows:200};f.link.set(view);await Promise.resolve();
  assert.equal(f.events.length,0);assert.ok(Math.abs(f.controls.target.z-200*.053)<1e-9);assert.equal(f.controls.target.y,2);
  f.camera.position.sub(f.controls.target).multiplyScalar(.5).add(f.controls.target);f.controls.update();await Promise.resolve();
  assert.ok(sameViewport(f.events.at(-1),{...view,spanRows:100}));
  const pan=new THREE.Vector3(53*.053,0,125*.053);f.camera.position.add(pan);f.controls.target.add(pan);f.controls.update();await Promise.resolve();
  assert.ok(sameViewport(f.events.at(-1),{centerCol:353,centerRow:825,spanRows:100}));assert.deepEqual(f.data,before);
});
test('pure rotation, physical mode and stale queued camera changes cannot overwrite linked 2D state',async()=>{
  const f=fixture(),view={centerCol:256,centerRow:500,spanRows:400};f.link.set(view);
  const distance=f.camera.position.distanceTo(f.controls.target);f.camera.position.copy(f.controls.target).add(new THREE.Vector3(1,1,1).normalize().multiplyScalar(distance));f.controls.update();await Promise.resolve();
  assert.equal(f.events.length,0);
  f.camera.position.add(new THREE.Vector3(0,0,10));f.controls.update();f.link.set({...view,centerRow:650});await Promise.resolve();
  assert.equal(f.events.length,0);assert.equal(f.link.state.centerRow,650);
  f.mode.image=false;f.camera.position.multiplyScalar(2);f.controls.update();await Promise.resolve();assert.equal(f.events.length,0);assert.equal(f.link.set(view),false);
});
