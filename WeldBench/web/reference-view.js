import {heightRange,createHeightSurface} from './height-color.js';
import {fitCamera} from './fit-camera.js';
import {CameraImageViewport} from './viewport-link.js';
import {defaultViewDirection,scanToWorld,scanRowDelta,displayRatioMode,scanDisplayScale} from './view-orientation.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {effectiveRoot,classifyRegion,moveRange} from './monitor-regions.js';
import {moveBoundary} from './roi-editor.js';
import {SectionMarker,clampSectionRow,profileSegments} from './section-marker.js';
import {createTexturedSurface,rowFromTextureUV,texturedSection,replaceSurfaceImage} from './surface-texture.js';

const palette={weld:new THREE.Color('#22d5b8'),left:new THREE.Color('#73a8ff'),right:new THREE.Color('#73a8ff'),outside:new THREE.Color('#647d8c')};
const dispose=group=>{for(const o of [...group.children]){group.remove(o);o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();}};

// A sampled reference surface in the shared image-oriented display frame.
// Missing measurements stay holes; guides and controls do not fill those holes.
export class ReferenceView{
  constructor(host,{getROI,onChange,onStatus,onRow,onViewport}){
    this.host=host;this.getROI=getROI;this.onChange=onChange;this.onStatus=onStatus;this.onRow=onRow;this.row=null;this.mode='orbit';this.displayMode='regions';this.roiVisible=true;this.roiOpacity=1;
    this.scene=new THREE.Scene();this.scene.background=new THREE.Color('#192f3f');
    this.camera=new THREE.PerspectiveCamera(40,1,.01,10000);
    this.renderer=new THREE.WebGLRenderer({antialias:true});this.renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
    host.append(this.renderer.domElement);const canvas=this.renderer.domElement;canvas.tabIndex=0;canvas.setAttribute('aria-label','三维基准点云，可旋转缩放、调整监控区域');
    this.surface=new THREE.Group();this.guides=new THREE.Group();this.handles=new THREE.Group();
    this.displayGroup=new THREE.Group();this.scene.add(this.displayGroup);this.ratioMode='image';this.scanScale=1;
    this.marker=new SectionMarker();this.displayGroup.add(this.surface,this.guides,this.handles,this.marker);
    this.ray=new THREE.Raycaster();this.ray.params.Points.threshold=.5;this.controls=new OrbitControls(this.camera,canvas);this.controls.enableDamping=true;
    this.imageViewport=new CameraImageViewport({camera:this.camera,controls:this.controls,host,
      enabled:()=>!!this.data&&this.ratioMode==='image'&&this.viewportLinked!==false,data:()=>this.data,scanScale:()=>this.scanScale,
      focusHeight:(row,col)=>(this.height(row,col)??this.data.surface.zCenter)-this.data.surface.zCenter,onView:onViewport});
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])canvas.addEventListener(type,e=>this.pointer(type,e),{capture:true});
    canvas.addEventListener('lostpointercapture',()=>{this.drag=null;this.controls.enabled=true;});
    canvas.addEventListener('keydown',e=>{if(e.key==='Escape'&&this.drag){const d=this.drag;this.drag=null;this.onChange(d.original);this.controls.enabled=true;if(canvas.hasPointerCapture(d.id))canvas.releasePointerCapture(d.id);}});
    this.observer=new ResizeObserver(()=>{this.resize();this.imageViewport.reapply();});this.observer.observe(host);
    this.renderer.setAnimationLoop(()=>{if(host.clientWidth&&host.clientHeight){this.controls.update();this.renderer.render(this.scene,this.camera);}});
  }
  resize(){const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h)return;this.renderer.setSize(w,h);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.marker.resize(w,h);}
  setMode(mode){this.mode=mode;this.handles.visible=mode==='roi';this.host.dataset.mode=mode;this.update();}
  setData(data){
    if(this.data===data){this.update();return;}
    this.imageViewport?.clear();
    this.drag=null;this.clickStart=null;this.row=null;this.marker.visible=false;this.host.dataset.row='';this.controls.enabled=true;this.data=data;dispose(this.surface);dispose(this.guides);dispose(this.handles);this.points=null;this.samples=[];this.textureSurface=null;this.heightSurface=null;this.displaySurface=null;this.heightRange=null;this.rawSurface=null;this.host.dataset.texture='off';
    this.textureImage=data?.im;this.host.dataset.textureLayer='original';
    if(!data){this.host.dataset.points='0';this.onStatus?.('正在加载三维基准…');return;}
    const [h,w]=data.shape,[sx,sy]=data.scales,s=data.surface;
    this.convert=(row,col,z)=>new THREE.Vector3(...scanToWorld(col*sx,row*sy,z,data.shape,data.scales,s.zCenter));
    const positions=[];this.rawSurface={positions:[],rows:[]};
    s.heights.forEach((line,ri)=>line.forEach((z,ci)=>{if(z===null)return;const row=ri*s.rowStep,col=ci*s.colStep;positions.push(...this.convert(row,col,z).toArray());this.samples.push({row,col});this.rawSurface.positions.push(col*sx,row*sy,z);this.rawSurface.rows.push(row);}));
    this.heightRange=heightRange(this.rawSurface);
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(positions.length),3));
    this.points=new THREE.Points(geo,new THREE.PointsMaterial({size:2,sizeAttenuation:false,vertexColors:true}));this.surface.add(this.points);
    this.host.dataset.points=String(this.samples.length);this.applyRatio();this.resize();this.update();this.reset();
  }
  setDisplayMode(mode){
    const changed=this.displayMode!==mode,d=this.data;
    if(mode==='texture'&&d&&!this.textureSurface){
      const [sx,sy]=d.scales;
      this.textureSurface=createTexturedSurface(this.rawSurface,d.shape,d.scales,d.surface.rowStep,d.surface.colStep,this.textureImage||d.im,(x,y,z)=>this.convert(y/sy,x/sx,z).toArray());this.surface.add(this.textureSurface);
    }
    if(mode==='height'&&d&&!this.heightSurface){
      const [sx,sy]=d.scales;
      this.heightSurface=createHeightSurface(this.rawSurface,d.shape,d.scales,d.surface.rowStep,d.surface.colStep,(x,y,z)=>this.convert(y/sy,x/sx,z).toArray(),this.heightRange);this.surface.add(this.heightSurface);
    }
    this.displayMode=mode;this.displaySurface=mode==='texture'?this.textureSurface:mode==='height'?this.heightSurface:null;
    if(this.points)this.points.visible=!this.displaySurface;if(this.textureSurface)this.textureSurface.visible=mode==='texture';if(this.heightSurface)this.heightSurface.visible=mode==='height';
    this.host.dataset.texture=mode==='texture'&&d?'on':'off';this.host.dataset.display=mode;
    if(changed&&this.row!==null)this.setRow(this.row);
  }
  setTextureImage(image,layer='original'){
    if(!this.data)return;replaceSurfaceImage(this.textureSurface,image,this.data.shape);this.textureImage=image;this.host.dataset.textureLayer=layer;
  }
  setRow(row){
    if(!this.data||row===null){this.marker.visible=false;this.row=null;return;}
    this.row=clampSectionRow(row,this.data.shape[0]);const d=this.data,[h,w]=d.shape,[sx,sy]=d.scales,s=d.surface;
    const profile=s.heights[Math.max(0,Math.min(s.heights.length-1,Math.round(this.row/s.rowStep)))];
    let points=this.displaySurface?texturedSection(this.displaySurface,this.row,sy):profileSegments(profile,this.row,sx,sy,s.colStep);const guideOnly=!points.length;
    if(guideOnly)points=[0,this.row*sy,s.zCenter,(w-1)*sx,this.row*sy,s.zCenter];
    const world=[];for(let i=0;i<points.length;i+=3)world.push(...this.convert(points[i+1]/sy,points[i]/sx,points[i+2]).toArray());
    this.marker.setPositions(world,guideOnly);this.marker.resize(this.host.clientWidth,this.host.clientHeight);this.host.dataset.row=String(this.row);
  }
  height(row,col){
    const s=this.data.surface,r=Math.round(row/s.rowStep),c=Math.round(col/s.colStep);
    if(row<0||col<0||row>=this.data.shape[0]||col>=this.data.shape[1])return null;
    return s.heights[r]?.[c]??null;
  }
  controlPoint(row,col){
    const roi=this.getROI(),root=effectiveRoot(this.data,roi,row+roi.rootStart);
    const z=this.height(row,col)??(root===null?null:this.height(row,root))??this.data.surface.zCenter;
    return this.convert(row,col,z+.15);
  }
  update(){
    if(!this.data||!this.points)return;
    const roi=this.getROI(),d=this.data,[h,w]=d.shape,[sx]=d.scales,counts={weld:0,left:0,right:0,outside:0},colors=this.points.geometry.attributes.color;
    const roots=new Map();
    for(let i=0;i<this.samples.length;i++){
      const {row,col}=this.samples[i];if(!roots.has(row))roots.set(row,effectiveRoot(d,roi,row+roi.rootStart));
      const region=classifyRegion(row,col,roots.get(row),roi,sx,d.segments),color=palette.outside.clone().lerp(palette[region],this.roiVisible?this.roiOpacity:0);colors.setXYZ(i,color.r,color.g,color.b);counts[region]++;
    }
    colors.needsUpdate=true;this.host.dataset.regions=JSON.stringify(counts);dispose(this.guides);dispose(this.handles);
    const line=(points,color)=>{
      if(!points.length)return;const geometry=new THREE.BufferGeometry().setFromPoints(points);
      const o=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color,depthTest:false}));o.renderOrder=2;this.guides.add(o);
    };
    for(const offset of [0,-roi.half,roi.half,-roi.inner,roi.inner,-roi.outer,roi.outer]){
      const vertices=[];let prev=null;
      for(let row=0;row<h;row+=d.surface.rowStep){
        const root=effectiveRoot(d,roi,row+roi.rootStart),col=root===null?null:root+offset/sx,z=col===null?null:this.height(row,col);
        const point=z===null?null:this.convert(row,col,z+.08);if(prev&&point)vertices.push(prev,point);prev=point;
      }
      line(vertices,offset===0?'#ffd05b':Math.abs(offset)===roi.half?'#08d9c2':'#84b7ff');
      if(vertices.length)this.guides.children.at(-1).userData.roi=offset!==0;
    }
    const addHandle=(key,side,row,col)=>{
      const color=side?(key==='half'?'#08d9c2':'#84b7ff'):'#ffbd66';
      const radius=Math.max(h*d.scales[1],w*sx)/150;
      const mesh=new THREE.Mesh(new THREE.SphereGeometry(radius,12,8),new THREE.MeshBasicMaterial({color,depthTest:false}));
      mesh.position.copy(this.controlPoint(row,col));mesh.userData={key,side,row,col};mesh.renderOrder=4;this.handles.add(mesh);
    };
    const anchor=Math.max(0,Math.min(h-1,(roi.first+roi.last)/2-roi.rootStart));
    const root=effectiveRoot(d,roi,anchor+roi.rootStart);
    if(root!==null)for(const key of ['half','inner','outer'])for(const side of [-1,1])addHandle(key,side,anchor,root+side*roi[key]/sx);
    for(const key of ['first','last']){
      const row=Math.max(0,Math.min(h-1,roi[key]-roi.rootStart));
      const vertices=[];let prev=null;
      for(let col=0;col<w;col+=d.surface.colStep){const z=this.height(row,col),point=z===null?null:this.convert(row,col,z+.1);if(prev&&point)vertices.push(prev,point);prev=point;}
      line(vertices,'#ffbd66');addHandle(key,0,row,w/2);
    }
    this.applyROIVisibility();this.host.dataset.handles=JSON.stringify(this.handles.children.map(o=>{
      const p=o.getWorldPosition(new THREE.Vector3()).project(this.camera);return {...o.userData,x:(p.x+1)*this.host.clientWidth/2,y:(1-p.y)*this.host.clientHeight/2};
    }));
    this.onStatus?.(`${this.samples.length.toLocaleString()} 个预览点 · 焊缝 ${counts.weld.toLocaleString()} · 左板 ${counts.left.toLocaleString()} · 右板 ${counts.right.toLocaleString()} · ${this.ratioMode==='physical'?'真实比例 · 独立浏览':`图像对照比例 · ${this.viewportLinked===false?'独立浏览':'视野联动'}`}`);
  }
  hit(x,y){
    if(!this.handles.visible)return null;
    let best=null;for(const handle of this.handles.children){
      const p=handle.getWorldPosition(new THREE.Vector3()).project(this.camera),distance=Math.hypot((p.x+1)*this.host.clientWidth/2-x,(1-p.y)*this.host.clientHeight/2-y);
      if(p.z>=-1&&p.z<=1&&distance<13&&(!best||distance<best.distance))best={handle,distance};
    }return best?.handle;
  }
  pointer(type,e){
    if(!this.data)return;const rect=this.renderer.domElement.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    if(type==='pointerdown'&&e.button===0)this.clickStart={id:e.pointerId,x,y};
    if(type==='pointermove'&&this.clickStart&&Math.hypot(x-this.clickStart.x,y-this.clickStart.y)>4)this.clickStart=null;
    if(type==='pointerup'&&this.clickStart?.id===e.pointerId&&!this.drag){
      const start=this.clickStart;this.clickStart=null;
      if(Math.hypot(x-start.x,y-start.y)<=4){
        this.ray.setFromCamera(new THREE.Vector2(x/rect.width*2-1,1-y/rect.height*2),this.camera);
        const textured=this.displaySurface?.visible;
        const hit=this.ray.intersectObject(textured?this.displaySurface:this.points,false)[0];
        if(hit)this.onRow?.(textured?rowFromTextureUV(hit.uv,this.data.shape):this.samples[hit.index].row);
      }
    }
    if(type==='pointercancel')this.clickStart=null;
    if(type==='pointerdown'){
      if(e.button!==0||this.mode!=='roi')return;const hit=this.hit(x,y);if(!hit)return;
      this.clickStart=null;
      this.ray.setFromCamera(new THREE.Vector2(x/rect.width*2-1,1-y/rect.height*2),this.camera);
      const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-hit.position.y),start=this.ray.ray.intersectPlane(plane,new THREE.Vector3());if(!start)return;
      this.drag={id:e.pointerId,...hit.userData,plane,start,original:{...this.getROI()}};this.controls.enabled=false;this.renderer.domElement.setPointerCapture(e.pointerId);this.renderer.domElement.focus({preventScroll:true});
    }
    if(this.drag){
      e.preventDefault();e.stopImmediatePropagation();const g=this.drag;
      if(e.pointerId!==g.id)return;
      if(type==='pointermove'||type==='pointerup'){
        this.ray.setFromCamera(new THREE.Vector2(x/rect.width*2-1,1-y/rect.height*2),this.camera);
        const p=this.ray.ray.intersectPlane(g.plane,new THREE.Vector3());
        if(p){
          const roi=this.getROI();let next;
          if(g.side)next=moveBoundary(roi,g.key,g.original[g.key]+(p.x-g.start.x)*g.side);
          else next=moveRange(roi,g.key,g.original[g.key]+scanRowDelta(p.z-g.start.z,this.data.scales[1],this.scanScale),this.data.height);
          this.onChange(next);
        }
      }
      if(type==='pointerup'||type==='pointercancel'){
        this.drag=null;this.controls.enabled=true;if(this.renderer.domElement.hasPointerCapture(g.id))this.renderer.domElement.releasePointerCapture(g.id);
        if(type==='pointercancel')this.onChange(g.original);
      }
    }else if(type==='pointermove')this.renderer.domElement.style.cursor=this.mode==='roi'&&this.hit(x,y)?'move':'grab';
  }
  setRatioMode(mode){
    mode=displayRatioMode(mode);if(mode===this.ratioMode){this.applyRatio();return;}
    const direction=this.camera.position.clone().sub(this.controls.target).normalize().toArray();
    this.ratioMode=mode;this.applyRatio();if(this.data)this.reset(direction);
  }
  applyRatio(){
    this.scanScale=this.data?scanDisplayScale(this.ratioMode,this.data.scales):1;
    this.displayGroup.scale.set(1,1,this.scanScale);this.displayGroup.updateMatrixWorld(true);
    this.host.dataset.ratio=this.ratioMode;this.host.dataset.scanScale=String(this.scanScale);
  }
  reset(direction=defaultViewDirection()){
    if(!this.points)return;this.resize();
    const fit=()=>fitCamera(this.camera,this.controls,[this.points.geometry.attributes.position],direction,.92,this.scanScale);
    if(this.imageViewport)this.imageViewport.suspend(fit);else fit();this.update();
  }
  setViewportLinked(enabled){
    enabled=!!enabled;if(this.viewportLinked===enabled)return;
    this.viewportLinked=enabled;this.imageViewport?.clear();this.host.dataset.viewportLinked=String(enabled);if(this.data)this.update();
  }
  setImageViewport(view){return this.imageViewport?.set(view);}
  setROIVisibility(visible,opacity=1){this.roiVisible=visible;this.roiOpacity=opacity;if(this.data)this.update();else this.applyROIVisibility();}
  applyROIVisibility(){
    const enabled=this.roiVisible&&this.roiOpacity>0;
    for(const line of this.guides.children)if(line.userData.roi){line.visible=enabled;line.material.transparent=true;line.material.opacity=this.roiOpacity;}
    this.handles.visible=this.mode==='roi'&&enabled;this.host.dataset.roi=String(enabled);
  }
}
