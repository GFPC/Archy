"""Cross-file consistency checks for v2 (doc.docx, screens.html, archy_db.sql, drawio, images)."""
import re, html, hashlib, io, sys
import docx
R='F:/Projects/My/Archy/v2'
d=docx.Document(R+'/doc.docx'); P=d.paragraphs
sc=open(R+'/assets/screens.html',encoding='utf-8').read()
sql=open(R+'/archy_db.sql',encoding='utf-8').read()
def vis(htmltext):
    t=re.sub(r'<style>.*?</style>','',htmltext,flags=re.S)
    t=re.sub(r'<script.*?</script>','',t,flags=re.S)
    t=re.sub(r'<[^>]+>','\n',t)
    return html.unescape(t)
screen_text=vis(sc)
norm=lambda x:re.sub(r'\s+',' ',x).strip()
SCR=norm(screen_text)

print('=== 1. doc quotes not found on any screen (candidates: messages, statuses) ===')
seen=set()
for i,p in enumerate(P):
    if i<42: continue
    for q in re.findall(r'«([^»]+)»',p.text):
        q=q.strip()
        if q in seen: continue
        seen.add(q)
        if norm(q.rstrip('.')) not in SCR: print('  ',i,'«'+q+'»')

print('=== 2. screen buttons / tabs not mentioned in the doc ===')
doc_text=norm(' '.join(p.text for p in P))
blocks=re.split(r'(?=<div class="screen-container" id=)',sc)[1:]
for b in blocks:
    sid=re.search(r'id="([^"]+)"',b).group(1)
    if sid.startswith('screen-alt'): continue
    for m in re.finditer(r'<button[^>]*>([^<]+)</button>',b):
        t=norm(html.unescape(m.group(1)))
        if t and t not in doc_text: print('  ',sid,'button',repr(t))

print('=== 3. figure captions vs screen labels ===')
caps={int(m.group(1)):m.group(2) for p in P for m in [re.match(r'Рисунок (\d+) - (.*)',p.text)] if m}
labs={int(m.group(1)):m.group(2) for m in re.finditer(r'<span>Рисунок (\d+) – ([^<]*)</span>',sc)}
for n in sorted(set(caps)|set(labs)):
    print('  ',n,'| doc:',caps.get(n),'| screens:',labs.get(n))

print('=== 4. images in the doc vs rendered PNGs ===')
ips=[(i,p) for i,p in enumerate(P) if 'graphic' in p._p.xml]
fig_of={}
for i,p in ips:
    cap=P[i+1].text; m=re.match(r'Рисунок (\d+)',cap)
    rid=re.search(r'r:embed="(\w+)"',p._p.xml).group(1)
    fig_of[int(m.group(1))]=d.part.related_parts[rid].blob
import os
def sha(b): return hashlib.sha1(b).hexdigest()[:10]
for n,blob in sorted(fig_of.items()):
    path=None
    if 3<=n<=18: path=f'{R}/assets/screens/{n:02d}.png'
    elif n==2: path=R+'/assets/screens/map_of_windows.png'
    elif n==19: path=R+'/assets/er/er_full.png'
    if path and os.path.exists(path):
        same=sha(open(path,'rb').read())==sha(blob)
        print('  fig',n,'OK' if same else 'DIFFERENT from '+os.path.basename(path))
    else: print('  fig',n,'(no source file)')

print('=== 5. SQL vs screens: titles / names ===')
uc_sql=re.findall(r"\((\d), 1, '(UC-\d+)', '([^']+)', '([^']+)'",sql)
for _,code,title,actor in uc_sql:
    full=f'{code} {title}'
    in_scr=[ (full in SCR), (f'{code}: {title}' in SCR) ]
    print('  ',full,'| screens exact:',any(in_scr))
wins=re.findall(r"\(\d, 1, '([^']+)', '/storage/models",sql)
for w in wins: print('   window',w,'| on screens:',w in SCR)
print('=== 6. SQL enum / status words vs screens ===')
for w in ['ЗАПОЛНЕН','ЧЕРНОВИК','ПОДТВЕРЖДЕНО','ПРЕДЛОЖЕНО','НЕ НАЙДЕНО','СООТВЕТСТВУЕТ','РАСХОЖДЕНИЕ','НЕ РЕАЛИЗОВАНО','ДОСТУПНА','СБОЙ']:
    print('  ',w,'on screens:',w in SCR,'| in sql comments:',w in sql)
