"""Two-level project navigation (Модель ТЗ / Работа с кодом / Экспорт) + stepper for verification windows."""
import re
F='F:/Projects/My/Archy/v2/assets/screens.html'
s=open(F,encoding='utf-8').read()

TOP=['Модель ТЗ','Работа с кодом','Экспорт']
SUB={'Модель ТЗ':['Прецеденты','Окна','Переходы','Данные','Проверка'],
     'Работа с кодом':['Каркас','Верификация','Обратное проектирование'],
     'Экспорт':[]}
WHERE={6:('Модель ТЗ','Прецеденты'),7:('Модель ТЗ','Окна'),8:('Модель ТЗ','Переходы'),9:('Модель ТЗ','Данные'),10:('Модель ТЗ','Проверка'),
       11:('Работа с кодом','Каркас'),12:('Работа с кодом','Верификация'),13:('Работа с кодом','Верификация'),14:('Работа с кодом','Верификация'),
       15:('Работа с кодом','Обратное проектирование'),16:('Экспорт',None)}
STEP={12:1,13:2,14:3}
def nav(top,sub,step):
    t=''.join(f'<div class="tab{" on" if x==top else ""}" style="padding:7px 14px;font-size:13px;font-weight:700;white-space:nowrap">{x}</div>' for x in TOP)
    out=f'<div class="tabs" style="gap:0;margin:0 0 10px 0">{t}</div>\n'
    if sub:
        pills=''.join(
            f'<div style="padding:4px 11px;border-radius:14px;font-size:11.5px;white-space:nowrap;'
            +('background:#dbeafe;color:#1d4ed8;font-weight:700' if x==sub else 'background:#f1f5f9;color:#475569')+f'">{x}</div>' for x in SUB[top])
        out+=f'<div style="display:flex;gap:6px;margin:0 0 14px 0">{pills}</div>\n'
    if step:
        names=['Запуск','Сопоставление','Отчёт']
        items=[]
        for i,n in enumerate(names,1):
            on=i==step; done=i<step
            col='#1d4ed8' if on else ('#16a34a' if done else '#94a3b8')
            circ=(f'<span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;'
                  f'background:{"#2563eb" if on else ("#16a34a" if done else "#e2e8f0")};color:{"#fff" if (on or done) else "#64748b"};font-size:10.5px;font-weight:700">{i}</span>')
            items.append(f'<span style="display:inline-flex;align-items:center;gap:5px;color:{col};font-weight:{700 if on else 400}">{circ}{n}</span>')
        out+=('<div style="display:flex;align-items:center;gap:8px;font-size:11.5px;margin:-4px 0 14px 0;padding:6px 10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px">'
              +'<span style="color:#cbd5e1">&rsaquo;</span>'.join(items)+'</div>\n')
    return out
for n,(top,sub) in WHERE.items():
    a=s.index(f'id="screen{n}"'); b=s.find('\n  <div class="screen-container"',a); b=b if b!=-1 else len(s)
    seg=s[a:b]
    m=re.search(r'<div class="tabs" style="gap:0;margin:0 0 14px 0;overflow:hidden">.*?</div>\n(?=\s*(?:<|\S))',seg,re.S)
    assert m,n
    # the old bar is the first element of the window body: cut up to the end of its container
    k=seg.index('<div class="window-body">')+len('<div class="window-body">')
    end=seg.index('</div>\n',seg.index('class="tabs"'))
    # the old bar contains nested divs: find its closing by counting
    i=seg.index('<div class="tabs"'); depth=0; j=i
    for mm in re.finditer(r'<div\b|</div>',seg[i:]):
        depth+= 1 if mm.group(0)=='<div' else -1
        if depth==0: j=i+mm.end(); break
    seg=seg[:i]+nav(top,sub,STEP.get(n)).rstrip('\n')+seg[j:]
    s=s[:a]+seg+s[b:]
open(F,'w',encoding='utf-8').write(s)
print('nav ok',s.count('<div'),s.count('</div>'),'Из кода' in re.sub(r'<style>.*?</style>','',s,flags=re.S))
