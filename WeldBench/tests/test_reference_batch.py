import unittest
from unittest.mock import patch
import numpy as np
from weldbench.reference_batch import aggregate_surfaces,envelope_excess,build_reference
from weldbench.data import Scan

class ReferenceBatchTests(unittest.TestCase):
    def test_single_reference_is_unchanged_without_a_sample_interval(self):
        source=np.array([[2.,np.nan],[4.,6.]])
        mean,lo,hi,count=aggregate_surfaces([source])
        np.testing.assert_equal(mean,source)
        np.testing.assert_equal(count,[[1,0],[1,1]])
        self.assertTrue(np.all(np.isnan(lo)));self.assertTrue(np.all(np.isnan(hi)))
        mean[0,0]=100;self.assertEqual(source[0,0],2.)
    def test_arithmetic_mean_and_missing_points(self):
        samples=[np.array([[0.,np.nan],[3.,np.nan]]),np.array([[0.,4.],[3.,np.nan]]),np.array([[9.,np.nan],[3.,np.nan]])]
        mean,lo,hi,count=aggregate_surfaces(samples)
        self.assertEqual(mean[0,0],3.) # Median would be zero: user requires arithmetic mean.
        self.assertEqual(count[0,1],1);self.assertTrue(np.isnan(lo[0,1]));self.assertTrue(np.isnan(mean[1,1]))
        self.assertAlmostEqual(hi[0,0],8.1)
        excess=envelope_excess(np.array([[10.,5.],[1.,0.]]),lo,hi)
        self.assertAlmostEqual(excess[0,0],1.9);self.assertEqual(excess[1,0],-2.)
        self.assertTrue(np.isnan(excess[0,1]))
    def test_failed_reference_is_not_averaged(self):
        shape=(32,32);scans={k:Scan(np.ones(shape)*100,np.ones(shape)*v,{},k) for k,v in [('a',10),('b',20),('bad',100)]}
        cfg=dict(scales=[1.,1.,1.],roots=np.column_stack((np.ones(32)*16,np.arange(32))))
        def register(a,b,*args):return np.eye(4),dict(accepted=b is scans['b'].intensity)
        with patch('weldbench.reference_batch.load_source',side_effect=lambda path,*_:scans[path]),patch('weldbench.reference_batch.image_registration',side_effect=register),patch('weldbench.reference_batch.rigid_icp',return_value=(np.eye(4),dict(accepted=True))) as icp:
            result=build_reference(['a','b','bad'],'job_1',cfg,0,0,5,10,((0,2.),(31,2.)))
        np.testing.assert_allclose(icp.call_args.args[2],18.)
        self.assertEqual(result['info']['usable'],2);self.assertEqual(result['scan'].profile[0,0],15.)
        self.assertEqual(result['info']['rejected'][0]['path'],'bad')

if __name__=='__main__':unittest.main()
