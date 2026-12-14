"""Same-origin localhost HTTP server; source data remains read-only."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import threading
import sys
import time
import traceback
from urllib.parse import parse_qs, unquote, urlsplit

# Bound native compute threads for interactive latency and reproducible CPU use.
os.environ.setdefault('OMP_NUM_THREADS','4')
from .data import Dataset
from .analysis import Analyzer
from .projects import Projects
from .dev_runtime import DevRuntime,drain_from_stdin

ROOT=Path(__file__).resolve().parent.parent
projects=Projects(ROOT/'projects')
runtime=DevRuntime()


def make_handler(dataset):
    projects.default_reference=str(dataset.reference)
    analyzer=Analyzer(dataset)
    compute_lock=threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def handle(self):
            with runtime.request():super().handle()

        def send(self,body,ctype='application/json; charset=utf-8',status=200):
            if not isinstance(body,bytes):body=json.dumps(body,ensure_ascii=False,allow_nan=False).encode()
            self.send_response(status)
            self.send_header('Content-Type',ctype)
            self.send_header('Content-Length',str(len(body)))
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Cache-Control','no-store')
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            try:self.route()
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
            except FileNotFoundError as exc:self.send({'error':str(exc)},status=404)
            except (ValueError,KeyError,OverflowError,StopIteration) as exc:self.send({'error':str(exc) or '无效选择'},status=400)
            except Exception:
                traceback.print_exc()
                self.send({'error':'分析失败，请查看服务日志。'},status=500)

        def do_POST(self):
            try:
                if runtime.draining.is_set():return self.send({'error':'正在更新后端，请稍候重试。'},status=503)
                if self.headers.get('Origin') not in (None,'http://'+self.headers.get('Host','')):
                    raise ValueError('不允许跨站写入')
                size=int(self.headers.get('Content-Length','0'))
                if not 0<size<1000000:raise ValueError('请求大小无效')
                body=json.loads(self.rfile.read(size));path=urlsplit(self.path).path
                if path=='/api/pick-folder':
                    from .folder_picker import pick_folder
                    return self.send(pick_folder(body.get('kind'),body.get('initial',str(dataset.root))))
                if path=='/api/projects':return self.send(projects.create(body))
                if path=='/api/draft':return self.send(projects.draft(body))
                if path=='/api/project/delete':return self.send(projects.delete(body['id']))
                if path=='/api/project/restore':return self.send(projects.restore(body['id']))
                if path=='/api/seam':return self.send(projects.update_seam(body['project'],body['seam'],body['config']))
                if path=='/api/batch':return self.send(projects.start(body['project']))
                if path=='/api/review':return self.send(projects.review(body['project'],body['batch'],body['seam'],body['run'],body))
                raise ValueError('未知操作')
            except (ValueError,KeyError,StopIteration,FileNotFoundError) as exc:self.send({'error':str(exc) or '无效选择'},status=400)
            except Exception:
                traceback.print_exc();self.send({'error':'操作失败，请查看服务日志'},status=500)

        def route(self):
            path=unquote(urlsplit(self.path).path)
            q={k:v[0] for k,v in parse_qs(urlsplit(self.path).query).items()}
            if path=='/api/runtime':return self.send(dict(app='WeldBench',pid=os.getpid(),root=str(ROOT),managed=runtime.enabled,serverId=runtime.server_id))
            if path=='/api/dev/status':return self.send(runtime.status(ROOT,projects))
            if runtime.draining.is_set():return self.send({'error':'正在更新后端，请稍候重试。'},status=503)
            if path=='/api/projects':return self.send(projects.listing())
            if path=='/api/projects/deleted':return self.send(projects.deleted())
            if path=='/api/project':return self.send(projects.get(q['id']))
            if path=='/api/defaults':return self.send({'reference':str(dataset.reference),'folders':[str(p) for p in dataset.runs.values()],'draft':projects.draft()})
            if path=='/api/preview':return self.send(projects.preview(q['project'],q['seam']))
            if path=='/api/reference-layer':return self.send(projects.image_layer(q['project'],q['seam'],q.get('source','intensity'),int(q.get('order','1')),q.get('direction','x'),q.get('mode','derivative')))
            if path=='/api/report':
                from .report import report
                p=projects.get(q['project']);b=next(b for b in p['batches'] if b['id']==q['batch'])
                return self.send(report(p,b),'application/pdf')
            if q.get('project') and path in ('/api/catalog','/api/compare','/api/slice','/api/task-image','/api/image-layer'):
                p=projects.get(q['project']);d,a=projects.context(p)
                if path=='/api/catalog':return self.send(d.catalog())
                if path=='/api/task-image':return self.file(d.metadata.reference/'taskImg.jpg')
                seams=p['seams']
                if q.get('batch'):seams=next(b for b in p['batches'] if b['id']==q['batch'])['snapshot']
                s=next(s for s in seams if s['id']==q['seam'])
                r=projects.result(p,s,q['run'],historical=bool(q.get('batch')))
                if path=='/api/image-layer':return self.send(a.image_layer(r,q.get('view','current'),q.get('source','intensity'),int(q.get('order','1')),q.get('direction','x'),q.get('mode','derivative')))
                return self.send(r['payload'] if path.endswith('compare') else a.slice(r,int(q.get('row','0'))))
            if path=='/api/catalog':return self.send(dataset.catalog())
            if path in ('/api/compare','/api/slice','/api/image-layer'):
                args=(q.get('job','job_18'),q.get('run',next(iter(dataset.runs))),
                      int(q.get('offset','32768')),q.get('align','icp'),int(q.get('start','0')),
                      float(q.get('weld','3')),float(q.get('inner','5')),float(q.get('outer','10')))
                with compute_lock:
                    result=analyzer.compare(*args)
                    if path=='/api/image-layer':return self.send(analyzer.image_layer(result,q.get('view','current'),q.get('source','intensity'),int(q.get('order','1')),q.get('direction','x'),q.get('mode','derivative')))
                    response=result['payload'] if path.endswith('compare') else analyzer.slice(result,int(q.get('row','0')))
                return self.send(response)
            if path=='/api/task-image':return self.file(dataset.reference/'taskImg.jpg')
            if path.startswith('/api/'):raise FileNotFoundError('未知接口')
            if path.startswith('/vendor/three/'):
                base=ROOT/'node_modules'/'three';tail=path[len('/vendor/three/'):]
            else:
                base=ROOT/'web';tail=path.lstrip('/') or 'index.html'
            target=(base/tail).resolve()
            if not target.is_relative_to(base.resolve()):raise ValueError('不允许访问该路径')
            return self.file(target)

        def file(self,path):
            if not path.is_file():raise FileNotFoundError('文件不存在')
            ctype='text/javascript' if path.suffix=='.js' else mimetypes.guess_type(str(path))[0] or 'application/octet-stream'
            self.send(path.read_bytes(),ctype)
    return Handler


def main():
    parser=argparse.ArgumentParser(description='WeldBench local comparison workbench')
    parser.add_argument('--data-root',default=r'D:\WeldData')
    parser.add_argument('--reference',default='MMA_BVE_130_R1_Q')
    parser.add_argument('--port',type=int,default=8766)
    parser.add_argument('--managed',action='store_true',help='Development launcher: graceful stdin lifecycle and reload status')
    args=parser.parse_args()
    dataset=Dataset(args.data_root,args.reference)
    projects.recover()
    server=ThreadingHTTPServer(('127.0.0.1',args.port),make_handler(dataset))
    runtime.enabled=args.managed
    runtime.live_update=os.environ.get('WELDBENCH_AUTO_RELOAD','1')!='0'
    if args.managed:
        server.daemon_threads=False
        threading.Thread(target=drain_from_stdin,args=(server,runtime,sys.stdin),daemon=True).start()
    print(f'WeldBench http://127.0.0.1:{args.port} | reference: {dataset.reference}',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        # Join accepted requests first, then any asynchronous batch they started.
        server.server_close()
        if args.managed:
            while True:
                with projects.lock:busy=bool(projects.active)
                if not busy:break
                time.sleep(.2)


if __name__=='__main__':main()
