import * as THREE from 'three';
import {surfaceTopology} from './surface-texture.js';

const stops=['#2459d3','#00bddb','#40cb82','#f2d34b','#e34635'].map(c=>new THREE.Color(c));
export function heightRange(...surfaces){
  let min=Infinity,max=-Infinity;
  for(const surface of surfaces)for(let i=2;i<(surface?.positions.length||0);i+=3){const z=surface.positions[i];if(Number.isFinite(z)){min=Math.min(min,z);max=Math.max(max,z);}}
  return min===Infinity?null:[min,max];
}
export function heightColor(z,range){
  const t=range[1]===range[0] ? .5 : Math.max(0,Math.min(1,(z-range[0])/(range[1]-range[0]))),p=t*(stops.length-1),i=Math.min(stops.length-2,Math.floor(p));
  return stops[i].clone().lerp(stops[i+1],p-i);
}
export function createHeightSurface(surface,shape,scales,rowStep,colStep,convert,range){
  const {uv,indices}=surfaceTopology(surface,shape,scales,rowStep,colStep);
  if(!indices.length||!range)throw Error('有效高度不足以显示伪彩色表面，已保留点云显示');
  const positions=[],colors=[];
  for(let i=0;i<surface.positions.length;i+=3){positions.push(...convert(...surface.positions.slice(i,i+3)));const c=heightColor(surface.positions[i+2],range);colors.push(c.r,c.g,c.b);}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false}));
  mesh.userData.textureSurface=true;mesh.userData.rawSurface=surface;mesh.userData.indices=indices;
  return mesh;
}
export function showHeightLegend(element,range,visible){
  element.hidden=!visible||!range;if(!range)return;
  element.replaceChildren();
  for(const content of [range[0].toFixed(3)+' mm',null,range[1].toFixed(3)+' mm','Z 高度 · 当前显示范围 · 非高度偏差']){
    const child=document.createElement(content===null?'i':content.startsWith('Z')?'small':'span');if(content)child.textContent=content;element.append(child);
  }
}
