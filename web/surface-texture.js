import * as THREE from 'three';

// Preview PNG axes are transposed: image X is scan row, image Y is column.
export function textureUV(row,col,[height,width]){return [(row+.5)/height,1-(col+.5)/width];}
export function rowFromTextureUV(uv,shape){return Math.max(0,Math.min(shape[0]-1,Math.round(uv.x*shape[0]-.5)));}

export function surfaceTopology(surface,shape,scales,rowStep,colStep){
  const [h,w]=shape,[sx,sy]=scales,cols=Math.ceil(w/colStep),rows=Math.ceil(h/rowStep);
  const lookup=new Int32Array(rows*cols).fill(-1),uv=[],indices=[];
  for(let i=0;i<surface.positions.length/3;i++){
    const row=surface.rows?.[i]??Math.round(surface.positions[i*3+1]/sy),col=Math.round(surface.positions[i*3]/sx);
    if(row<0||row>=h||col<0||col>=w||row%rowStep||col%colStep)throw Error('三维采样点与图像栅格不一致，不能贴图');
    lookup[row/rowStep*cols+col/colStep]=i;uv.push(...textureUV(row,col,shape));
  }
  for(let r=0;r<rows-1;r++)for(let c=0;c<cols-1;c++){
    const a=lookup[r*cols+c],b=lookup[r*cols+c+1],d=lookup[(r+1)*cols+c],e=lookup[(r+1)*cols+c+1];
    // A missing corner leaves a hole, rather than inventing a surface across it.
    if(a>=0&&b>=0&&d>=0&&e>=0)indices.push(a,d,b,b,d,e);
  }
  return {uv,indices};
}

export function assertSurfaceImage(image,shape){
  if(!image||(image.naturalWidth||image.width)!==shape[0]||(image.naturalHeight||image.height)!==shape[1])throw Error('二维纹理尺寸与三维栅格不一致，已保留点云显示');
}
export function replaceSurfaceImage(mesh,image,shape){
  assertSurfaceImage(image,shape);
  if(mesh?.material.map&&mesh.material.map.image!==image){mesh.material.map.image=image;mesh.material.map.needsUpdate=true;}
}
export function createTexturedSurface(surface,shape,scales,rowStep,colStep,image,convert){
  assertSurfaceImage(image,shape);
  const {uv,indices}=surfaceTopology(surface,shape,scales,rowStep,colStep);
  if(!indices.length)throw Error('有效采样点不足以形成贴图表面，已保留点云显示');
  const positions=[];for(let i=0;i<surface.positions.length;i+=3)positions.push(...convert(...surface.positions.slice(i,i+3)));
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);
  const texture=new THREE.Texture(image);texture.flipY=true;texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;
  const mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,toneMapped:false,alphaTest:.05}));
  mesh.userData.textureSurface=true;mesh.userData.rawSurface=surface;mesh.userData.indices=indices;
  return mesh;
}

// Intersect the display mesh with the selected scan plane, so the locator stays
// on the textured surface. This affects only the guide, never analysis values.
export function texturedSection(mesh,row,sy){
  const p=mesh.userData.rawSurface.positions,indices=mesh.userData.indices,y=row*sy,segments=[],eps=1e-7;
  for(let i=0;i<indices.length;i+=3){
    const ay=p[indices[i]*3+1],by=p[indices[i+1]*3+1],cy=p[indices[i+2]*3+1];
    if(y<Math.min(ay,by,cy)-eps||y>Math.max(ay,by,cy)+eps)continue;
    const v=indices.slice(i,i+3).map(index=>p.slice(index*3,index*3+3));
    const hits=[];
    const add=a=>{if(!hits.some(b=>Math.hypot(...a.map((x,j)=>x-b[j]))<eps))hits.push(a);};
    for(let j=0;j<3;j++){
      const a=v[j],b=v[(j+1)%3],dy=b[1]-a[1];
      if(Math.abs(a[1]-y)<eps)add(a);
      if(Math.abs(dy)>eps){const t=(y-a[1])/dy;if(t>=0&&t<=1)add(a.map((x,k)=>x+t*(b[k]-x)));}
    }
    if(hits.length===2)segments.push(...hits[0],...hits[1]);
  }
  return segments;
}
