"""Windows common-item dialog supporting multi-selection of filesystem folders.

IFileOpenDialog / FOS_PICKFOLDERS | FOS_ALLOWMULTISELECT; documented by Microsoft.
The COM apartment and all dialog objects live in a short-lived child process.
"""
import ctypes as C
import uuid

OPTIONS=0x20|0x200|0x40|0x800|0x8

def select_folders(title,initial,probe=False):
    from ctypes import wintypes as W
    class GUID(C.Structure):
        _fields_=[('data',C.c_ubyte*16)]
        def __init__(self,value):super().__init__();self.data[:]=uuid.UUID(value).bytes_le
    HRESULT=C.c_long;P=C.c_void_p
    ole=C.OleDLL('ole32');shell=C.OleDLL('shell32');user=C.WinDLL('user32')
    ole.CoInitializeEx.argtypes=[P,W.DWORD];ole.CoInitializeEx.restype=HRESULT
    ole.CoCreateInstance.argtypes=[C.POINTER(GUID),P,W.DWORD,C.POINTER(GUID),C.POINTER(P)];ole.CoCreateInstance.restype=HRESULT
    ole.CoTaskMemFree.argtypes=[P];ole.CoTaskMemFree.restype=None
    ole.CoUninitialize.argtypes=[];ole.CoUninitialize.restype=None
    shell.SHCreateItemFromParsingName.argtypes=[W.LPCWSTR,P,C.POINTER(GUID),C.POINTER(P)];shell.SHCreateItemFromParsingName.restype=HRESULT
    user.GetForegroundWindow.restype=W.HWND
    def call(obj,index,argtypes,*args):
        table=C.cast(obj,C.POINTER(C.POINTER(P))).contents
        return C.WINFUNCTYPE(HRESULT,P,*argtypes)(table[index])(obj,*args)
    def check(hr):
        if hr<0:raise OSError(f'Windows folder dialog HRESULT 0x{hr&0xffffffff:08X}')
    def release(obj):
        if obj:call(obj,2,[])
    check(ole.CoInitializeEx(None,2));dialog=P();items=P();folder=P()
    try:
        check(ole.CoCreateInstance(C.byref(GUID('DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7')),None,1,
            C.byref(GUID('D57C7288-D4AD-4768-BE02-9D969532D960')),C.byref(dialog)))
        options=W.DWORD();check(call(dialog,10,[C.POINTER(W.DWORD)],C.byref(options)))
        check(call(dialog,9,[W.DWORD],options.value|OPTIONS));check(call(dialog,17,[W.LPCWSTR],title))
        if probe:
            check(call(dialog,10,[C.POINTER(W.DWORD)],C.byref(options)))
            return {'folderSelection':bool(options.value&0x20),'multiSelection':bool(options.value&0x200)}
        if initial:
            hr=shell.SHCreateItemFromParsingName(str(initial),None,C.byref(GUID('43826D1E-E718-42EE-BC55-A1E261C37BFE')),C.byref(folder))
            if hr>=0:check(call(dialog,12,[P],folder))
        hr=call(dialog,3,[W.HWND],user.GetForegroundWindow())
        if hr&0xffffffff==0x800704c7:return []
        check(hr);check(call(dialog,27,[C.POINTER(P)],C.byref(items)))
        count=W.DWORD();check(call(items,7,[C.POINTER(W.DWORD)],C.byref(count)));paths=[]
        for i in range(count.value):
            item=P();name=P()
            try:
                check(call(items,8,[W.DWORD,C.POINTER(P)],i,C.byref(item)))
                check(call(item,5,[C.c_uint,C.POINTER(P)],0x80058000,C.byref(name)))
                paths.append(C.wstring_at(name))
            finally:
                if name:ole.CoTaskMemFree(name)
                release(item)
        return paths
    finally:
        release(folder);release(items);release(dialog);ole.CoUninitialize()
