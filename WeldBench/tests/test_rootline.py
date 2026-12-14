import unittest
import numpy as np
from weldbench.rootline import validate_corrections,corrected_root_at


class RootlineTests(unittest.TestCase):
    def setUp(self):
        self.cfg=dict(roots=np.array([[10.,0],[12.,5],[10.,10]]),scales=[.1,.2,.01],width=100)
    def test_local_correction_preserves_original_shape_and_no_extrapolation(self):
        cfg=self.cfg;original=cfg['roots'].copy()
        points=validate_corrections([[0,0],[2.5,.2],[10,0]],cfg)
        values=corrected_root_at(cfg,[-1,0,2.5,5,10,11],points)
        self.assertTrue(np.isnan(values[0]));self.assertTrue(np.isnan(values[-1]))
        np.testing.assert_allclose(values[1:-1],[10,13,12+4/3,10])
        np.testing.assert_equal(cfg['roots'],original)
    def test_malformed_and_unordered_corrections_are_rejected(self):
        for points in (None,[[1]],[[0,float('nan')]],[[2,0],[2,1]],[[-1,0]],[[11,0]],[[0,11]],[[0,0]]*65):
            with self.subTest(points=points),self.assertRaises(ValueError):validate_corrections(points,self.cfg)
        self.assertEqual(validate_corrections([],self.cfg),())
