import re
R='F:/Projects/My/Archy/v2'
# ================= SQL =================
f=R+'/archy_db.sql'; q=open(f,encoding='utf-8').read()
def rep(a,b,n=1):
    global q
    assert q.count(a)==n,(a[:80],q.count(a)); q=q.replace(a,b)
# UC-07 title as on the screens
rep("'UC-07', 'Уведомление клиента по SMS о доставке'","'UC-07', 'Уведомление клиента по SMS'")
rep("'UC-07 Уведомление клиента по SMS о доставке'","'UC-07 Уведомление клиента по SMS'")
# reference field as on the data model screen
rep("JSON_OBJECT('name', 'courier_id', 'type', 'uuid', 'required', FALSE, 'constraints', 'ссылка на Courier')","JSON_OBJECT('name', 'courier_id', 'type', 'ссылка на Courier', 'required', FALSE, 'constraints', '')")
# windows not yet placed on the map: 2, 6, 7, 8
rep("JSON_ARRAY(5), 260, 40)","JSON_ARRAY(5), NULL, NULL)")
rep("JSON_ARRAY(2), 480, 40)","JSON_ARRAY(2), NULL, NULL)")
rep("JSON_ARRAY(8), 700, 40)","JSON_ARRAY(8), NULL, NULL)")
rep("JSON_ARRAY(7), 920, 40)","JSON_ARRAY(7), NULL, NULL)")
# transition without a use case (the warning on the check screen)
rep("(1, 4, 5, 'Клик по строке заказа', NULL, 3),","(1, 4, 5, 'Клик по строке заказа', NULL, NULL),")
# model names as on the screens
rep("'Anthropic Claude', 'Claude 3.5 Sonnet'","'Claude', 'Claude 3.5 Sonnet'")
rep("'DeepSeek API', 'DeepSeek-Coder-V2'","'DeepSeek', 'DeepSeek-Coder-V2'")
rep("'Локальный vLLM / Ollama', 'Llama 3.1 8B (Локальный)'","'Локальная модель', 'Llama 3.1 8B'")
rep("'OpenAI', 'GPT-4o (Интеллектуальный анализ)'","'GPT', 'GPT-4o'")
# entity link
rep("'app/domain/models.py: Order', 'SUGGESTED')","'app/domain/models.py: Order; app/schemas/order_dto.py: OrderCreatedDTO', 'SUGGESTED')")
# generated_documents: reverse engineering run does not produce a document any more
a=q.index("(1, 2, 'REVERSE_ENGINEERING'"); b=q.index("(2, 1, 'MODEL'")
q=q[:a]+"""(1, 2, 'REVERSE_ENGINEERING', 'https://github.com/company/legacy-crm-backend.git', 'Python, Django', 32, 14, 9, 'Анализ репозитория legacy-crm-backend', 0, JSON_ARRAY(),
NULL, NULL, NULL, 'DRAFT'),
"""+q[b:]
rep("-- 13. Сформированные ТЗ и результаты обратного проектирования (п. 1.13, 1.14, рис. 15, 16)",
    "-- 13. Экспорты ТЗ и запуски обратного проектирования (п. 1.13, 1.14, рис. 15, 16)\n-- source = MODEL: экспортированный файл ТЗ; source = REVERSE_ENGINEERING: параметры и счётчики анализа кода (файлов нет).")
rep("COMMENT='13. Сформированные ТЗ и результаты обратного проектирования';","COMMENT='13. Экспорты ТЗ и запуски обратного проектирования';")
open(f,'w',encoding='utf-8').write(q)

# ================= screens.html =================
f=R+'/assets/screens.html'; s=open(f,encoding='utf-8').read()
def srep(a,b,n=1):
    global s
    assert s.count(a)==n,(a[:80],s.count(a)); s=s.replace(a,b)
srep('<p>Python / FastAPI, React</p>','<p>Python / FastAPI, React / TypeScript</p>')
srep('<p>Go, PostgreSQL</p>','<p>Go, PostgreSQL, Vue</p>')
# gallery: all 8 windows
a=s.index('id="screen7"'); b=s.find('\n  <div class="screen-container"',a)
seg=s[a:b]
def gcard(name,kind):
    return f'<div style="border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:8px"><div style="margin-bottom:6px">__WF_{kind}__</div><div style="font-size:11.5px;font-weight:700;color:#0f172a;line-height:1.25">{name}</div></div>'
open(R+'/assets/tools/_seg7.txt','w',encoding='utf-8').write(seg[:0])
# take an existing card as a template
m=re.search(r'<div style="border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:8px"><div style="margin-bottom:6px">(<svg.*?</svg>)</div>',seg,re.S)
tmpl_svg=m.group(1)
extra=''
for name in ('Отчёт по доставкам','Настройки уведомлений'):
    extra+=f'<div style="border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:8px"><div style="margin-bottom:6px">{tmpl_svg}</div><div style="font-size:11.5px;font-weight:700;color:#0f172a;line-height:1.25">{name}</div></div>'
last=seg.index('Диалог назначения курьера</div></div>')+len('Диалог назначения курьера</div></div>')
seg=seg[:last]+extra+seg[last:]
s=s[:a]+seg+s[b:]
# map: palette shows the four windows that are not on the field yet
a=s.index('id="screen8"'); b=s.find('\n  <div class="screen-container"',a); seg=s[a:b]
m=re.search(r'(<div style="display:flex;align-items:center;gap:8px;border:1px solid #cbd5e1;border-radius:6px;padding:5px;margin-bottom:6px;background:#fff">.*?</div>)\s*(?=</div>\s*<div>)',seg,re.S)
first=re.findall(r'<div style="display:flex;align-items:center;gap:8px;border:1px solid #cbd5e1;border-radius:6px;padding:5px;margin-bottom:6px;background:#fff">.*?</span></div>',seg,re.S)
assert len(first)==2,len(first)
item=first[0]
add=item.replace('Панель диспетчера','Отчёт по доставкам')+item.replace('Панель диспетчера','Настройки уведомлений')
seg=seg.replace(first[1],first[1]+add)
s=s[:a]+seg+s[b:]
# generation: all eight use cases, two columns, as in the model
a=s.index('id="screen11"'); b=s.find('\n  <div class="screen-container"',a); seg=s[a:b]
i=seg.index('<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px">Прецеденты для генерации</div>')
j=seg.index('<button class="btn btn-dark btn-block"')
CHK='<span class="svg-check" style="margin-right:8px"><svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg></span>'
EMP='<span style="display:inline-block;width:16px;height:16px;min-width:16px;border:1.5px solid #94a3b8;border-radius:4px;margin-right:8px;background:#fff"></span>'
ucs=[('UC-01','Создание заявки на доставку',1),('UC-02','Назначение курьера',1),('UC-03','Просмотр заказов клиентом',0),('UC-04','Отмена заказа клиентом',1),
     ('UC-05','Просмотр списка заявок диспетчером',0),('UC-06','Авторизация пользователя',0),('UC-07','Уведомление клиента по SMS',1),('UC-08','Формирование отчёта по доставкам',1)]
cards=''.join(f'<div class="check-card" style="margin:0;padding:7px 10px;font-size:12px">{CHK if on else EMP}<span>{c}: {t}</span></div>' for c,t,on in ucs)
new=('<div style="font-size:14px;font-weight:700;color:#0f172a;margin-bottom:8px">Прецеденты для генерации</div>\n        '
     f'<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">{cards}</div>\n        ')
seg=seg[:i]+new+seg[j:]
s=s[:a]+seg+s[b:]
open(f,'w',encoding='utf-8').write(s)
print('sql+screens ok')
