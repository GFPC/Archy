"""v2b: business-logic audit fixes in the mock-ups:
   - several alternative scenarios per use case, delete button (editor)
   - optional condition of a transition (map)
   - project section tabs on all project windows
   - export window and LLM settings wording"""
import re
F='F:/Projects/My/Archy/v2/assets/screens.html'
s=open(F,encoding='utf-8').read()
def rep(a,b,n=1):
    global s
    assert s.count(a)==n,(a[:70],s.count(a)); s=s.replace(a,b)

# ---- editor: several alternative scenarios + delete ----
old=('<div class="form-group"><label class="form-label">Альтернативный сценарий</label><textarea class="form-input" rows="2">'
     'Адрес не указан: выводится сообщение об ошибке.</textarea></div>')
def alt(cond,text):
    return (f'<div style="border:1px solid #e2e8f0;border-radius:6px;padding:8px 10px;margin-bottom:8px;background:#f8fafc">'
            f'<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px"><input type="text" class="form-input" style="height:30px;font-size:12px" value="{cond}">'
            f'<span style="color:#94a3b8;font-size:16px">&times;</span></div>'
            f'<textarea class="form-input" rows="1" style="font-size:12px">{text}</textarea></div>')
new=('<div class="form-group"><label class="form-label">Альтернативные сценарии</label>'
     +alt('Условие: адрес не указан','Система выводит сообщение об ошибке.')
     +alt('Условие: адрес вне зоны доставки','Система выводит сообщение, заявка не создаётся.')
     +'<button class="btn btn-secondary" style="height:32px;padding:0 12px;font-size:12px">+ Альтернативный сценарий</button></div>')
rep(old,new)
rep('''<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px">
          <button class="btn btn-secondary">+ Добавить прецедент</button><button class="btn btn-primary">Сохранить прецедент</button></div>''',
    '''<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-top:16px">
          <button class="btn btn-secondary">+ Добавить прецедент</button><button class="btn btn-secondary">Удалить прецедент</button><button class="btn btn-primary">Сохранить прецедент</button></div>''')

# ---- map: optional condition ----
rep('''<div class="form-group"><label class="form-label">Прецедент</label><select class="form-select"><option>UC-01 Создание заявки</option></select></div>
            <button class="btn btn-secondary" style="width:100%;height:34px">Удалить переход</button>''',
    '''<div class="form-group"><label class="form-label">Условие</label><input type="text" class="form-input" placeholder="Если переход не всегда" style="font-size:12px"></div>
            <div class="form-group"><label class="form-label">Прецедент</label><select class="form-select"><option>UC-01 Создание заявки</option></select></div>
            <button class="btn btn-secondary" style="width:100%;height:34px">Удалить переход</button>''')

# ---- export window / LLM settings ----
rep('Просмотр и экспорт сгенерированного ТЗ','Экспорт ТЗ',n=s.count('Просмотр и экспорт сгенерированного ТЗ'))
rep('<label class="form-label">Основной провайдер</label>','<label class="form-label">Провайдер</label>')

# ---- project section tabs ----
TABS=['Прецеденты','Окна','Переходы','Данные','Проверка','Каркас','Верификация','Из кода','Экспорт']
ACTIVE={6:'Прецеденты',7:'Окна',8:'Переходы',9:'Данные',10:'Проверка',11:'Каркас',12:'Верификация',13:'Верификация',14:'Верификация',15:'Из кода',16:'Экспорт'}
def bar(active):
    tabs=''.join(f'<div class="tab{" on" if t==active else ""}" style="padding:7px 9px;font-size:11.5px;white-space:nowrap">{t}</div>' for t in TABS)
    return f'<div class="tabs" style="gap:0;margin:0 0 14px 0;overflow:hidden">{tabs}</div>\n'
for n,act in ACTIVE.items():
    a=s.index(f'id="screen{n}"'); b=s.find('\n  <div class="screen-container"',a); b=b if b!=-1 else len(s)
    seg=s[a:b]
    k=seg.index('<div class="window-body">')+len('<div class="window-body">')
    if 'class="tabs" style="gap:0' in seg: continue
    seg=seg[:k]+'\n'+bar(act)+seg[k:].lstrip('\n')
    s=s[:a]+seg+s[b:]
open(F,'w',encoding='utf-8').write(s)
print('ok',s.count('<div'),s.count('</div>'))
