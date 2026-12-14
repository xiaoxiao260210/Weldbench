"""Verify a running localhost instance (python tests/smoke_http.py)."""
import json
from urllib.parse import urlencode
from urllib.request import urlopen
from urllib.error import HTTPError


def get(path,expected=200):
    try:
        with urlopen('http://127.0.0.1:8766'+path,timeout=30) as response:
            status,body=response.status,response.read()
    except HTTPError as error:status,body=error.code,error.read()
    assert status==expected,(path,status,expected)
    return json.loads(body) if path.startswith('/api/') else body


catalog=get('/api/catalog')
assert len(catalog['runs'])==3
query={'run':catalog['runs'][0]['id'],'job':'job_27','align':'icp'}
comparison=get('/api/compare?'+urlencode(query))
section=get('/api/slice?'+urlencode(dict(query,row=100)))
assert comparison['shape'][1]==len(section['x'])
assert section['row']==100
assert len(comparison['surfaces']['current']['positions'])>0
assert comparison['alignment']['image']['accepted']
assert comparison['alignment']['icp']['accepted']
assert get('/api/compare?'+urlencode(dict(query,job='job_47')),404)['error']
assert get('/api/compare?'+urlencode(dict(query,run='reference')),400)['error']
assert get('/api/compare?'+urlencode(dict(query,weld=6,inner=5)),400)['error']
get('/vendor/three/build/three.module.js')
get('/vendor/three/%2e%2e/%2e%2e/requirements.txt',400)
print('HTTP smoke: catalog, real comparison, linked slice, Three.js, and four error boundaries passed.')
