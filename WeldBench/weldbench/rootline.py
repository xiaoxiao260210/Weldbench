"""Project-local transverse corrections; original root-line files stay read-only."""
import numpy as np


def validate_corrections(value,cfg):
    if not isinstance(value,(list,tuple)) or len(value)>64:
        raise ValueError('根线校正最多64个控制点')
    if not value:return ()
    try:points=np.asarray(value,dtype=float)
    except (ValueError,TypeError):raise ValueError('根线校正须为行号与修正毫米的数值对')
    if points.shape!=(len(value),2) or not np.all(np.isfinite(points)):
        raise ValueError('根线校正须为有限的行号与修正毫米数值对')
    if np.any(np.diff(points[:,0])<=0) or points[0,0]<cfg['roots'][0,1] or points[-1,0]>cfg['roots'][-1,1]:
        raise ValueError('根线校正行须递增且在原始根线覆盖内')
    if np.any(np.abs(points[:,1])>cfg['width']*cfg['scales'][0]):
        raise ValueError('根线横向校正超出扫描幅宽')
    return tuple(tuple(float(v) for v in point) for point in points)


def corrected_root_at(cfg,rows,corrections=()):
    roots=cfg['roots']
    result=np.interp(rows,roots[:,1],roots[:,0],left=np.nan,right=np.nan)
    if not corrections:return result
    points=np.asarray(corrections,dtype=float)
    result+=np.interp(rows,points[:,0],points[:,1])/cfg['scales'][0]
    return result
