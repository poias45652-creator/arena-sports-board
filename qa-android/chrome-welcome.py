"""Dismiss Chrome's standard welcome screen on a clean AVD. No account sign-in."""
import re
import subprocess
import time
import xml.etree.ElementTree as ET

def device(*args):
    return subprocess.run(['adb','shell',*args], capture_output=True, text=True, timeout=15).stdout

labels = ['use without an account', 'continue without an account', 'accept & continue',
          'accept and continue', 'no thanks', 'no, thanks', 'skip', 'got it', 'maybe later']
for step in range(14):
    device('uiautomator','dump','/sdcard/xz-qa-screen.xml')
    raw = device('cat','/sdcard/xz-qa-screen.xml')
    if not raw.lstrip().startswith('<?xml'):
        time.sleep(1)
        continue
    nodes=list(ET.fromstring(raw).iter('node'))
    chosen=None
    for label in labels:
        chosen=next((el for el in nodes if el.get('package')=='com.android.chrome'
            and el.get('enabled')=='true' and label in [el.get('text','').strip().lower(),el.get('content-desc','').strip().lower()]),None)
        if chosen is not None:
            break
    if chosen is None:
        if any(el.get('resource-id','').endswith(('/url_bar','/toolbar','/location_bar','/tab_switcher_button')) for el in nodes):
            break
        time.sleep(1)
        continue
    x1,y1,x2,y2=map(int,re.findall(r'\d+',chosen.get('bounds')))
    device('input','tap',str((x1+x2)//2),str((y1+y2)//2))
    time.sleep(1.5)
