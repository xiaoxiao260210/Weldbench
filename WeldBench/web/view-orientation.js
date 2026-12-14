// Embed the image grid with X to the right, scan rows toward the viewer, and
// measured Z upward. This is a display frame; analysis coordinates stay raw.
export function scanToWorld(x,scan,z,[h,w],[sx,sy],zCenter){return [x-w*sx/2,z-zCenter,scan-h*sy/2];}
export function scanRowDelta(worldDelta,sy,displayScale=1){return worldDelta/(sy*displayScale);}
export function displayRatioMode(mode){return mode==='physical'?'physical':'image';}
export function scanDisplayScale(mode,scales){return displayRatioMode(mode)==='physical'?1:scales[0]/scales[1];}
export function defaultViewDirection(){return [.1,1,.65];}
export function comparisonViewDirection(){return defaultViewDirection();}
