import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {fitCamera} from '../web/fit-camera.js';
import {defaultViewDirection,scanToWorld} from '../web/view-orientation.js';
import {RoiEditor} from '../web/roi-editor.js';

test('portrait and wide viewports fit every point with margin and occupy the long screen dimension',()=>{
  const points=[];for(const x of [3,15,27])for(const y of [0,100])for(const z of [40,46])points.push(...scanToWorld(x,y,z,[1250,512],[.053,.08],43));
  const attr=new THREE.Float32BufferAttribute(points,3),before=[...attr.array];
  for(const aspect of [.55,2])for(const factor of [1,.053/.08]){
    const camera=new THREE.PerspectiveCamera(40,aspect,.01,2000),controls={target:new THREE.Vector3(),update(){camera.lookAt(this.target);}};
    assert.equal(fitCamera(camera,controls,[attr],defaultViewDirection(),.92,factor),true);
    let extent=0;for(let i=0;i<attr.count;i++){const p=new THREE.Vector3().fromBufferAttribute(attr,i);p.z*=factor;p.project(camera);assert.ok(Math.abs(p.x)<=.921&&Math.abs(p.y)<=.921);extent=Math.max(extent,Math.abs(p.x),Math.abs(p.y));}
    assert.ok(extent>.90,'actual geometry should fill about 92% of one dimension');
  }
  assert.deepEqual([...attr.array],before);
});
test('hidden ROI cannot hit-test its invisible borders; range controls remain available',()=>{
  const editor=Object.create(RoiEditor.prototype);editor.data={shape:[100,100],scales:[1,1],roots:[[50,0],[50,99]]};editor.view={x:0,y:0,scale:1};editor.mode='roi';editor.roiVisible=false;editor.roiOpacity=1;editor.getROI=()=>({half:5,inner:10,outer:20,first:0,last:99,rootStart:0});
  assert.equal(editor.hit({x:55,y:50}),null);assert.equal(editor.hit({x:55,y:0}).key,'first');
});
