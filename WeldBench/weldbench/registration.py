"""Image coarse registration followed by optional rigid, ROI-restricted ICP."""
import cv2
import numpy as np
import open3d as o3d


def gray8(image):
    lo, hi = np.percentile(image[np.isfinite(image)], [1, 99])
    return np.clip((np.nan_to_num(image,nan=lo)-lo)*255/max(hi-lo, 1), 0, 255).astype(np.uint8)


def rigid_xy(source, target):
    a, b = source.mean(0), target.mean(0)
    u, _, vt = np.linalg.svd((source-a).T @ (target-b))
    r = vt.T @ u.T
    if np.linalg.det(r) < 0:
        vt[-1] *= -1
        r = vt.T @ u.T
    return r, b-r@a


def image_registration(reference, current, sx, sy):
    """Only a rigid XY transform is returned; scaling is never applied."""
    a, b = gray8(reference), gray8(current)
    sift = cv2.SIFT_create(nfeatures=2200)
    ka, da = sift.detectAndCompute(a, None)
    kb, db = sift.detectAndCompute(b, None)
    info = {'method': 'SIFT + RANSAC', 'accepted': False, 'matches': 0, 'inliers': 0}
    matrix = np.eye(4)
    if np.std(a)<1 or np.std(b)<1:
        info['reason']='图像纹理不足'
        return matrix,info
    if da is not None and db is not None and len(da) >= 2 and len(db) >= 2:
        pairs = cv2.BFMatcher().knnMatch(db, da, k=2)
        good = [p[0] for p in pairs if len(p)==2 and p[0].distance < .72*p[1].distance]
        info['matches'] = len(good)
        if len(good) >= 8:
            src = np.float32([kb[m.queryIdx].pt for m in good])
            dst = np.float32([ka[m.trainIdx].pt for m in good])
            _, keep = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=3)
            if keep is not None and keep.sum() >= 8:
                valid = keep.ravel().astype(bool)
                r, t = rigid_xy(src[valid]*[sx,sy], dst[valid]*[sx,sy])
                residual = np.linalg.norm((src[valid]*[sx,sy]) @ r.T+t-dst[valid]*[sx,sy],axis=1)
                info.update(inliers=int(keep.sum()), residualMm=float(np.median(residual)))
                if info['residualMm'] < .5 and info['inliers']/len(good) >= .3:
                    matrix[:2,:2], matrix[:2,3] = r,t
                    info['accepted'] = True
                    return matrix, info
    # Crop-sized references can still be located without deforming either image.
    if all(x<=y for x,y in zip(a.shape,b.shape)):
        result = cv2.matchTemplate(b, a, cv2.TM_CCOEFF_NORMED)
        _, score, _, loc = cv2.minMaxLoc(result)
        info.update(method='模板相关（平移候选）', score=float(score))
        if score >= .5:
            matrix[0,3], matrix[1,3] = -loc[0]*sx,-loc[1]*sy
            info['accepted'] = True
    return matrix, info


def cloud_points(z, sx, sy, step=4):
    yy, xx = np.mgrid[0:z.shape[0]:step, 0:z.shape[1]:step]
    zz = z[::step,::step]
    valid = np.isfinite(zz)
    return np.column_stack((xx[valid]*sx, yy[valid]*sy, zz[valid]))


def transform_points(points, transform):
    return points @ transform[:3,:3].T + transform[:3,3]


def roi_cloud(points, root_x, sx, sy, inner, outer):
    row = np.rint(points[:,1]/sy).astype(int)
    inside = (row>=0)&(row<len(root_x))
    delta = np.full(len(points), np.nan)
    delta[inside] = points[inside,0] - root_x[row[inside]]*sx
    return points[inside & (np.abs(delta)>=inner) & (np.abs(delta)<=outer)]


def rigid_icp(reference_z, current_z, root_x, scales, init, inner, outer):
    sx, sy, _ = scales
    a = roi_cloud(cloud_points(reference_z,sx,sy),root_x,sx,sy,inner,outer)
    raw_b = cloud_points(current_z,sx,sy)
    b = roi_cloud(transform_points(raw_b,init),root_x,sx,sy,inner,outer)
    info = {'accepted':False,'fitness':0.,'rmseMm':None,'referencePoints':len(a),'currentPoints':len(b)}
    if min(len(a),len(b)) < 80:
        info['reason'] = '母材 ROI 内有效点不足'
        return init,info
    # Z translation is estimated and reported, never mistaken for shape change.
    initial = np.eye(4)
    initial[2,3] = np.median(a[:,2])-np.median(b[:,2])
    ca = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(a)).voxel_down_sample(.25)
    cb = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(b)).voxel_down_sample(.25)
    result = o3d.pipelines.registration.registration_icp(
        cb, ca, 1.5, initial,
        o3d.pipelines.registration.TransformationEstimationPointToPoint(),
        o3d.pipelines.registration.ICPConvergenceCriteria(max_iteration=35))
    info.update(fitness=float(result.fitness),rmseMm=float(result.inlier_rmse))
    correction = result.transformation
    angle = np.degrees(np.arccos(np.clip((np.trace(correction[:3,:3])-1)/2,-1,1)))
    info['rotationDeg'] = float(angle)
    info['correctionTranslationMm'] = correction[:3,3].tolist()
    if result.fitness >= .25 and angle <= 15 and np.linalg.norm(correction[:2,3])<=10:
        info['accepted']=True
        return correction @ init,info
    info['reason']='ICP 匹配不足或修正过大，保留图像配准结果'
    return init,info


def project_scan(z, intensity, transform, shape, sx, sy):
    """Forward project real 3D points; nearest pixel hit wins. Holes stay invalid."""
    yy,xx = np.nonzero(np.isfinite(z))
    points = np.column_stack((xx*sx,yy*sy,z[yy,xx]))
    transformed = transform_points(points,transform)
    fx,fy = transformed[:,0]/sx,transformed[:,1]/sy
    x,y = np.rint(fx).astype(int),np.rint(fy).astype(int)
    valid=(x>=0)&(x<shape[1])&(y>=0)&(y<shape[0])
    x,y,fx,fy,yy,xx,transformed=[v[valid] for v in (x,y,fx,fy,yy,xx,transformed)]
    flat=y*shape[1]+x
    order=np.lexsort(((fx-x)**2+(fy-y)**2,flat))
    _, unique=np.unique(flat[order],return_index=True)
    chosen=order[unique]
    out_z=np.full(shape,np.nan,dtype=np.float32)
    out_i=np.full(shape,np.nan,dtype=np.float32)
    source_rows=np.full(shape,np.nan,dtype=np.float32)
    out_z[y[chosen],x[chosen]]=transformed[chosen,2]
    out_i[y[chosen],x[chosen]]=intensity[yy[chosen],xx[chosen]]
    source_rows[y[chosen],x[chosen]]=yy[chosen]
    return out_z,out_i,source_rows
