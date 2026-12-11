"""ER diagram built strictly from the FOREIGN KEY constraints of archy_db.sql.
One line = one foreign key: from the parent's id row to the child's FK row.
bar = one, crow's foot = many, circle at the parent end = optional (nullable FK), dashed = logical link without FK."""
import re, subprocess
from PIL import Image, ImageChops, ImageFont
R='F:/Projects/My/Archy/v2'
OUT=R+'/assets/er/'
EDGE=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
F11=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',11); F10=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',10)
F11b=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',11); F12b=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',12)
tw=lambda t,f=F11: f.getlength(t)

sql=open(R+'/archy_db.sql',encoding='utf-8').read()
body=re.sub(r'^--.*$','',sql,flags=re.M)
SCHEMA={}; FKS=[]
for m in re.finditer(r'CREATE TABLE `(\w+)` \((.*?)\) ENGINE',body,re.S):
    name,inner=m.group(1),m.group(2)
    pk=re.search(r'PRIMARY KEY \(([^)]*)\)',inner); pks=set(re.findall(r'`(\w+)`',pk.group(1))) if pk else set()
    fk=re.findall(r'FOREIGN KEY \(`(\w+)`\) REFERENCES `(\w+)` \(`(\w+)`\)',inner)
    fkcols={c for c,_,_ in fk}
    cols=[]
    for cm in re.finditer(r'^\s*`(\w+)` ([A-Z]+(?: UNSIGNED)?(?:\([^)]*\))?)([^,\n]*)',inner,re.M):
        n,t,rest=cm.group(1),cm.group(2).lower().replace('boolean','tinyint(1)'),cm.group(3)
        t='enum' if t.startswith('enum') else t
        if n in ('created_at','updated_at'): continue
        cols.append((n,t,'pk' if n in pks and n=='id' else ('fk' if n in fkcols else ''),'NOT NULL' not in rest and n in fkcols))
    SCHEMA[name]=cols
    for c,p,pc in fk:
        nullable=[x for x in cols if x[0]==c][0][3]
        FKS.append(dict(child=name,col=c,parent=p,pcol=pc,optional=nullable))
RH,HH=17,26
class B: pass
def make(name,x=0,y=0):
    b=B(); b.name=name; b.cols=SCHEMA[name]; b.x=x; b.y=y
    b.w=int(max(tw(name,F12b)+26,max(tw(c[0]+'  ',F11b)+tw(c[1],F10)+36 for c in b.cols)))+4
    b.h=HH+RH*len(b.cols)+8; return b
def rowy(b,col): return b.y+HH+RH*[c[0] for c in b.cols].index(col)+9
def drawbox(b):
    s=f'<rect x="{b.x}" y="{b.y}" width="{b.w}" height="{b.h}" rx="8" fill="#fff" stroke="#3a7ebf" stroke-width="2"/>'
    s+=f'<path d="M{b.x},{b.y+HH} V{b.y+8} Q{b.x},{b.y} {b.x+8},{b.y} H{b.x+b.w-8} Q{b.x+b.w},{b.y} {b.x+b.w},{b.y+8} V{b.y+HH} Z" fill="#3a7ebf"/>'
    s+=f'<text x="{b.x+b.w/2}" y="{b.y+17}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">{b.name}</text>'
    for i,(n,t,k,_) in enumerate(b.cols):
        y=b.y+HH+RH*i+13
        if k=='pk': s+=f'<text x="{b.x+8}" y="{y}" font-size="11" fill="#d4a017">&#9919;</text>'
        if k=='fk': s+=f'<circle cx="{b.x+13}" cy="{y-4}" r="3" fill="#94a3b8"/>'
        s+=f'<text x="{b.x+22}" y="{y}" font-size="11" fill="#111" font-weight="{600 if k else 400}">{n}</text>'
        s+=f'<text x="{b.x+22+tw(n+"  ",F11b if k else F11)}" y="{y}" font-size="10" fill="#777">{t}</text>'
    return s

names=['users','llm_models','llm_model_fixes','projects','ui_windows','use_cases','data_entities','code_links','project_files','generated_documents','verification_jobs','window_transitions','verification_discrepancies']
assert set(names)==set(SCHEMA)
Bx={n:make(n) for n in names}
LEFT_M=78; G23=7*14+46; G34=5*14+46
col2=[Bx['projects'],Bx['llm_models'],Bx['llm_model_fixes'],Bx['users']]
c3names=['ui_windows','use_cases','data_entities','code_links','verification_jobs']
c3=[Bx[n] for n in c3names]
x2=LEFT_M; x3=x2+max(b.w for b in col2)+G23
x4=x3+max(b.w for b in c3)+G34
for b in col2: b.x=x2
for b in c3: b.x=x3
for n in ('window_transitions','project_files','generated_documents','verification_discrepancies'): Bx[n].x=x4
y=20
for b in col2: b.y=y; y+=b.h+50
# column 3 with gaps; column 4 boxes hang in the gaps so that no line crosses a box
gaps=[36,36,36,36]
Uc,Wn,Wt=Bx['use_cases'],Bx['ui_windows'],Bx['window_transitions']
Pf,Gd,Vj,Vd=Bx['project_files'],Bx['generated_documents'],Bx['verification_jobs'],Bx['verification_discrepancies']
def place():
    y=20
    for b,g in zip(c3,gaps+[0]):
        b.y=y; y+=b.h+g
for _ in range(60):
    place()
    g2=(Uc.y+Uc.h+Bx['data_entities'].y)/2          # gap use_cases / data_entities
    g3=(Bx['data_entities'].y+Bx['data_entities'].h+Bx['code_links'].y)/2
    Pf.y=g2-(HH+RH*1+9)                              # project_id row of project_files sits in the gap
    Gd.y=g3-(HH+RH*1+9)
    if Gd.y<Pf.y+Pf.h+30: gaps[2]+=8; continue
    break
Wt.y=Uc.y-RH*[c[0] for c in Wt.cols].index('use_case_id')+RH*0
Wt.y=rowy(Uc,'id')-(HH+RH*[c[0] for c in Wt.cols].index('use_case_id')+9)
Vd.y=Vj.y
# project_files / generated_documents must also clear window_transitions
assert Pf.y>=Wt.y+Wt.h+10,(Pf.y,Wt.y+Wt.h)

lines=[]; sym=[]
def fkc(child,col): return [f for f in FKS if f['child']==child and f['col']==col][0]
def route(pts,dash=False):
    d='M'+' L'.join(f'{x},{y}' for x,y in pts)
    lines.append(f'<path d="{d}" fill="none" stroke="#475569" stroke-width="1.4"'+(' stroke-dasharray="5 4"' if dash else '')+'/>')
def one(x,y,dirn,optional):
    sym.append(f'<line x1="{x+dirn*9}" y1="{y-6}" x2="{x+dirn*9}" y2="{y+6}" stroke="#1e293b" stroke-width="1.6"/>')
    if optional: sym.append(f'<circle cx="{x+dirn*17}" cy="{y}" r="4" fill="#fff" stroke="#1e293b" stroke-width="1.4"/>')
def many(x,y,dirn):
    for dy in (-6,0,6): sym.append(f'<line x1="{x}" y1="{y+dy}" x2="{x+dirn*12}" y2="{y}" stroke="#1e293b" stroke-width="1.5"/>')
Pj=Bx['projects']; Us=Bx['users']; Lm=Bx['llm_models']; Fx=Bx['llm_model_fixes']
# ---- brackets on the left edge of column 2 ----
def bracket(par,col,child,chan_k):
    f=fkc(child,col); P=Bx[par]; C=Bx[child]
    xp,yp=P.x,rowy(P,'id'); xc,yc=C.x,rowy(C,col); xch=x2-18-16*chan_k
    route([(xp,yp),(xch,yp),(xch,yc),(xc,yc)]); one(xp,yp,-1,f['optional']); many(xc,yc,-1)
bracket('llm_models','llm_model_id','projects',0)
bracket('llm_models','model_id','llm_model_fixes',0)
bracket('users','applied_by_user_id','llm_model_fixes',0)
bracket('users','user_id','projects',1)
# ---- projects -> children (fan), lower children turn closer to projects ----
kids=[(n,'project_id') for n in ('ui_windows','use_cases','data_entities','code_links','project_files','generated_documents','verification_jobs')]
kids.sort(key=lambda k: rowy(Bx[k[0]],k[1]))
xp,yp=Pj.x+Pj.w,rowy(Pj,'id')
for i,(n,col) in enumerate(kids):
    C=Bx[n]; xc,yc=C.x,rowy(C,col); xch=Pj.x+Pj.w+22+14*(len(kids)-1-i)
    route([(xp,yp),(xch,yp),(xch,yc),(xc,yc)]); many(xc,yc,+1)
one(xp,yp,+1,False)
# ---- ui_windows / use_cases -> window_transitions ----
g3x=x3+max(b.w for b in c3); chan=[g3x+22+14*k for k in range(5)]
for k,col in enumerate(('from_window_id','to_window_id')):
    xp,yp=Wn.x+Wn.w,rowy(Wn,'id'); xc,yc=Wt.x,rowy(Wt,col)
    route([(xp,yp),(chan[k],yp),(chan[k],yc),(xc,yc)]); many(xc,yc,+1)
one(Wn.x+Wn.w,rowy(Wn,'id'),+1,False)
f=fkc('window_transitions','use_case_id'); xp,yp=Uc.x+Uc.w,rowy(Uc,'id'); xc,yc=Wt.x,rowy(Wt,'use_case_id')
route([(xp,yp),(xc,yc)] if abs(yp-yc)<1 else [(xp,yp),(chan[2],yp),(chan[2],yc),(xc,yc)]); one(xp,yp,+1,True); many(xc,yc,+1)
# ---- verification_jobs -> verification_discrepancies ----
xp,yp=Vj.x+Vj.w,rowy(Vj,'id'); xc,yc=Vd.x,rowy(Vd,'verification_job_id')
route([(xp,yp),(chan[3],yp),(chan[3],yc),(xc,yc)] if abs(yp-yc)>1 else [(xp,yp),(xc,yc)]); one(xp,yp,+1,False); many(xc,yc,+1)
# ---- logical link without FK: ui_windows.use_case_ids -> table use_cases (header), N:M ----
xa,ya=Wn.x+Wn.w,rowy(Wn,'use_case_ids'); xb,yb=Uc.x+Uc.w,Uc.y+13
route([(xa,ya),(chan[4],ya),(chan[4],yb),(xb,yb)],dash=True)
sym.append(f'<text x="{chan[4]+4}" y="{(ya+yb)/2}" font-size="10" fill="#475569" font-weight="700">N:M</text>')
drawn=len(lines)-1
assert drawn==len(FKS),(drawn,len(FKS))

# legend
W=int(x4+max(b.w for b in (Wt,Pf,Gd,Vd)))+20
H=int(max(b.y+b.h for b in Bx.values()))+20
legend=''
svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" font-family="Arial,Helvetica,sans-serif"><rect width="100%" height="100%" fill="#fff"/>{"".join(lines)}{"".join(drawbox(b) for b in Bx.values())}{"".join(sym)}{legend}</svg>'
p=OUT+'er_v3.html'; open(p,'w',encoding='utf-8').write(f'<!DOCTYPE html><html><body style="margin:0">{svg}</body></html>')
raw=OUT+'er_v3_raw.png'
subprocess.run([EDGE,'--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=2',f'--screenshot={raw}',f'--window-size={W},{H}','file:///'+p],capture_output=True,timeout=90)
im=Image.open(raw).convert('RGB'); bb=ImageChops.difference(im,Image.new('RGB',im.size,(255,255,255))).getbbox()
im=im.crop((max(bb[0]-8,0),max(bb[1]-8,0),bb[2]+8,bb[3]+8)); im.save(OUT+'er_full.png'); print('ER',im.size,'FK drawn',drawn)
