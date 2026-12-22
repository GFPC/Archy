"""Собирает ТЗ в docx из model.json: исходный документ, по которому модель переносится в ИС."""
import json, docx
from docx.shared import Pt, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH
m=json.load(open('model.json',encoding='utf-8'))
d=docx.Document()
st=d.styles['Normal']; st.font.name='Times New Roman'; st.font.size=Pt(13)
for s in d.sections: s.left_margin=Cm(3); s.right_margin=Cm(1.5); s.top_margin=Cm(2); s.bottom_margin=Cm(2)
def p(t,bold=False,center=False,size=None):
    x=d.add_paragraph(); r=x.add_run(t); r.bold=bold
    if size: r.font.size=Pt(size)
    if center: x.alignment=WD_ALIGN_PARAGRAPH.CENTER
    return x
p('Техническое задание',True,True,16)
p(m['project']['name'],True,True,14)
d.add_heading('1 Общие сведения',1)
p(m['project']['description']+'. Акторы: '+', '.join(m['actors'])+'.')
d.add_heading('2 Прецеденты',1)
for i,u in enumerate(m['useCases'],1):
    d.add_heading(f'2.{i} {u["title"]}',2)
    p('Название прецедента: '+u['title']+'.')
    p('Актор: '+u['actor']+'.')
    p('Предусловия: '+u['pre'])
    p('Основной сценарий:')
    for line in u['main'].split('\n'): p(line)
    p('Постусловие: '+u['post'])
    for a in u['alts']: p(f'Альтернативный сценарий ({a["condition"]}): {a["text"]}')
    p('Входные данные: '+(', '.join(u['in']) or 'нет')+'. Выходные данные: '+(', '.join(u['out']) or 'нет')+'.')
d.add_heading('3 Окна интерфейса',1)
t=d.add_table(rows=1,cols=2); t.style='Table Grid'
t.rows[0].cells[0].text='Окно'; t.rows[0].cells[1].text='Прецеденты'
ucname={u['key']:u['title'] for u in m['useCases']}
for w in m['windows']:
    r=t.add_row().cells; r[0].text=w['name']; r[1].text='; '.join(ucname[k] for k in w['uc'])
d.add_heading('4 Переходы между окнами',1)
t=d.add_table(rows=1,cols=4); t.style='Table Grid'
for i,h in enumerate(('Из окна','В окно','Действие','Прецедент')): t.rows[0].cells[i].text=h
for x in m['transitions']:
    r=t.add_row().cells; r[0].text=x['from']; r[1].text=x['to']; r[2].text=x['action']; r[3].text=ucname[x['uc']]
d.add_heading('5 Модель данных',1)
for e in m['entities']:
    p(f'Сущность {e["name"]}: {e["description"]}.',True)
    t=d.add_table(rows=1,cols=4); t.style='Table Grid'
    for i,h in enumerate(('Поле','Тип','Обязательное','Ограничение')): t.rows[0].cells[i].text=h
    for f in e['fields']:
        r=t.add_row().cells; r[0].text=f['name']; r[1].text=f['type']; r[2].text='да' if f['required'] else 'нет'; r[3].text=f['constraints']
d.save('ТЗ_Библиотека.docx'); print('saved ТЗ_Библиотека.docx')
