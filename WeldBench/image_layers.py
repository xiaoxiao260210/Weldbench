"""Display-only physical derivatives; missing samples never become edges."""
import base64
import cv2
import numpy as np


def derivative_field(image, scales, order, direction):
    if order not in (1, 2) or direction not in ('x', 'y', 'xy'):
        raise ValueError('导数阶数或方向无效')
    sx, sy = scales[:2]
    if not all(np.isfinite(v) and v > 0 for v in (sx, sy)):
        raise ValueError('求导需要有效的毫米间距')
    image = np.asarray(image, dtype=np.float64)
    valid = np.isfinite(image)
    # Gaussian 3x3 + Sobel 3x3 requires an entirely valid 5x5 footprint.
    supported = cv2.erode(valid.astype(np.uint8), np.ones((5, 5), np.uint8),
                          borderType=cv2.BORDER_CONSTANT, borderValue=0).astype(bool)
    smooth = cv2.GaussianBlur(np.where(valid, image, 0), (3, 3), 0)
    dx = cv2.Sobel(smooth, cv2.CV_64F, order, 0, ksize=3,
                   scale=1 / ((8 if order == 1 else 4) * sx**order))
    dy = cv2.Sobel(smooth, cv2.CV_64F, 0, order, ksize=3,
                   scale=1 / ((8 if order == 1 else 4) * sy**order))
    result = dx if direction == 'x' else dy if direction == 'y' else np.hypot(dx, dy) if order == 1 else dx + dy
    return np.where(supported, result, np.nan)


def edge_field(image, scales):
    """Denoised transverse evidence, not a classified weld boundary."""
    sx, sy = scales[:2]
    if not all(np.isfinite(v) and v > 0 for v in (sx, sy)):
        raise ValueError('边界增强需要有效的毫米间距')
    image = np.asarray(image, dtype=np.float64); valid = np.isfinite(image)
    sigx, sigy = .15 / sx, .6 / sy
    size = (2 * int(np.ceil(3 * sigx)) + 1, 2 * int(np.ceil(3 * sigy)) + 1)
    def blur(a):
        return cv2.GaussianBlur(a, size, sigx, sigmaY=sigy, borderType=cv2.BORDER_CONSTANT)
    coverage = blur(valid.astype(np.float64))
    smooth = blur(np.where(valid, image, 0)) / np.maximum(coverage, 1e-12)
    supported = cv2.erode((valid & (coverage >= .98)).astype(np.uint8), np.ones((3, 3), np.uint8),
                          borderType=cv2.BORDER_CONSTANT, borderValue=0).astype(bool)
    score = np.abs(cv2.Sobel(smooth, cv2.CV_64F, 1, 0, ksize=3, scale=1/(8*sx)))
    return np.where(supported, score, np.nan)


def edge_layer(image, scales):
    values=edge_field(image, scales); valid=np.isfinite(values); samples=values[valid]
    low, high = np.percentile(samples, [50, 98]).tolist() if len(samples) else [0., 0.]
    contrast = np.clip((np.nan_to_num(values)-low)/max(high-low,1e-12),0,1)**.75 if high-low>max(1.,high)*1e-9 else np.zeros(values.shape)
    rgb=np.repeat((contrast*255).astype(np.uint8)[...,None],3,axis=2)
    bgra=np.dstack((rgb,valid.astype(np.uint8)*255));ok,png=cv2.imencode('.png',np.transpose(bgra,(1,0,2)))
    if not ok:raise ValueError('边界增强编码失败')
    return dict(image='data:image/png;base64,'+base64.b64encode(png).decode(),mode='edge',
                source='intensity',order=1,direction='x',unsigned=True,
                range=[float(low),float(high)] if len(samples) else None,unit='强度单位/mm',validCount=int(valid.sum()),
                smoothing='Gaussian σX=0.15 mm / σY=0.60 mm；有效权重≥98%',
                display='P50–P98 对比增强；gamma=0.75；亮线是边缘线索，非自动分割')


def image_layer(image, scales, source, order, direction, mode='derivative'):
    if mode=='edge':
        if (source,order,direction)!=('intensity',1,'x'):raise ValueError('边界增强使用强度一阶X')
        return edge_layer(image,scales)
    if mode!='derivative':raise ValueError('图像显示模式无效')
    if source not in ('intensity', 'height'):
        raise ValueError('求导数据源无效')
    values = derivative_field(image, scales, order, direction)
    valid = np.isfinite(values); samples = values[valid]
    unsigned = order == 1 and direction == 'xy'
    limit = float(np.percentile(np.abs(samples), 99)) if len(samples) else 0.
    t = np.clip(np.nan_to_num(values) / max(limit, 1e-12), -1, 1)
    if unsigned:
        rgb = np.repeat((t.clip(0, 1) * 255)[..., None], 3, axis=2)
    else:
        low, zero, high = np.array([43, 101, 199]), np.array([238, 243, 246]), np.array([215, 78, 66])
        rgb = zero + np.abs(t)[..., None] * np.where((t < 0)[..., None], low - zero, high - zero)
    bgra = np.dstack((rgb[..., ::-1].astype(np.uint8), valid.astype(np.uint8) * 255))
    ok, png = cv2.imencode('.png', np.transpose(bgra, (1, 0, 2)))
    if not ok:
        raise ValueError('导数图编码失败')
    unit = ('mm/mm' if order == 1 else '1/mm') if source == 'height' else ('强度单位/mm' if order == 1 else '强度单位/mm²')
    return dict(image='data:image/png;base64,' + base64.b64encode(png).decode(),
                source=source, order=order, direction=direction, unsigned=unsigned,
                range=([0., limit] if unsigned else [-limit, limit]) if len(samples) else None,
                unit=unit, validCount=int(valid.sum()), smoothing='3×3 Gaussian + 3×3 Sobel',
                display='P99 对称色标；超范围饱和' if not unsigned else 'P99 幅值色标；超范围饱和')
