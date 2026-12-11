import re, copy, docx
from docx.oxml.ns import qn
from docx.text.paragraph import Paragraph
from PIL import Image
R='F:/Projects/My/Archy/v2'
D=R+'/doc.docx'
S=R+'/assets/screens/'
d=docx.Document(D)

def st(p,t):
    rs=p.runs; rs[0].text=t
    for x in rs[1:]: x._r.getparent().remove(x._r)
def pidx(P,p): return [x._p for x in P].index(p._p)
def find(prefix,style=None):
    r=[p for p in d.paragraphs if p.text.startswith(prefix) and (style is None or p.style.name==style)]
    assert len(r)==1,(prefix,len(r)); return r[0]

# ---------- 1. intro: verification first, scaffolding last and short ----------
P=list(d.paragraphs)
i=pidx(P,find('Скаффолдинг:'))
assert P[i+1].text.startswith('Верификация кода:') and P[i+2].text.startswith('Обратное проектирование:')
st(P[i],'Верификация кода: проверка того, что исходный код реализует прецеденты, окна, переходы и данные из ТЗ, с построением диаграммы классов кода;')
st(P[i+1],'Обратное проектирование: реконструкция ТЗ и диаграммы прецедентов из исходного кода;')
st(P[i+2],'Скаффолдинг: генерация каркаса кода по ТЗ проекта.')

# ---------- 2. definition of the critical status (1.8) ----------
p=find('Пользователь просматривает список результатов проверки')
st(p,'Пользователь просматривает список результатов проверки со статусами «Пройдено», «Замечание» или «Критично». Критичными считаются отсутствие прецедентов, отсутствие модели данных и недостижимое окно.')

# ---------- 3. numbering instances / clone helpers ----------
numbering=d.part.numbering_part.element
nums=numbering.findall(qn('w:num'))
nxt=max(int(n.get(qn('w:numId'))) for n in nums)+1
base=[n for n in nums if n.get(qn('w:numId'))=='11'][0]
def new_list():
    global nxt
    n=copy.deepcopy(base); n.set(qn('w:numId'),str(nxt))
    for o in n.findall(qn('w:lvlOverride')): n.remove(o)
    lo=n.makeelement(qn('w:lvlOverride'),{qn('w:ilvl'):'0'}); lo.append(lo.makeelement(qn('w:startOverride'),{qn('w:val'):'1'})); n.append(lo)
    nums[-1].addnext(n); nums.append(n); nxt+=1; return str(nxt-1)
W14='{http://schemas.microsoft.com/office/word/2010/wordml}paraId'; W14T='{http://schemas.microsoft.com/office/word/2010/wordml}textId'
def clone(p):
    e=copy.deepcopy(p._p)
    for a in (W14,W14T):
        if a in e.attrib: del e.attrib[a]
    for t in ('w:bookmarkStart','w:bookmarkEnd'):
        for b in e.findall('.//'+qn(t)): b.getparent().remove(b)
    return e
P=list(d.paragraphs)
h4=find('1.4 Ведение','Heading 2'); i4=pidx(P,h4)
T={'H':P[i4],'NAME':P[i4+1],'PRE':P[i4+2],'MAIN':P[i4+3],'LI':P[i4+4]}
j=i4+4
while P[j].style.name=='Текст1' and P[j]._p.pPr.numPr is not None: j+=1
T['POST']=P[j]; T['ALT']=P[j+1]; T['IMG']=P[j+2]; T['CAP']=P[j+3]
assert T['CAP'].text.startswith('Рисунок 6 -') and 'graphic' in T['IMG']._p.xml

# ---------- 4. remove old 1.9 - 1.12 ----------
first=find('1.9 Модуль генерации каркаса','Heading 2'); last=find('1.13 Модуль обратного проектирования','Heading 2')
i=pidx(P,first); k=pidx(P,last)
anchor=P[i-1]; assert anchor.text.startswith('Рисунок 10 -'),anchor.text
for p in P[i:k]: p._p.getparent().remove(p._p)

wp='{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}'; a_='{http://schemas.openxmlformats.org/drawingml/2006/main}'
did=[70000]
def set_image(p,png,cx=4320000,cy_fixed=None):
    rid,_=d.part.get_or_add_image(png); w,h=Image.open(png).size
    cy=cy_fixed or int(cx*h/w)
    if cy_fixed: cx=int(cy*w/h)
    for b in p._p.iter(qn('a:blip')): b.set(qn('r:embed'),rid)
    for e in p._p.iter(wp+'extent'): e.set('cx',str(cx)); e.set('cy',str(cy))
    for e in p._p.iter(a_+'ext'):
        if e.get('cx'): e.set('cx',str(cx)); e.set('cy',str(cy))
    for e in p._p.iter(wp+'docPr'): did[0]+=1; e.set('id',str(did[0]))
def add(prev,e): prev.addnext(e); return e
def section(prev,heading,name,pre,steps,post,alts,png,caption,cx=4320000):
    e=add(prev,clone(T['H'])); st(Paragraph(e,None),heading); prev=e
    e=add(prev,clone(T['NAME'])); st(Paragraph(e,None),'Название прецедента: '+name); prev=e
    e=add(prev,clone(T['PRE'])); st(Paragraph(e,None),'Предусловия: '+pre); prev=e
    e=add(prev,clone(T['MAIN'])); prev=e
    nid=new_list()
    for t in steps:
        e=add(prev,clone(T['LI'])); st(Paragraph(e,None),t); e.pPr.numPr.numId.val=int(nid); prev=e
    e=add(prev,clone(T['POST'])); st(Paragraph(e,None),'Постусловие: '+post); prev=e
    for lab,txt in alts:
        e=add(prev,clone(T['ALT'])); st(Paragraph(e,None),lab+txt); prev=e
    e=add(prev,clone(T['IMG'])); set_image(Paragraph(e,None),png,cx); prev=e
    e=add(prev,clone(T['CAP'])); st(Paragraph(e,None),caption); prev=e
    return prev

prev=section(anchor._p,'1.9 Генерация каркаса проекта','Генерация каркаса проекта.',
 'Пользователь авторизован, модель ТЗ проекта проверена на полноту (прецедент 1.8), открыто окно «Генерация каркаса проекта» (рисунок 11).',
 ['Пользователь отмечает чекбоксами прецеденты модели, для которых нужен каркас.',
  'Пользователь нажимает кнопку «Создать каркас».',
  'Система с помощью LLM формирует структуру проекта, модели данных, схемы валидации и заглушки сервисов и показывает созданные файлы в дереве и в редакторе.',
  'При необходимости пользователь правит файл кнопкой «Редактировать код», затем нажимает кнопку «Скачать ZIP проекта».'],
 'Каркас проекта с учётом внесённых правок сохранён на локальном диске в виде ZIP-архива.',
 [('Альтернативный сценарий (модель ТЗ проекта неполна): ','Система выводит сообщение «Модель ТЗ неполна: в модели нет прецедентов или не описана модель данных. Завершите редактирование и выполните проверку полноты модели». Генерация отменяется.'),
  ('Альтернативный сценарий (ошибка формирования ZIP-архива): ','Система выводит сообщение «Ошибка архивации файлов проекта. Повторите попытку выгрузки». Исходные файлы проекта не повреждаются.')],
 S+'11.png','Рисунок 11 - Окно генерации каркаса проекта')

prev=section(prev,'1.10 Верификация кода по ТЗ','Верификация кода по требованиям ТЗ.',
 'Пользователь авторизован, открыто окно «Верификация кода по ТЗ» (рисунок 12).',
 ['Пользователь выбирает из выпадающего списка модель ТЗ проекта, по которой будет проверяться код.',
  'Пользователь указывает адрес Git-репозитория и целевую ветку. Система отображает число исходных файлов, которые будут проверены.',
  'Пользователь отмечает чекбоксами параметры проверки: полноту реализации сценариев прецедентов, соответствие окон и переходов компонентам и маршрутам интерфейса, ограничения и валидацию входных данных, незадокументированные эндпоинты и скрытую бизнес-логику, обработку граничных условий и исключений.',
  'Пользователь нажимает кнопку «Запустить процесс верификации».'],
 'Система разбирает код репозитория: выделяет эндпоинты, классы, схемы данных, компоненты и маршруты интерфейса, и открывает окно «Сопоставление с кодом» (рисунок 13).',
 [('Альтернативный сценарий (указанная ветка репозитория не найдена): ','Система выводит сообщение «Указанная ветка не найдена в репозитории. Проверьте правильность URL и имени ветки». Верификация не запускается.')],
 S+'12.png','Рисунок 12 - Окно верификации кода по ТЗ')

prev=section(prev,'1.11 Сопоставление с кодом','Сопоставление элементов модели ТЗ с кодом.',
 'Пользователь авторизован, выполнен разбор кода, открыто окно «Сопоставление с кодом» (рисунок 13).',
 ['Система показывает таблицу: для каждого прецедента, окна, перехода и сущности модели ТЗ она предлагает элемент кода, который его реализует, по совпадению названий, маршрутов и структуры кода. Если подходящий элемент не найден, строка получает статус «Не найдено».',
  'Пользователь проверяет пары. Для неверной пары или пары со статусом «Не найдено» он выбирает нужный элемент кода из списка.',
  'Пользователь нажимает кнопку «Подтвердить предложенные»: пары со статусом «Предложено» получают статус «Подтверждено».',
  'Пользователь нажимает кнопку «Построить отчёт».'],
 'Подтверждённые пары сохранены в проекте и используются при следующих проверках. Система сравнивает код с моделью ТЗ по подтверждённым парам и открывает окно «Отчёт верификации кода по ТЗ» (рисунок 14).',
 [('Альтернативный сценарий (не подтверждена ни одна пара): ','Система выводит сообщение «Подтвердите хотя бы одну пару элементов». Отчёт не строится.')],
 S+'13.png','Рисунок 13 - Окно сопоставления с кодом')

prev=section(prev,'1.12 Отчёт верификации','Анализ расхождений и применение автопатчей.',
 'Пользователь авторизован, отчёт построен, открыто окно «Отчёт верификации кода по ТЗ» (рисунок 14).',
 ['Пользователь изучает индекс соответствия и матрицу трассируемости: для каждого прецедента, окна, перехода и сущности показаны реализующий элемент кода и статус. Индекс соответствия показывает долю элементов со статусом «Соответствует». Статус «Расхождение» означает, что часть требований модели к элементу в коде не выполнена, статус «Не реализовано» означает, что элемент в коде не найден.',
  'Пользователь изучает диаграмму классов кода: классы показаны цветом статуса, рядом приведён её текст в формате PlantUML.',
  'Пользователь просматривает описание расхождения с указанием файлов, сигнатур методов и нереализованных бизнес-правил.',
  'Пользователь нажимает кнопку «Сгенерировать патч кода» или «Скачать отчёт в Word».'],
 'Система с помощью LLM формирует патч с изменениями кода для устранения дефекта либо выгружает полный отчёт с матрицей трассируемости и диаграммой классов в формате PlantUML.',
 [('Альтернативный сценарий (код полностью соответствует ТЗ, индекс соответствия 100%): ','Кнопка генерации патча деактивируется, отображается статус «Расхождений не выявлено. Код полностью соответствует ТЗ».')],
 S+'14.png','Рисунок 14 - Окно отчёта верификации')

# ---------- 5. fig 2 (window map) and fig 19 (ER) ----------
ps=d.paragraphs
def swap(n,png,keep_h=False):
    cap=[i for i,p in enumerate(ps) if p.text.startswith(f'Рисунок {n} -')]; assert len(cap)==1,(n,cap)
    ip=ps[cap[0]-1]; assert 'graphic' in ip._p.xml
    ex=list(ip._p.iter(wp+'extent'))[0]; cx=int(ex.get('cx')); cy0=int(ex.get('cy'))
    set_image(Paragraph(ip._p,None),png,cx,cy_fixed=cy0 if keep_h else None)
swap(2,S+'map_of_windows.png'); swap(19,R+'/assets/er/er_full.png',keep_h=True)
d.save(D)
d=docx.Document(D)
for p in d.paragraphs:
    if p.style.name=='Heading 2' or (p.style.name=='Heading 3' and p.text.startswith('Рисунок')): print(p.text[:75])
txt=[p.text for p in d.paragraphs]
print('--- refs ---')
for i,t in enumerate(txt):
    for m in re.finditer(r'(рисунок \d+|прецедент 1\.\d+)',t): print(i,m.group(0))
