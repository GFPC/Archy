import re
s=open('F:/Projects/My/Archy/v2/archy_db.sql',encoding='utf-8').read()
body=re.sub(r'^--.*$','',s,flags=re.M)
tables={}
for m in re.finditer(r'CREATE TABLE `(\w+)` \((.*?)\) ENGINE',body,re.S):
    tables[m.group(1)]=re.findall(r'^\s*`(\w+)` ',m.group(2),re.M)
print(len(tables),'tables:',list(tables))
for m in re.finditer(r'FOREIGN KEY \(`(\w+)`\)\s+REFERENCES `(\w+)` \(`(\w+)`\)',body):
    t=re.findall(r'CREATE TABLE `(\w+)`',body[:m.start()])[-1]
    assert m.group(1) in tables[t],(t,m.group(1))
    assert m.group(3) in tables[m.group(2)],m.groups()
BS=chr(92)
def scan(txt, want_rows):
    out=[];depth=0;q=False;cur='';i=0
    while i<len(txt):
        c=txt[i]
        if q:
            cur+=c
            if c==BS: cur+=txt[i+1]; i+=1
            elif c=="'":
                if i+1<len(txt) and txt[i+1]=="'": cur+="'"; i+=1
                else: q=False
        else:
            if c=="'": q=True; cur+=c
            elif want_rows:
                if c=='(':
                    if depth==0: cur=''
                    else: cur+=c
                    depth+=1
                elif c==')':
                    depth-=1
                    if depth==0: out.append(cur)
                    else: cur+=c
                elif depth>0: cur+=c
            else:
                if c=='(': depth+=1; cur+=c
                elif c==')': depth-=1; cur+=c
                elif c==',' and depth==0: out.append(cur.strip()); cur=''
                else: cur+=c
        i+=1
    if not want_rows and cur.strip(): out.append(cur.strip())
    return out
pos=0
for m in re.finditer(r'INSERT INTO `(\w+)` \(([^)]*)\) VALUES',body):
    t=m.group(1); cols=[c.strip(' `\n') for c in m.group(2).split(',')]
    assert all(c in tables[t] for c in cols),(t,[c for c in cols if c not in tables[t]])
    # statement end: first ';' outside quotes after m.end()
    i=m.end(); q=False
    while True:
        c=body[i]
        if q:
            if c==BS: i+=1
            elif c=="'":
                if body[i+1]=="'": i+=1
                else: q=False
        else:
            if c=="'": q=True
            elif c==';': break
        i+=1
    rows=scan(body[m.end():i],True)
    bad=[len(scan(r,False)) for r in rows if len(scan(r,False))!=len(cols)]
    print(t,len(rows),'rows,',len(cols),'cols',('BAD '+str(bad)) if bad else 'ok')
