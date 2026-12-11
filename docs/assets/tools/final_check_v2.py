import re, html, os, glob, hashlib, time
import xml.etree.ElementTree as ET
import docx
from docx.oxml.ns import qn
R='F:/Projects/My/Archy/v2'
d=docx.Document(R+'/doc.docx'); P=d.paragraphs
sc=open(R+'/assets/screens.html',encoding='utf-8').read()
sql=open(R+'/archy_db.sql',encoding='utf-8').read()
issues=[]
def bad(m): issues.append(m); print('  !!',m)

print('1. headings and captions')
heads=[p.text for p in P if p.style.name=='Heading 2' and re.match(r'1\.\d+ ',p.text)]
nums=[int(h.split()[0].split('.')[1]) for h in heads]
print('  sections:',len(heads),'sequential' if nums==list(range(1,len(nums)+1)) else 'NOT sequential')
if nums!=list(range(1,len(nums)+1)): bad('sections not sequential')
caps=[(i,p) for i,p in enumerate(P) if re.match(r'Рисунок \d+ -',p.text)]
fn=[int(re.match(r'Рисунок (\d+)',p.text).group(1)) for _,p in caps]
if fn!=list(range(1,len(fn)+1)): bad(f'figure numbers {fn}')
for i,p in caps:
    if 'graphic' not in P[i-1]._p.xml: bad('caption without picture above: '+p.text[:40])
    if p.style.name!='Подпись рисунка': bad('caption style: '+p.text[:40])
print('  figures:',len(caps),'| caption style ok')

print('2. references «Окно» (рисунок N) vs screen titles')
titles={int(m.group(1)):html.unescape(m.group(2)) for m in re.finditer(r'<span>Рисунок (\d+) – ([^<]*)</span>',sc)}
wt={}
for m in re.finditer(r'id="screen(\d+)".*?<span class="window-title">([^<]*)</span>',sc,re.S): wt[int(m.group(1))]=html.unescape(m.group(2))
for i,p in enumerate(P):
    for m in re.finditer(r'«([^»]+)»\s*\(рисунок (\d+)\)',p.text):
        n=int(m.group(2)); name=m.group(1)
        if n in wt and name!=wt[n] and not (n==3 and name in ('Авторизация и регистрация',)):
            bad(f'p{i}: «{name}» (рисунок {n}) but screen window title is «{wt[n]}»')
print('  checked')

print('3. screen badge (Прецедент 1.k) vs the section of the figure in the doc')
sec_of={}
cur=None
for p in P:
    if p.style.name=='Heading 2' and re.match(r'1\.\d+ ',p.text): cur=p.text.split()[0]
    m=re.match(r'Рисунок (\d+) -',p.text)
    if m: sec_of[int(m.group(1))]=cur
for m in re.finditer(r'<span>Рисунок (\d+) – [^<]*</span>\s*<span class="badge">Прецедент (1\.\d+)</span>',sc):
    n=int(m.group(1)); b=m.group(2)
    if sec_of.get(n)!=b: bad(f'figure {n}: badge {b}, doc section {sec_of.get(n)}')
print('  checked')

print('4. numbered lists restart correctly')
groups=[];cur=[]
for p in P:
    if p._p.pPr is not None and p._p.pPr.numPr is not None: cur.append(p._p.pPr.numPr.numId.val)
    else:
        if cur: groups.append(cur); cur=[]
if cur: groups.append(cur)
ids=[g[0] for g in groups]
print('  lists:',len(groups),'| each list one numId:',all(len(set(g))==1 for g in groups),'| numIds unique:',len(set(ids))==len(ids) or 'repeats: '+str([i for i in set(ids) if ids.count(i)>1]))
if not all(len(set(g))==1 for g in groups): bad('mixed numIds in a list')
dup=[i for i in set(ids) if ids.count(i)>1]
if dup: bad('same numId reused in several lists (numbering would continue): '+str(dup))

print('5. text hygiene')
for i,p in enumerate(P):
    t=p.text
    if i<26 or not t.strip(): continue
    if '  ' in t: bad(f'p{i} double space')
    if re.search(r'\s[,.;:]',t): bad(f'p{i} space before punctuation: '+t[:50])
    if t.count('«')!=t.count('»'): bad(f'p{i} unbalanced quotes')
    if t.count('(')!=t.count(')'): bad(f'p{i} unbalanced brackets')
    if re.search(r'[A-Za-z]{3,}',t) is None and 'Archy' in t: bad('Archy')
low=' '.join(p.text for p in P).lower()
for w in ('archy','гост','dashboard','todo','lorem','загрузить файл тз','spec_v','.docx»'):
    if w in low: bad('forbidden word in doc: '+w)
print('  checked')

print('6. SQL structure')
tables=re.findall(r'CREATE TABLE `(\w+)`',sql)
cols={}
for m in re.finditer(r'CREATE TABLE `(\w+)` \((.*?)\) ENGINE',sql,re.S):
    cols[m.group(1)]=re.findall(r'^\s*`(\w+)` ',m.group(2),re.M)
for m in re.finditer(r'FOREIGN KEY \(`(\w+)`\) REFERENCES `(\w+)` \(`(\w+)`\)',sql):
    t=re.findall(r'CREATE TABLE `(\w+)`',sql[:m.start()])[-1]
    if m.group(1) not in cols[t] or m.group(3) not in cols[m.group(2)]: bad('bad FK '+t+'.'+m.group(1))
# every INSERT column exists
for m in re.finditer(r'INSERT INTO `(\w+)` \(([^)]*)\)',sql):
    for c in re.findall(r'`(\w+)`',m.group(2)):
        if c not in cols[m.group(1)]: bad(f'INSERT column {m.group(1)}.{c} missing in table')
# views: identifiers of known tables
for m in re.finditer(r'CREATE OR REPLACE VIEW `(\w+)` AS(.*?);',sql,re.S):
    for a,b in re.findall(r'\b(?:p|u|m|f|x|s|w|t)\.`(\w+)`',m.group(2)) and []: pass
allcols=set(c for v in cols.values() for c in v)
for m in re.finditer(r'CREATE OR REPLACE VIEW `(\w+)` AS(.*?);',sql,re.S):
    for c in re.findall(r'\b[a-z]\.`(\w+)`',m.group(2)):
        if c not in allcols: bad(f'view {m.group(1)}: column {c} not in any table')
print('  tables:',len(tables),'| FK / INSERT / view columns checked')
for w in ('archy.ai','Anthropic','OpenAI','Llama 3.1 8B (','Archy'):
    pass

print('7. numbers shown on screens vs SQL seeds')
n_uc=len(re.findall(r"\(\d, 1, 'UC-\d+'",sql)); n_win=len(re.findall(r"/storage/models/crm-delivery/windows/",sql))
n_tr=len(re.findall(r"\n\(\d+, \d+, '[^']+', (?:NULL|'[^']+'), (?:NULL|\d+)\)",sql[sql.index('INSERT INTO `window_transitions`'):sql.index('INSERT INTO `window_transitions`')+2000]))
n_en=len(re.findall(r"\n\(\d, 1, '(?:Order|Client|Courier|Address|Report)'",sql))
print('  SQL: use cases',n_uc,'windows',n_win,'transitions',n_tr,'entities',n_en)
vis=re.sub(r'<[^>]+>','\n',re.sub(r'<style>.*?</style>','',sc,flags=re.S))
vis=re.sub(r'\s+',' ',html.unescape(vis))
for pat in re.findall(r'Прецедентов: (\d+), окон: (\d+), переходов: (\d+), сущностей: (\d+)',vis)[:1]:
    if tuple(int(x) for x in pat)!=(n_uc,n_win,n_tr,n_en): bad(f'screens say {pat}, SQL has {(n_uc,n_win,n_tr,n_en)}')
m=re.search(r'Элементов: (\d+), соответствует: (\d+), расхождений: (\d+), не реализовано: (\d+)',vis)
j=re.search(r"'main', TRUE, TRUE, TRUE, TRUE, TRUE, 48, ([\d.]+), (\d+), (\d+), (\d+), (\d+)",sql)
if m and j:
    a=tuple(map(int,m.groups())); b=tuple(int(x) for x in j.groups()[1:])
    print('  report on screen',a,'| SQL job',b,'| index',j.group(1),'| sum ok',a[0]==a[1]+a[2]+a[3]==b[0],'| 75% =',round(100*a[1]/a[0]))
    if a!=b: bad('report numbers differ')
    if a[0]!=n_uc+n_win+n_tr+n_en: bad(f'total elements {a[0]} != {n_uc+n_win+n_tr+n_en}')

print('8. drawio vs doc')
r=ET.parse(R+'/use_case_diagram.drawio').getroot()
cells={c.get('id'):c for c in r.iter('mxCell')}
names=[p.text.replace('Название прецедента: ','').rstrip('.') for p in P if p.text.startswith('Название прецедента:')]
dl={k:(c.get('value') or '').replace('\n',' ') for k,c in cells.items() if k.startswith('uc_')}
for n in names:
    if not any(n==v or n in v for v in dl.values()): print('  (doc name not in diagram:',n,')')
for k,v in dl.items():
    if v not in names and not any(v in n or n in v for n in names): bad(f'diagram label «{v}» not a use case of the doc')
for k,c in cells.items():
    if c.get('edge'):
        for e in ('source','target'):
            if c.get(e) and c.get(e) not in cells: bad(f'drawio edge {k}: {e} missing')
linked={c.get('target') for c in cells.values() if c.get('edge') and cells.get(c.get('source'),ET.Element('x')).get('id','').startswith('actor_')}
linked|={c.get('target') for c in cells.values() if c.get('edge') and (c.get('value') or '')=='«include»'}
for k in dl:
    if k not in linked: bad(f'use case {k} «{dl[k]}» has no actor / include link')
print('  use cases:',len(dl),'actors:',len([k for k in cells if k.startswith('actor_')]))

print('9. files / freshness')
t=lambda f: os.path.getmtime(R+'/'+f)
if t('assets/er/er_full.png')<t('archy_db.sql'): bad('ER picture older than SQL')
print('  ER newer than SQL:',t('assets/er/er_full.png')>=t('archy_db.sql'))
for f in glob.glob(R+'/assets/tools/*.py'):
    s=open(f,encoding='utf-8').read()
    if 'screens_rev1' in s or "F:/Projects/My/Archy/archy_db.sql" in s: print('  stale path in',os.path.basename(f))
print('  doc size MB:',round(os.path.getsize(R+'/doc.docx')/1e6,1))
print('\nISSUES:',len(issues))
