import os
os.environ.setdefault('OMP_NUM_THREADS','4')
import tempfile
from pathlib import Path
import unittest

import cv2
import numpy as np
from weldbench.data import Dataset,read_curves,root_at,read_image
from weldbench.registration import project_scan,image_registration,rigid_icp
from weldbench.analysis import Analyzer,region_masks,local_crown,finite_list


class NumericalTests(unittest.TestCase):
    def test_root_line_is_never_stretched_or_extrapolated(self):
        roots=np.array([[10,0],[20,10]])
        actual=root_at(roots,np.array([-1,0,5,10,11]))
        np.testing.assert_allclose(actual[1:4],[10,15,20])
        self.assertTrue(np.isnan(actual[[0,4]]).all())

    def test_decimal_comma_and_true_zero(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'results.csv';p.write_text('line;Width[120001]\n0;0\n1;5,532608\n',encoding='utf-8')
            np.testing.assert_allclose(read_curves(p)['120001']['values'],[0,5.532608])

    def test_exporter_thousands_separator_preserves_scan_rows(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'results.csv'
            lines=['line;Width[120001]']+[f'{i:,};1.234,5'.replace(',', '.', 1) if i>=1000 else f'{i};1.234,5' for i in range(1002)]
            p.write_text('\n'.join(lines),encoding='utf-8')
            self.assertEqual(len(read_curves(p)['120001']['values']),1002)
            self.assertEqual(read_curves(p)['120001']['values'][1000],1234.5)

    def test_tiff_offset_uses_float_without_unsigned_underflow(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'sample.tif';cv2.imwrite(str(p),np.array([[32768,32769,30000]],dtype=np.uint16))
            np.testing.assert_equal(read_image(p,32768),[[0,1,-2768]])

    def test_forward_projection_translation_and_holes(self):
        z=np.arange(12,dtype=float).reshape(3,4)+10;z[1,1]=np.nan
        t=np.eye(4);t[0,3]=1;t[2,3]=2
        out,_,rows=project_scan(z,np.ones_like(z),t,z.shape,1,1)
        self.assertTrue(np.isnan(out[:,0]).all())
        self.assertTrue(np.isnan(out[1,2]))
        np.testing.assert_allclose(out[:,1],z[:,0]+2)
        self.assertEqual(rows[2,1],2)

    def test_roi_follows_bending_root_not_image_center(self):
        masks=region_masks(20,np.array([5.,12.]),1,1,3,4)
        np.testing.assert_array_equal(np.where(masks['weld'][0])[0],[4,5,6])
        np.testing.assert_array_equal(np.where(masks['weld'][1])[0],[11,12,13])
        self.assertFalse(np.any(masks['weld']&masks['left']))

    def test_local_weld_protrusion_excludes_common_plate_translation(self):
        root=np.full(4,10.);masks=region_masks(21,root,1,2,4,6)
        base=np.full((4,21),20.);base[masks['weld']]+=3
        current=base+5;current[masks['weld']]+=1
        np.testing.assert_allclose(local_crown(current,masks)-local_crown(base,masks),1)

    def test_image_registration_recovers_known_rigid_shift(self):
        rng=np.random.default_rng(42)
        ref=cv2.GaussianBlur(rng.uniform(0,4000,(260,240)).astype(np.float32),(3,3),0)
        cur=cv2.warpAffine(ref,np.float32([[1,0,7],[0,1,11]]),(240,260))
        transform,info=image_registration(ref,cur,.05,.08)
        self.assertTrue(info['accepted'])
        np.testing.assert_allclose(transform[:2,3],[-.35,-.88],atol=.08)
        np.testing.assert_allclose(transform[:3,:3].T@transform[:3,:3],np.eye(3),atol=1e-6)

    def test_icp_uses_plate_roi_without_flattening_weld_change(self):
        y,x=np.mgrid[0:160,0:160];z=30+np.sin(x/15)*.3+np.cos(y/20)*.4
        cur=z+1.2;cur[:,75:86]+=3
        t,info=rigid_icp(z,cur,np.full(160,80.),[.1,.1,.01],np.eye(4),4,7)
        self.assertTrue(info['accepted'])
        self.assertAlmostEqual(t[2,3],-1.2,places=3)
        self.assertAlmostEqual(np.linalg.det(t[:3,:3]),1,places=6)
        aligned,_,_=project_scan(cur,np.ones_like(cur),t,z.shape,.1,.1)
        self.assertAlmostEqual(float(np.nanmedian((aligned-z)[:,76:85])),3,places=3)

    def test_json_invalid_values_become_null(self):
        self.assertEqual(finite_list([0,np.nan,np.inf,-1]),[0,None,None,-1])


@unittest.skipUnless(Path(r'D:\WeldData\MMA_BVE_130_R1_Q').is_dir(),'现场数据不在本机')
class RealDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dataset=Dataset(r'D:\WeldData','MMA_BVE_130_R1_Q');cls.analyzer=Analyzer(cls.dataset)

    def test_catalog_and_no_converted_png_fallback(self):
        catalog=self.dataset.catalog()
        self.assertEqual(len(catalog['jobs']),50);self.assertEqual(len(catalog['runs']),3)
        self.assertEqual(sum(j['referenceReady'] for j in catalog['jobs']),46)
        with self.assertRaises(FileNotFoundError):self.dataset.reference_files('job_47')

    def test_real_three_runs_and_slice_correspondence(self):
        for run in self.dataset.runs:
            result=self.analyzer.compare('job_18',run,align='raw');p=result['payload']
            self.assertEqual(p['shape'],[350,512]);self.assertFalse(p['mappingVerified'])
            self.assertEqual(len(p['rootX']),350)
            self.assertEqual(p['rootX'][100],self.dataset.config('job_18')['roots'][100,0])
            section=self.analyzer.slice(result,175)
            x=next(i for i,v in enumerate(section['delta']) if v is not None)
            self.assertAlmostEqual(section['current'][x]-section['reference'][x],section['delta'][x],places=3)
            self.assertEqual(len(p['native']['120001']['values']),350)

    def test_invalid_selection_and_roi_are_rejected(self):
        with self.assertRaises(ValueError):self.dataset.resolve('../Job_18')
        with self.assertRaises(ValueError):self.dataset.resolve('job_18','../anything')
        with self.assertRaises(ValueError):self.analyzer.compare('job_18','reference')
        with self.assertRaises(ValueError):self.analyzer.compare('job_18',next(iter(self.dataset.runs)),weld=6,inner=5)
        with self.assertRaises(ValueError):self.analyzer.compare('job_18',next(iter(self.dataset.runs)),start=999999)


if __name__=='__main__':unittest.main()
