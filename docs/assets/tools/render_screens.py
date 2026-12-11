import re, subprocess
from PIL import Image, ImageChops
OUT='F:/Projects/My/Archy/v2/assets/screens/work/'
import os; os.makedirs(OUT,exist_ok=True)
EDGE=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
SRC=open('F:/Projects/My/Archy/v2/assets/screens.html',encoding='utf-8').read()
CSS=re.search(r'<style>(.*?)</style>',SRC,re.S).group(1)
def window(id_):
    s=SRC.index(f'id="{id_}"'); s=SRC.index('<div class="mockup-window">',s)
    c1=SRC.find('\n  <!--',s); c2=SRC.find('\n  <div class="screen-container"',s)
    cands=[x for x in (c1,c2) if x!=-1]; e=min(cands) if cands else SRC.index('</body>')
    blk=SRC[s:e].rstrip(); return blk[:blk.rindex('</div>')].rstrip()
import sys
for n in ([int(a) for a in sys.argv[1:]] or range(3,19)):
    MW=880 if n==8 else 680
    html=f'<!DOCTYPE html><html><head><meta charset="UTF-8"><style>{CSS}body{{background:#fff;padding:12px}}.screen-container{{max-width:{MW}px;margin:0}}.mockup-window{{box-shadow:none!important}}</style></head><body><div class="screen-container">{window(f"screen{n}")}</div></body></html>'
    p=OUT+f's{n}.html'; open(p,'w',encoding='utf-8').write(html)
    raw=OUT+f's{n}_raw.png'
    subprocess.run([EDGE,'--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=2',f'--screenshot={raw}',f'--window-size={MW+40},1900','file:///'+p],capture_output=True,timeout=90)
    im=Image.open(raw).convert('RGB'); bb=ImageChops.difference(im,Image.new('RGB',im.size,(255,255,255))).getbbox()
    im=im.crop((max(bb[0]-4,0),max(bb[1]-4,0),bb[2]+4,bb[3]+4)); im.save(OUT+f's{n}.png'); im.save(OUT+f'../{n:02d}.png'); print(n,im.size)
