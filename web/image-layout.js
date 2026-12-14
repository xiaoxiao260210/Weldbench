// API preview is transposed (scan rows along X). Present native X / scan-row Y.
// Transposing instead of a 90-degree rotation preserves the left/right plate sides.
export function drawVerticalImage(ctx,image,x,y,width,height){
  ctx.save();ctx.translate(x,y);ctx.transform(0,1,1,0,0,0);
  ctx.drawImage(image,0,0,height,width);ctx.restore();
}

export function rowFromImagePoint(x,y,bounds,rows){
  if(!bounds||x<bounds.x||x>bounds.x+bounds.w||y<bounds.y||y>bounds.y+bounds.h)return null;
  return Math.max(0,Math.min(rows-1,Math.round((y-bounds.y)/bounds.h*(rows-1))));
}
