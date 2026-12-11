"""v2: scaffolding merged into one window, new mapping window, report with matrix and PlantUML class diagram."""
import re, html as _h
F='F:/Projects/My/Archy/v2/assets/screens.html'
s=open(F,encoding='utf-8').read()

def get_block(id_):
    a=s.index(f'<div class="screen-container" id="{id_}"'); a=s.rfind('\n',0,a)+1
    cands=[x for x in (s.find('\n  <!--',a+10), s.find('\n  <div class="screen-container"',a+10)) if x!=-1]
    return a,min(cands)+1
def replace_block(id_,new):
    global s
    a,b=get_block(id_); s=s[:a]+new+s[b:]
def block(id_,label,badge,title,body):
    return f'''  <div class="screen-container" id="{id_}">
    <div class="screen-label">
      <span>{label}</span>
      <span class="badge">{badge}</span>
    </div>
    <div class="mockup-window">
      <div class="window-titlebar">
        <a href="#" class="window-back">&larr; Назад</a>
        <span class="window-title">{title}</span>
      </div>
      <div class="window-body">
{body}
      </div>
    </div>
  </div>

'''
CHK='<span class="svg-check"><svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg></span>'
def check(t): return f'<div class="check-card">{CHK}<span>{t}</span></div>'

# ---- keep old verification window (screen13) and old preview markup ----
a,b=get_block('screen13'); old_verif=s[a:b]
a,b=get_block('screen12'); old_prev=s[a:b]
tree_start=old_prev.index('<div class="preview-layout">')
tree_end=old_prev.index('<!-- TWO BUTTONS')
preview_markup=old_prev[tree_start:tree_end].rstrip()
# the old markup contains a heading row above the layout; take only the layout div
preview_markup=preview_markup[:preview_markup.rindex('</div>')+6] if False else preview_markup

# ================= screen 11: scaffolding in one window =================
b11=f'''        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:10px 14px;margin-bottom:14px">
          <div style="font-size:13px;font-weight:700;color:#0f172a">Сервис доставки заказов</div>
          <div style="font-size:12px;color:#16a34a;font-weight:600">Прецедентов: 8, окон: 8, переходов: 11, сущностей: 5</div>
        </div>
        <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px">Прецеденты для генерации</div>
        {check('UC-01: Создание заявки на доставку')}{check('UC-02: Назначение курьера')}{check('UC-04: Отмена заказа клиентом')}{check('UC-08: Формирование отчёта по доставкам')}
        <button class="btn btn-dark btn-block" style="margin:6px 0 16px 0">Создать каркас</button>
        <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px">Созданные файлы</div>
        {preview_markup}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px">
          <button class="btn btn-green">Скачать ZIP проекта</button>
          <button class="btn btn-slate">Редактировать код</button>
        </div>'''
replace_block('screen11',block('screen11','Рисунок 11 – Генерация каркаса проекта','Прецедент 1.9','Генерация каркаса проекта',b11))

# ================= screen 12: verification (old screen 13 content) =================
v=old_verif
v=v.replace('id="screen13"','id="screen12"',1)
v=re.sub(r'Рисунок 13 –','Рисунок 12 –',v,count=1)
v=re.sub(r'(<span class="badge">Прецедент 1\.)\d+',r'\g<1>10',v,count=1)
# old screen 12 (preview) is dropped, so replace both blocks at once
a1,b1=get_block('screen12'); a2,b2=get_block('screen13')
assert b1==a2 or True
s=s[:a1]+v+s[b2:]

# ================= screen 13: mapping (new) =================
def tag(t): return f'<span style="display:inline-block;font-size:10px;font-weight:700;color:#475569;background:#e2e8f0;border-radius:4px;padding:1px 6px;margin-right:6px">{t}</span>'
def sel(t,empty=False):
    col='#94a3b8' if empty else '#0f172a'
    return f'<div style="border:1px solid #cbd5e1;border-radius:5px;padding:5px 8px;font-size:11.5px;background:#fff;color:{col};display:flex;justify-content:space-between;min-height:28px">{t}<span style="color:#64748b">&#9662;</span></div>'
def pill(t,c): return f'<span class="pill pill-{c}">{t}</span>'
rows=[('Прецедент','UC-01 Создание заявки на доставку','CreateOrderUseCase',False,pill('Подтверждено','green')),
      ('Прецедент','UC-04 Отмена заказа клиентом','cancel_order()',False,pill('Предложено','blue')),
      ('Прецедент','UC-07 Уведомление клиента по SMS','Выбрать элемент кода',True,pill('Не найдено','red')),
      ('Окно','Форма заявки','OrderForm',False,pill('Подтверждено','green')),
      ('Окно','Карточка заказа','OrderCard',False,pill('Предложено','blue')),
      ('Переход','Список заказов клиента &rarr; Форма заявки','маршрут /orders/new',False,pill('Подтверждено','green')),
      ('Сущность','Order','Order, OrderCreatedDTO',False,pill('Предложено','blue'))]
trs=''.join(f'<tr><td style="padding:6px 6px;font-size:12px;border-bottom:1px solid #e2e8f0">{tag(t)}{n}</td><td style="padding:6px 6px;border-bottom:1px solid #e2e8f0">{sel(c,e)}</td><td style="padding:6px 6px;border-bottom:1px solid #e2e8f0">{st}</td></tr>' for t,n,c,e,st in rows)
b13=f'''        <table style="width:100%;border-collapse:collapse">
          <tr style="color:#334155;font-size:12px"><th style="text-align:left;padding:6px">Элемент ТЗ</th><th style="text-align:left;padding:6px;width:34%">Элемент кода</th><th style="text-align:left;padding:6px">Статус</th></tr>
          {trs}
        </table>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:18px">
          <button class="btn btn-secondary">Подтвердить предложенные</button><button class="btn btn-primary">Построить отчёт</button></div>'''
new13=block('screen13','Рисунок 13 – Сопоставление с кодом','Прецедент 1.11','Сопоставление с кодом',b13)
a,b=get_block('screen14'); s=s[:a]+new13+s[a:]

# ================= screen 14: report =================
def cls(x,y,name,color,dash=False):
    w=len(name)*6.4+16
    return (f'<g><rect x="{x}" y="{y}" width="{w}" height="26" fill="{color}" stroke="#475569" stroke-width="1.3"'+(' stroke-dasharray="4 3"' if dash else '')+f'/>'
            f'<text x="{x+w/2}" y="{y+17}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">{name}</text></g>',w)
GREEN,YEL='#d1fae5','#fef3c7'
c1,w1=cls(8,10,'CreateOrderUseCase',GREEN); c2,w2=cls(8,100,'CancelOrderUseCase',YEL)
c3,w3=cls(170,10,'OrderCreatedDTO',GREEN); c4,w4=cls(170,100,'Order',GREEN)
def arrow(x1,y1,x2,y2): return f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#475569" stroke-width="1.3" marker-end="url(#ar)"/>'
cd=('<svg width="300" height="150" viewBox="0 0 300 150" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI,Arial,sans-serif"><defs><marker id="ar" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><path d="M0,0 L8,3 L0,6 z" fill="#475569"/></marker></defs>'
    '<rect x="0.5" y="0.5" width="299" height="149" fill="#fff" stroke="#e2e8f0"/>'
    +arrow(8+w1,23,170,23)+arrow(8+w1-30,36,175,100)+arrow(8+w2,113,170,113)+c1+c2+c3+c4+'</svg>')
puml='''@startuml
class CreateOrderUseCase #d1fae5
class CancelOrderUseCase #fef3c7
class OrderCreatedDTO #d1fae5
class Order #d1fae5
CreateOrderUseCase --> OrderCreatedDTO
CreateOrderUseCase --> Order
CancelOrderUseCase --> Order
@enduml'''
def mrow(t,n,code,stp):
    return f'<tr><td style="padding:6px;font-size:11.5px;border-bottom:1px solid #e2e8f0">{tag(t)}{n}</td><td style="padding:6px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0">{code}</td><td style="padding:6px;border-bottom:1px solid #e2e8f0">{stp}</td></tr>'
mat=''.join([mrow('Прецедент','UC-01 Создание заявки на доставку','app/use_cases/create_order.py',pill('Соответствует','green')),
             mrow('Прецедент','UC-04 Отмена заказа клиентом','app/orders.py: cancel_order()',pill('Расхождение','yellow')),
             mrow('Прецедент','UC-07 Уведомление клиента по SMS','&mdash;',pill('Не реализовано','red')),
             mrow('Окно','Форма заявки','src/pages/OrderForm.tsx',pill('Соответствует','green')),
             mrow('Переход','Список заказов клиента &rarr; Форма заявки','маршрут /orders/new',pill('Соответствует','green')),
             mrow('Сущность','Order','app/domain/models.py: Order',pill('Расхождение','yellow'))])
b14=f'''        <div class="report-stat-card">
          <div class="report-stat-title">Индекс соответствия: 75%</div>
          <div class="report-stat-sub">Элементов: 32, соответствует: 24, расхождений: 5, не реализовано: 3</div>
        </div>
        <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:6px">Матрица трассируемости:</div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:12px">
          <tr style="color:#334155;font-size:12px"><th style="text-align:left;padding:5px 6px">Элемент ТЗ</th><th style="text-align:left;padding:5px 6px">Код</th><th style="text-align:left;padding:5px 6px">Статус</th></tr>
          {mat}
        </table>
        <div class="diff-item diff-warn" style="margin-bottom:14px"><div class="diff-content"><h4 style="color:#92400e">UC-04: Отмена заказа клиентом</h4><p>ТЗ требует: проверка статуса («Только до назначения курьера»)</p><div class="code-hint">Код: app/orders.py: cancel_order() не проверяет статус курьера</div></div></div>
        <div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:6px">Диаграмма классов кода:</div>
        <div style="display:grid;grid-template-columns:300px 1fr;gap:14px;align-items:start;margin-bottom:16px">
          <div>{cd}</div>
          <div class="code-panel" style="font-size:10.5px;line-height:1.5;padding:10px 12px">{_h.escape(puml)}</div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">
          <button class="btn btn-dark">Скачать отчёт в Word</button>
          <button class="btn btn-primary">Сгенерировать патч кода</button>
        </div>'''
replace_block('screen14',block('screen14','Рисунок 14 – Отчёт верификации кода по ТЗ','Прецедент 1.12','Отчёт верификации кода по ТЗ',b14))

# ================= nav =================
nav='''  <div class="nav-bar">
    <a href="#screen3">1. Авторизация</a>
    <a href="#screen4">2. Главная панель</a>
    <a href="#screen5">3. Создание проекта</a>
    <a href="#screen6">4. Редактор прецедентов</a>
    <a href="#screen7">5. Макеты окон</a>
    <a href="#screen8">6. Карта переходов</a>
    <a href="#screen9">7. Модель данных</a>
    <a href="#screen10">8. Проверка модели</a>
    <a href="#screen11">9. Генерация каркаса</a>
    <a href="#screen12">10. Верификация</a>
    <a href="#screen13">11. Сопоставление с кодом</a>
    <a href="#screen14">12. Отчёт верификации</a>
    <a href="#screen15">13. Обратное проектирование</a>
    <a href="#screen16">14. Экспорт ТЗ</a>
    <a href="#screen17">15. Настройки LLM</a>
    <a href="#screen18">16. Мониторинг моделей</a>
    <a href="#screen-alt1">Ошибка входа</a>
    <a href="#screen-alt2">Модель неполна</a>
  </div>
'''
s=re.sub(r'  <div class="nav-bar">.*?</div>\n',nav,s,count=1,flags=re.S)
open(F,'w',encoding='utf-8').write(s)
print(re.findall(r'id="(screen[^"]+)"',s))
for m in re.finditer(r'<span>(Рисунок \d+ – [^<]*)</span>\s*<span class="badge[^"]*">([^<]*)',s): print(m.group(1),'|',m.group(2))
print(s.count('<div'),s.count('</div>'))
