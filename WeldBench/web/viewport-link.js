import * as THREE from 'three';

export function imageViewport(view,width,height){
  if(!view||!(view.scale>0)||!width||!height)return null;
  return {centerCol:(width/2-view.x)/view.scale,centerRow:(height/2-view.y)/view.scale,spanRows:height/view.scale};
}
export function canvasViewport(view,width,height){const scale=height/view.spanRows;return {scale,x:width/2-view.centerCol*scale,y:height/2-view.centerRow*scale};}
export function sameViewport(a,b){return !!a&&!!b&&['centerCol','centerRow','spanRows'].every(k=>Math.abs(a[k]-b[k])<1e-5);}
export function markViewport(host,view){
  for(const k of ['centerCol','centerRow','spanRows'])host.dataset[k]=view?view[k].toFixed(4):'';
}
export function nearestSurfaceHeight(surface,scales,row,col,zCenter){
  let distance=Infinity,height=0;const p=surface.positions;
  for(let i=0;i<p.length;i+=3){const d=(p[i]/scales[0]-col)**2+(p[i+1]/scales[1]-row)**2;if(d<distance){distance=d;height=p[i+2]-zCenter;}}
  return height;
}

// Canonical viewport uses native image rows/columns, never analysis parameters.
// Rotation is independent; only target position and orbit distance drive 2D.
export class CameraImageViewport{
  constructor({camera,controls,host,enabled,data,scanScale,focusHeight,onView}){
    Object.assign(this,{camera,controls,host,enabled,data,scanScale,focusHeight,onView});this.state=null;this.distance=0;this.suppressed=0;this.epoch=0;this.pending=false;
    controls.addEventListener('change',()=>{
      if(this.suppressed||!this.enabled()||this.pending)return;
      const epoch=this.epoch;this.pending=true;
      queueMicrotask(()=>{this.pending=false;if(epoch===this.epoch&&!this.suppressed&&this.enabled())this.changed();});
    });
  }
  clear(){this.epoch++;this.state=null;this.distance=0;markViewport(this.host,null);}
  suspend(fn){this.epoch++;this.suppressed++;try{return fn();}finally{this.suppressed--;}}
  set(view){
    if(!this.enabled()||!view||!Number.isFinite(view.centerCol)||!Number.isFinite(view.centerRow)||!(view.spanRows>0))return false;
    const d=this.data(),[h,w]=d.shape,[sx,sy]=d.scales;
    this.suspend(()=>{
      const damping=this.controls.enableDamping;this.controls.enableDamping=false;
      try{
        this.controls.update();
        const back=this.camera.position.clone().sub(this.controls.target).normalize();if(!back.lengthSq())back.set(.1,1,.65).normalize();
        const right=new THREE.Vector3().crossVectors(this.camera.up,back).normalize(),up=new THREE.Vector3().crossVectors(back,right);
        const projectedRow=Math.max(.15,Math.abs(up.z)),pitch=sy*this.scanScale();
        const tan=Math.tan(this.camera.fov*Math.PI/360)/this.camera.zoom;
        const distance=Math.max(this.camera.near*4,view.spanRows*pitch*projectedRow/(2*tan));
        const target=new THREE.Vector3((view.centerCol-w/2)*sx,this.focusHeight?.(view.centerRow,view.centerCol)||0,(view.centerRow-h/2)*pitch);
        this.controls.target.copy(target);this.camera.position.copy(target).addScaledVector(back,distance);this.controls.update();this.camera.updateMatrixWorld();
      }finally{this.controls.enableDamping=damping;}
    });
    this.state={...view};this.distance=this.camera.position.distanceTo(this.controls.target);markViewport(this.host,this.state);return true;
  }
  reapply(){if(this.state)this.set(this.state);}
  changed(){
    if(!this.state||!this.distance)return;
    const d=this.data(),[h,w]=d.shape,[sx,sy]=d.scales,target=this.controls.target;
    const distance=this.camera.position.distanceTo(target);
    const view={centerCol:target.x/sx+w/2,centerRow:target.z/(sy*this.scanScale())+h/2,spanRows:this.state.spanRows*distance/this.distance};
    const changed=!sameViewport(view,this.state);this.state=view;this.distance=distance;markViewport(this.host,view);if(changed)this.onView?.({...view});
  }
}
