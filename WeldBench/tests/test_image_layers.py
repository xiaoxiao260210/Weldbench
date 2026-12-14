import base64
import unittest
import cv2
import numpy as np
from weldbench.image_layers import derivative_field, image_layer, edge_field


class ImageLayerTests(unittest.TestCase):
    def setUp(self):
        r,c=np.mgrid[:31,:35];self.x=c*.2;self.y=r*.8;self.scales=[.2,.8,1]

    def test_physical_direction_and_gradient_magnitude(self):
        ramp=3*self.x-4*self.y
        for direction,expected in [('x',3),('y',-4),('xy',5)]:
            result=derivative_field(ramp,self.scales,1,direction)
            np.testing.assert_allclose(result[2:-2,2:-2],expected,atol=1e-10)

    def test_quadratic_second_derivatives_and_laplacian(self):
        bowl=2*self.x**2-3*self.y**2
        for direction,expected in [('x',4),('y',-6),('xy',-2)]:
            result=derivative_field(bowl,self.scales,2,direction)
            np.testing.assert_allclose(result[2:-2,2:-2],expected,atol=1e-9)

    def test_missing_support_and_outer_border_stay_empty(self):
        ramp=self.x.copy();ramp[15,17]=np.nan;before=ramp.copy()
        result=derivative_field(ramp,self.scales,1,'x')
        self.assertTrue(np.isnan(result[13:18,15:20]).all())
        self.assertTrue(np.isnan(result[:2]).all());self.assertAlmostEqual(result[10,10],1)
        np.testing.assert_equal(ramp,before)

    def test_preview_transpose_sign_and_constant_height(self):
        layer=image_layer(-self.x,self.scales,'height',1,'x')
        png=cv2.imdecode(np.frombuffer(base64.b64decode(layer['image'].split(',')[1]),np.uint8),-1)
        self.assertEqual(png.shape,(35,31,4));self.assertGreater(png[10,10,0],png[10,10,2])
        self.assertEqual(png[0,0,3],0);self.assertEqual(layer['unit'],'mm/mm')
        flat=image_layer(np.ones((9,9))*52,self.scales,'height',2,'xy')
        self.assertEqual(flat['range'],[-0.,0.]);self.assertEqual(flat['unit'],'1/mm')
        with self.assertRaises(ValueError):derivative_field(self.x,self.scales,3,'x')
        with self.assertRaises(ValueError):image_layer(self.x,self.scales,'invalid',1,'x')

    def test_edge_preview_retains_both_borders_and_reduces_board_noise(self):
        r,c=np.mgrid[:181,:241];rng=np.random.default_rng(10)
        sample=100+60*((c>=80)&(c<160))+rng.normal(0,4,c.shape)
        edge=edge_field(sample,[.05,.08]);raw=np.abs(derivative_field(sample,[.05,.08],1,'x'))
        line=np.full(sample.shape[1],np.nan);line[20:-20]=np.median(edge[50:130,20:-20],axis=0)
        self.assertLessEqual(abs((60+np.nanargmax(line[60:100]))-80),2)
        self.assertLessEqual(abs((140+np.nanargmax(line[140:180]))-160),2)
        self.assertLess(np.nanstd(edge[50:130,20:50]),np.nanstd(raw[50:130,20:50])*.2)

    def test_edge_preview_leaves_missing_samples_empty_and_flat_regions_dark(self):
        sample=np.full((121,121),100.);sample[60,60]=np.nan;before=sample.copy()
        layer=image_layer(sample,[.05,.08],'intensity',1,'x','edge')
        png=cv2.imdecode(np.frombuffer(base64.b64decode(layer['image'].split(',')[1]),np.uint8),-1)
        self.assertEqual(png[60,60,3],0);self.assertEqual(png[50,50,3],255)
        self.assertEqual(int(png[:,:,:3].max()),0);np.testing.assert_equal(sample,before)
        self.assertEqual(layer['mode'],'edge')

    def test_edge_display_mode_is_explicit_and_does_not_replace_signed_derivatives(self):
        original=image_layer(-self.x,self.scales,'height',1,'x')
        self.assertFalse(original['unsigned']);self.assertLess(original['range'][0],0)
        with self.assertRaises(ValueError):image_layer(self.x,self.scales,'height',1,'x','edge')
        with self.assertRaises(ValueError):image_layer(self.x,self.scales,'intensity',1,'x','invalid')
