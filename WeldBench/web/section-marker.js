import {LineSegments2} from 'three/addons/lines/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';

export function clampSectionRow(row,height){
  if(row===null||row==='')return null;
  return Number.isFinite(Number(row))&&height>0?Math.max(0,Math.min(height-1,Math.round(Number(row)))):null;
}
export function profileSegments(profile,row,sx,sy,colStep=1){
  const points=[];
  for(let i=1;i<profile.length;i++)if(profile[i-1]!==null&&profile[i]!==null&&Number.isFinite(profile[i-1])&&Number.isFinite(profile[i]))
    points.push((i-1)*colStep*sx,row*sy,profile[i-1],i*colStep*sx,row*sy,profile[i]);
  return points;
}
export function sampledProfile(surface,width,row,sx,colStep=1){
  const profile=Array(Math.ceil(width/colStep)).fill(null);let nearest=null,distance=Infinity;
  for(const r of surface.rows)if(Math.abs(r-row)<distance){distance=Math.abs(r-row);nearest=r;}
  surface.rows.forEach((r,i)=>{if(r!==nearest)return;const col=Math.round(surface.positions[i*3]/sx/colStep);if(col>=0&&col<profile.length)profile[col]=surface.positions[i*3+2];});
  return profile;
}
export class SectionMarker extends LineSegments2{
  constructor(){
    super(new LineSegmentsGeometry(),new LineMaterial({color:'#ff51a2',linewidth:3,depthTest:false,depthWrite:false,transparent:true,opacity:1}));
    this.visible=false;this.renderOrder=20;this.frustumCulled=false;
  }
  setPositions(points,guideOnly=false){
    this.geometry.dispose();this.geometry=new LineSegmentsGeometry();
    if(points.length>=6)this.geometry.setPositions(points);
    this.visible=points.length>=6;this.userData.guideOnly=guideOnly;
  }
  resize(width,height){this.material.resolution.set(Math.max(1,width),Math.max(1,height));}
}
