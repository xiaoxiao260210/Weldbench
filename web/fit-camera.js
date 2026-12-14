import * as THREE from 'three';

// Fit actual projected points, rather than a bounding sphere dominated by the
// long scan axis. Preserve the chosen direction and leave a small screen margin.
export function fitCamera(camera,controls,attributes,direction,fill=.92,scanScale=1){
  const points=attributes.filter(a=>a?.count);if(!points.length)return false;
  const box=new THREE.Box3(),p=new THREE.Vector3();
  const point=(a,i)=>{p.fromBufferAttribute(a,i);p.z*=scanScale;return p;};
  for(const a of points)for(let i=0;i<a.count;i++)box.expandByPoint(point(a,i));
  const center=box.getCenter(new THREE.Vector3()),back=new THREE.Vector3(...direction).normalize();
  const right=new THREE.Vector3().crossVectors(camera.up,back).normalize(),up=new THREE.Vector3().crossVectors(back,right);
  const tanV=Math.tan(camera.fov*Math.PI/360),tanH=tanV*camera.aspect;let distance=.1;
  for(const a of points)for(let i=0;i<a.count;i++){
    point(a,i).sub(center);
    distance=Math.max(distance,p.dot(back)+Math.max(Math.abs(p.dot(right))/tanH,Math.abs(p.dot(up))/tanV)/fill);
  }
  camera.position.copy(center).addScaledVector(back,distance);controls.target.copy(center);controls.update();camera.updateMatrixWorld();return true;
}
