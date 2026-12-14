import {heightRange,createHeightSurface} from './height-color.js';
import {fitCamera} from './fit-camera.js';
import {CameraImageViewport,nearestSurfaceHeight} from './viewport-link.js';
import {comparisonViewDirection,scanToWorld,displayRatioMode,scanDisplayScale} from './view-orientation.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {SectionMarker,profileSegments,sampledProfile,clampSectionRow} from './section-marker.js';
import {createTexturedSurface,rowFromTextureUV,texturedSection,assertSurfaceImage,replaceSurfaceImage} from './surface-texture.js';

export class CloudView {
  constructor(host, onRow, onViewport) {
    this.host=host;this.onRow=onRow;this.data=null;this.overlay=true;this.displayMode='deviation';this.row=null;this.section=null;this.roiVisible=true;this.roiOpacity=1;
    this.scene=new THREE.Scene();
    this.camera=new THREE.PerspectiveCamera(40,1,.01,2000);
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    host.append(this.renderer.domElement);
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);
    this.controls.enableDamping=true;
    this.group=new THREE.Group();this.scene.add(this.group);this.ratioMode='image';this.scanScale=1;
    this.imageViewport=new CameraImageViewport({camera:this.camera,controls:this.controls,host,
      enabled:()=>!!this.data&&this.ratioMode==='image'&&this.viewportLinked!==false,data:()=>this.data,scanScale:()=>this.scanScale,
      focusHeight:(row,col)=>nearestSurfaceHeight(this.data.surfaces.current,this.data.scales,row,col,this.data.zCenter),onView:onViewport});
    this.raycaster=new THREE.Raycaster();this.raycaster.params.Points.threshold=.35;
    let down;
    this.renderer.domElement.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY];});
    this.renderer.domElement.addEventListener('pointerup',e=>{
      if(!down || Math.hypot(e.clientX-down[0],e.clientY-down[1])>4 || !this.data)return;
      const rect=this.renderer.domElement.getBoundingClientRect();
      const p=new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
      this.raycaster.setFromCamera(p,this.camera);
      const hits=this.raycaster.intersectObjects([this.current,this.reference,this.currentTexture,this.referenceTexture,this.currentHeight,this.referenceHeight].filter(o=>o?.visible),false);
      if(hits.length){const hit=hits[0];this.onRow(hit.object.userData.textureSurface?rowFromTextureUV(hit.uv,this.data.shape):hit.object.userData.rows[hit.index]);}
    });
    this.resize=new ResizeObserver(()=>{this.resizeView();this.imageViewport.reapply();});this.resize.observe(host);
    this.renderer.setAnimationLoop(()=>{this.controls.update();this.renderer.render(this.scene,this.camera);});
  }
  resizeView(){const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h)return;this.renderer.setSize(w,h);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.marker?.resize(w,h);}
  clear(){for(const o of [...this.group.children]){this.group.remove(o);o.geometry?.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material]){m?.map?.dispose();m?.dispose();}}}
  setData(data,images={}){
    this.imageViewport?.clear();
    this.textureImages=images;this.host.dataset.textureLayer='original';
    this.clear();this.data=data;this.images=images;this.row=null;this.section=null;this.currentTexture=null;this.referenceTexture=null;this.currentHeight=null;this.referenceHeight=null;this.heightRange=heightRange(data.surfaces.reference,data.surfaces.current);
    const [h,w]=data.shape,[sx,sy]=data.scales;
    const convert=(x,y,z)=>scanToWorld(x,y,z,data.shape,data.scales,data.zCenter);
    this.convert=convert;
    const colors={low:new THREE.Color('#2b65c7'),mid:new THREE.Color('#dce7ea'),high:new THREE.Color('#d74e42')};
    const make=(s,baseline)=>{
      const positions=[],rgb=[];
      for(let i=0;i<s.positions.length;i+=3){
        positions.push(...convert(...s.positions.slice(i,i+3)));
        const d=s.deviations[i/3];let c;
        if(baseline)c=new THREE.Color('#647b92');
        else if(d===null)c=new THREE.Color('#b6bfc8');
        else c=colors.mid.clone().lerp(d<0?colors.low:colors.high,Math.min(Math.abs(d),1));
        rgb.push(c.r,c.g,c.b);
      }
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      geo.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
      const mat=new THREE.PointsMaterial({size:baseline?.12:.17,vertexColors:true,transparent:baseline,opacity:baseline?.34:1,depthWrite:!baseline});
      const cloud=new THREE.Points(geo,mat);cloud.userData.rows=s.rows;this.group.add(cloud);return cloud;
    };
    this.reference=make(data.surfaces.reference,true);this.current=make(data.surfaces.current,false);
    this.reference.visible=this.overlay;
    for(const guide of data.guides){
      if(guide.points.length<2)continue;
      const geo=new THREE.BufferGeometry().setFromPoints(guide.points.map(p=>new THREE.Vector3(...convert(...p))));
      const color=guide.offset===0?'#edac28':Math.abs(guide.offset)===data.roi.weld?'#03b8a6':'#648ed0';
      const line=new THREE.Line(geo,new THREE.LineBasicMaterial({color,depthTest:false,transparent:true,opacity:.85}));
      line.userData.roi=guide.offset!==0;line.renderOrder=2;this.group.add(line);
    }
    const gridSize=Math.max(w*sx,h*sy)*1.25;
    const grid=new THREE.GridHelper(gridSize,12,'#c5d0db','#dae2e9');grid.position.y=-7;this.group.add(grid);
    this.marker=new SectionMarker();this.group.add(this.marker);
    this.applyRatio();this.applyDisplayMode();
    this.setROIVisibility(this.roiVisible,this.roiOpacity);this.resizeView();this.reset();
  }
  applyDisplayMode(){
    this.displaySurface=this.displayMode==='texture'?this.currentTexture:this.displayMode==='height'?this.currentHeight:null;
    if(this.current)this.current.visible=!this.displaySurface;if(this.reference)this.reference.visible=this.overlay&&!this.displaySurface;
    if(this.currentTexture)this.currentTexture.visible=this.displayMode==='texture';if(this.referenceTexture)this.referenceTexture.visible=this.overlay&&this.displayMode==='texture';
    if(this.currentHeight)this.currentHeight.visible=this.displayMode==='height';if(this.referenceHeight)this.referenceHeight.visible=this.overlay&&this.displayMode==='height';
    this.host.dataset.texture=this.displayMode==='texture'&&!!this.displaySurface?'on':'off';this.host.dataset.display=this.displayMode;
  }
  setDisplayMode(mode){
    const changed=this.displayMode!==mode,d=this.data,isHeight=mode==='height';
    if(d&&(isHeight?!this.currentHeight:mode==='texture'&&!this.currentTexture)){
      const [rs,cs]=d.displayStep;
      const make=(key)=>isHeight?createHeightSurface(d.surfaces[key],d.shape,d.scales,rs,cs,this.convert,this.heightRange):createTexturedSurface(d.surfaces[key],d.shape,d.scales,rs,cs,this.textureImages[key],this.convert);
      const current=make('current');let reference;
      try{reference=make('reference');}catch(error){current.geometry.dispose();current.material.map?.dispose();current.material.dispose();throw error;}
      reference.material.transparent=true;reference.material.opacity=.34;reference.material.depthWrite=false;
      if(isHeight){this.currentHeight=current;this.referenceHeight=reference;}else{this.currentTexture=current;this.referenceTexture=reference;}this.group.add(reference,current);
    }
    this.displayMode=mode;this.applyDisplayMode();if(changed&&this.row!==null)this.setRow(this.row,this.section);
  }
  setTextureImages(images,layer='original'){
    if(!this.data)return;
    // Validate the pair before updating either map: a failed load must not mix layers.
    for(const key of ['reference','current'])assertSurfaceImage(images[key],this.data.shape);
    replaceSurfaceImage(this.referenceTexture,images.reference,this.data.shape);replaceSurfaceImage(this.currentTexture,images.current,this.data.shape);
    this.textureImages=images;this.host.dataset.textureLayer=layer;
  }
  setRow(row,section=null){
    if(!this.data)return;
    const [h,w]=this.data.shape,[sx,sy]=this.data.scales;
    row=clampSectionRow(row,h);
    this.row=row;this.section=section;
    // Use the loaded exact section when available; otherwise show preview samples.
    const step=section?1:this.data.displayStep[1];
    const profile=section?.current||sampledProfile(this.data.surfaces.current,w,row,sx,step);
    let raw=this.displaySurface?texturedSection(this.displaySurface,row,sy):profileSegments(profile,row,sx,sy,step),guideOnly=!raw.length;
    if(guideOnly)raw=[0,row*sy,this.data.zCenter,(w-1)*sx,row*sy,this.data.zCenter];
    const points=[];for(let i=0;i<raw.length;i+=3)points.push(...this.convert(raw[i],raw[i+1],raw[i+2]+.03));
    this.marker.setPositions(points,guideOnly);this.marker.resize(this.host.clientWidth,this.host.clientHeight);
    this.host.dataset.row=String(row);
  }
  toggle(){this.overlay=!this.overlay;this.applyDisplayMode();return this.overlay;}
  setRatioMode(mode){
    mode=displayRatioMode(mode);if(mode===this.ratioMode){this.applyRatio();return;}
    const direction=this.camera.position.clone().sub(this.controls.target).normalize().toArray();
    this.ratioMode=mode;this.applyRatio();if(this.data)this.reset(direction);
  }
  applyRatio(){
    this.scanScale=this.data?scanDisplayScale(this.ratioMode,this.data.scales):1;
    this.group.scale.set(1,1,this.scanScale);this.group.updateMatrixWorld(true);
    this.host.dataset.ratio=this.ratioMode;this.host.dataset.scanScale=String(this.scanScale);
  }
  reset(direction=comparisonViewDirection()){
    if(!this.data)return;this.resizeView();
    const fit=()=>fitCamera(this.camera,this.controls,[this.reference.geometry.attributes.position,this.current.geometry.attributes.position],direction,.92,this.scanScale);
    if(this.imageViewport)this.imageViewport.suspend(fit);else fit();
  }
  setViewportLinked(enabled){
    enabled=!!enabled;if(this.viewportLinked===enabled)return;
    this.viewportLinked=enabled;this.imageViewport?.clear();this.host.dataset.viewportLinked=String(enabled);
  }
  setImageViewport(view){return this.imageViewport?.set(view);}
  setROIVisibility(visible,opacity=1){this.roiVisible=visible;this.roiOpacity=opacity;for(const o of this.group.children)if(o.userData.roi){o.visible=visible&&opacity>0;o.material.opacity=.85*opacity;}this.host.dataset.roi=String(visible&&opacity>0);}
}
