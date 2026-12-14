"""Debug EXE host: existing project environment, live web files, safe backend reload."""
import json
import logging
import html
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import queue
import time
from urllib.request import build_opener,ProxyHandler
from uuid import uuid4

from .dev_runtime import source_revision,validate_python

ROOT=Path(__file__).resolve().parent.parent
LOGS=ROOT/'artifacts'
OPENER=build_opener(ProxyHandler({}))


def load_config(root=ROOT):
    config=dict(port=8766,dataRoot=r'D:\WeldData',reference='MMA_BVE_130_R1_Q',autoReload=True)
    path=root/'WeldBench.launcher.json'
    if path.exists():config.update(json.loads(path.read_text(encoding='utf-8-sig')))
    if type(config['port']) is not int or not 1024<=config['port']<=65535:raise ValueError('port 必须在1024–65535之间')
    if type(config['autoReload']) is not bool:raise ValueError('autoReload 必须是 true 或 false')
    if not isinstance(config['dataRoot'],str) or not isinstance(config['reference'],str):raise ValueError('数据目录和基准名必须是字符串')
    return config


class Supervisor:
    def __init__(self,config,status):
        self.config=config;self.status=status;self.process=None;self.restart=False;self.closing=False
        self.ready=False;self.stamp=None;self.changed_at=0;self.seen=None
        self.url=f'http://127.0.0.1:{config["port"]}'
        self.log=None

    def start(self):
        validate_python(ROOT/'weldbench')
        python=ROOT/'.venv/Scripts/python.exe'
        if not python.is_file():raise ValueError('项目 .venv Python 环境不存在')
        if not (ROOT/'node_modules/three/build/three.module.js').is_file():raise ValueError('缺少 Three.js，请先运行 npm ci')
        # Never adopt or stop a service we did not launch.
        with socket.socket() as probe:
            if probe.connect_ex(('127.0.0.1',self.config['port']))==0:
                raise ValueError(f'端口 {self.config["port"]} 已有服务。请退出原服务后重试，或修改 WeldBench.launcher.json 中的端口。')
        if self.log:self.log.close()
        self.log=(LOGS/'server.log').open('a',encoding='utf-8',buffering=1)
        self.log.write(f'\n--- Start {time.strftime("%Y-%m-%d %H:%M:%S")} ---\n')
        self.session=uuid4().hex
        env=dict(os.environ,PYTHONIOENCODING='utf-8',PYTHONPYCACHEPREFIX=str(LOGS/'uncached-runtime'),WELDBENCH_DEV_SESSION=self.session,
                 WELDBENCH_AUTO_RELOAD='1' if self.config['autoReload'] else '0')
        self.process=subprocess.Popen([str(python),'-B','-u','-m','weldbench.server','--managed',
            '--port',str(self.config['port']),'--data-root',self.config['dataRoot'],'--reference',self.config['reference']],
            cwd=ROOT,env=env,stdin=subprocess.PIPE,stdout=self.log,stderr=self.log,text=True,encoding='utf-8',
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        (LOGS/'server.pid').write_text(str(self.process.pid),encoding='ascii')
        self.seen=self.stamp=source_revision(ROOT/'weldbench','*.py')
        self.ready=False;self.restart=False;self.started_at=time.monotonic()
        self.status('正在启动本地服务…')

    def runtime(self):
        with OPENER.open(self.url+'/api/runtime',timeout=.35) as response:return json.load(response)

    def stop(self,restart=False):
        self.restart=restart;self.closing=not restart
        if self.process and self.process.poll() is None:
            self.status('等待当前请求和批量任务结束，然后'+('更新后端…' if restart else '退出…'))
            try:self.process.stdin.write('stop\n');self.process.stdin.flush()
            except (OSError,ValueError):pass

    def request_restart(self):
        if self.closing:return
        try:validate_python(ROOT/'weldbench')
        except Exception as error:
            self.status('代码有错误，保留原服务。修正后会重试。');logging.exception('Source validation failed')
            return
        if self.process and self.process.poll() is None:self.stop(restart=True)
        else:
            try:self.start()
            except Exception as error:self.status(str(error));logging.exception('Start failed')

    def tick(self):
        if self.process and self.process.poll() is not None:
            self.process.stdin.close();self.process=None;self.ready=False
            if self.restart:
                try:self.start()
                except Exception as error:self.restart=False;self.status(str(error));logging.exception('Restart failed')
            elif not self.closing:self.status('服务已退出。请查看日志，或点击“重启后端”。')
        if self.closing:return self.process is None
        if self.process and not self.restart:
            if not self.ready:
                try:
                    info=self.runtime()
                    if info.get('app')=='WeldBench' and info.get('serverId')==self.session:
                        self.ready=True;self.status('运行中 · 前端自动刷新 / 后端自动重启' if self.config['autoReload'] else '运行中 · 自动更新已关闭')
                except Exception:
                    if time.monotonic()-self.started_at>45:self.status('服务启动较慢，请查看日志…')
        if self.config['autoReload'] and not self.restart:
            stamp=source_revision(ROOT/'weldbench','*.py')
            if stamp!=self.stamp:self.stamp=stamp;self.changed_at=time.monotonic()
            if stamp!=self.seen and time.monotonic()-self.changed_at>1.2:
                self.seen=stamp;self.request_restart()
        return False


def acquire_instance(port):
    import msvcrt
    handle=(LOGS/f'launcher-{port}.lock').open('a+b')
    if handle.tell()==0:handle.write(b'\0');handle.flush()
    handle.seek(0)
    try:msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
    except OSError:handle.close();return None
    return handle


def main():
    LOGS.mkdir(exist_ok=True)
    log_file=(LOGS/'launcher.log').open('a',encoding='utf-8',buffering=1)
    sys.stdout=sys.stderr=log_file
    logging.basicConfig(stream=log_file,level=logging.INFO,format='%(asctime)s %(levelname)s %(message)s')
    import webview
    from webview.menu import Menu,MenuAction,MenuSeparator
    config=load_config()
    instance=acquire_instance(config['port'])
    if instance is None:
        (LOGS/f'activate-{config["port"]}.request').write_text(uuid4().hex);return
    webview.settings['OPEN_EXTERNAL_LINKS_IN_BROWSER']=False
    webview.settings['ALLOW_DOWNLOADS']=True
    webview.settings['OPEN_DEVTOOLS_IN_DEBUG']=False
    def startup(message):
        return '<html lang="zh-CN"><meta charset="utf-8"><body style="margin:0;background:#f3f7fa;color:#173349;font:16px Segoe UI,Microsoft YaHei;display:grid;place-content:center;height:100vh"><h1>WeldBench</h1><p>'+html.escape(message)+'</p></body></html>'
    window=webview.create_window('WeldBench',html=startup('正在加载软件…'),width=1500,height=980,min_size=(1080,720),maximized=True,text_select=True)
    commands=queue.SimpleQueue();allow_close=threading.Event();opened=False
    def status(text):
        window.set_title('WeldBench' if text.startswith('运行中') else 'WeldBench · '+text)
        if not opened:window.load_html(startup(text))
        logging.info(text)
    host=Supervisor(config,status)
    def closing():
        if allow_close.is_set():return True
        commands.put('stop');return False
    window.events.closing+=closing
    def loop():
        nonlocal opened
        try:host.start()
        except Exception as error:status(str(error));logging.exception('Initial start failed')
        activation=LOGS/f'activate-{config["port"]}.request'
        last_activation=activation.stat().st_mtime_ns if activation.exists() else 0
        while not allow_close.is_set():
            try:
                while not commands.empty():
                    command=commands.get()
                    if command=='stop':host.stop()
                    elif command=='restart':host.request_restart()
                if host.tick():
                    allow_close.set();window.destroy();break
                if host.ready and not opened:opened=True;window.load_url(host.url)
                if activation.exists() and activation.stat().st_mtime_ns!=last_activation:
                    last_activation=activation.stat().st_mtime_ns;window.restore();window.show()
            except Exception as error:status('桌面程序异常，请查看 launcher.log');logging.exception('Desktop host failed')
            time.sleep(.6)
    menu=[Menu('软件',[MenuAction('项目工作台',lambda:window.load_url(host.url)),MenuAction('刷新当前页面',lambda:window.load_url(window.get_current_url() or host.url)),MenuSeparator(),MenuAction('退出',lambda:commands.put('stop'))]),
          Menu('调试',[MenuAction('重启后端',lambda:commands.put('restart')),MenuAction('查看服务日志',lambda:os.startfile(str(LOGS/'server.log')))])]
    try:webview.start(loop,gui='edgechromium',debug=True,private_mode=False,storage_path=str(ROOT/'.desktop-profile'),menu=menu)
    finally:
        if host.process and host.process.poll() is None:
            host.stop()
            while host.process.poll() is None:time.sleep(.2)
        instance.close()
        if host.log:host.log.close()


if __name__=='__main__':main()
