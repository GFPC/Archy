import subprocess, re
from PIL import Image, ImageChops
OUT='C:/Users/greg/.claude/jobs/bb45f810/tmp/fig/'
EDGE=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
def shot(html,name,w,h,bg=(255,255,255)):
    p=OUT+name+'.html'; open(p,'w',encoding='utf-8').write(html)
    raw=OUT+name+'_raw.png'
    subprocess.run([EDGE,'--headless=new','--disable-gpu','--hide-scrollbars','--force-device-scale-factor=2',
        f'--screenshot={raw}',f'--window-size={w},{h}','file:///'+p],capture_output=True,timeout=90)
    im=Image.open(raw).convert('RGB')
    bb=ImageChops.difference(im,Image.new('RGB',im.size,bg)).getbbox()
    im=im.crop((max(bb[0]-4,0),max(bb[1]-4,0),bb[2]+4,bb[3]+4)); im.save(OUT+name+'.png'); print(name,im.size)

# ================= FIG 2: window map =================
CW,GAP,X0=196,22,10
def cx(c): return X0+c*(CW+GAP)
class N: pass
nodes={}; svg=''
def node(k,c,y,title,items):
    global svg
    tl=title.split('\n'); th=18*len(tl)+14; ih=18*len(items)+12
    x=cx(c)
    s=f'<rect x="{x}" y="{y}" width="{CW}" height="{th+ih}" rx="7" fill="#fff" stroke="#111" stroke-width="2"/>'
    s+=f'<rect x="{x}" y="{y}" width="{CW}" height="{th}" rx="7" fill="#eef0f6" stroke="#111" stroke-width="2"/>'
    for i,l in enumerate(tl):
        s+=f'<text x="{x+CW/2}" y="{y+22+i*18}" text-anchor="middle" font-weight="700" font-size="14">{l}</text>'
    for i,t in enumerate(items):
        s+=f'<text x="{x+8}" y="{y+th+20+i*18}" font-size="12">{t}</text>'
    svg+=s
    nodes[k]=dict(x=x,cx=x+CW/2,top=y,bot=y+th+ih,mid=y+th/2,right=x+CW,left=x)
    return y+th+ih
def column(c,y,items,step=34):
    for k,t,it in items:
        y=node(k,c,y,t,it)+step
    return y
lines=''
def vline(a,b):
    global lines
    lines+=f'<line x1="{a["cx"]}" y1="{a["bot"]}" x2="{b["cx"]}" y2="{b["top"]}" stroke="#111" stroke-width="2" marker-end="url(#a)"/>'
W=cx(6)-GAP+10
# top
AW=330
ax=(W-AW)/2
def wide(k,y,title,items):
    global svg
    tl=title.split('\n'); th=18*len(tl)+14; ih=18*len(items)+12
    svg+=f'<rect x="{ax}" y="{y}" width="{AW}" height="{th+ih}" rx="7" fill="#fff" stroke="#111" stroke-width="2"/><rect x="{ax}" y="{y}" width="{AW}" height="{th}" rx="7" fill="#eef0f6" stroke="#111" stroke-width="2"/>'
    for i,l in enumerate(tl): svg+=f'<text x="{W/2}" y="{y+22+i*18}" text-anchor="middle" font-weight="700" font-size="14">{l}</text>'
    for i,t in enumerate(items): svg+=f'<text x="{ax+10}" y="{y+th+20+i*18}" font-size="12">{t}</text>'
    nodes[k]=dict(cx=W/2,top=y,bot=y+th+ih)
wide('auth',8,'Окно авторизации и регистрации',['Авторизация: «Войти в систему»','Регистрация: «Зарегистрироваться»'])
wide('dash',110,'Главная панель управления',['«+ Новый проект»','«Открыть →» на карточке проекта'])
ytop=250
column(0,ytop,[('new','Создание нового\nпроекта',['«Создать проект и перейти','к редактированию ТЗ»']),
 ('uc','Редактор\nпрецедентов',['«Сохранить прецедент»','«Загрузить диаграмму»']),
 ('win','Макеты окон',['«Сохранить окно»']),
 ('map','Карта переходов',['«Сохранить карту»']),
 ('dm','Модель данных',['«Сохранить модель»']),
 ('chk','Проверка полноты\nмодели ТЗ',['«К генерации каркаса»','«Экспорт ТЗ»'])])
column(1,ytop,[('gen','Генерация каркаса\nпроекта',['«Создать каркас»','«Скачать ZIP проекта»'])])
column(2,ytop,[('ver','Верификация кода\nпо ТЗ',['«Запустить процесс','верификации»']),
 ('map2','Сопоставление\nс кодом',['«Построить отчёт»']),
 ('rep','Отчёт верификации\nкода по ТЗ',['«Скачать отчёт в Word»','«Сгенерировать патч кода»'])])
column(3,ytop,[('rev','Обратное\nпроектирование',['«Запустить анализ»'])])
column(3,ytop+380,[('exp','Экспорт ТЗ',['«Скачать Word»','«Скачать PDF»','«Скачать Markdown»'])])
column(4,ytop,[('llm','Настройки LLM-\nпровайдеров и системы',['«Проверить связь»','«Сохранить параметры»'])])
column(5,ytop,[('mon','Мониторинг моделей\nи исправления',['«Применить исправление»'])])
# connectors
lines+=f'<line x1="{W/2}" y1="{nodes["auth"]["bot"]}" x2="{W/2}" y2="{nodes["dash"]["top"]}" stroke="#111" stroke-width="2" marker-end="url(#a)"/>'
bus=nodes['dash']['bot']+40
lines+=f'<line x1="{W/2}" y1="{nodes["dash"]["bot"]}" x2="{W/2}" y2="{bus}" stroke="#111" stroke-width="2"/>'
tops=['new','gen','ver','rev','llm','mon']
lines+=f'<line x1="{nodes["new"]["cx"]}" y1="{bus}" x2="{nodes["mon"]["cx"]}" y2="{bus}" stroke="#111" stroke-width="2"/>'
for k in tops:
    lines+=f'<line x1="{nodes[k]["cx"]}" y1="{bus}" x2="{nodes[k]["cx"]}" y2="{nodes[k]["top"]}" stroke="#111" stroke-width="2" marker-end="url(#a)"/>'
for a,b in [('new','uc'),('uc','win'),('win','map'),('map','dm'),('dm','chk'),('ver','map2'),('map2','rep')]:
    vline(nodes[a],nodes[b])
# chk -> gen (through gap between col0 and col1)
c,g=nodes['chk'],nodes['gen']
gx=c['right']+GAP/2
lines+=f'<path d="M{c["right"]},{c["mid"]+8} L{gx},{c["mid"]+8} L{gx},{g["mid"]} L{g["left"]},{g["mid"]}" fill="none" stroke="#111" stroke-width="2" marker-end="url(#a)"/>'
# chk -> exp (under everything)
e=nodes['exp']; yb=c['bot']+22
lines+=f'<path d="M{c["cx"]},{c["bot"]} L{c["cx"]},{yb} L{e["cx"]},{yb} L{e["cx"]},{e["bot"]}" fill="none" stroke="#111" stroke-width="2" marker-end="url(#a)"/>'
H=int(yb+12)
svg2=f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(W)}" height="{H}" font-family="Arial,Helvetica,sans-serif"><defs><marker id="a" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 z" fill="#111"/></marker></defs><rect width="100%" height="100%" fill="#fff"/>{lines}{svg}</svg>'
shot(f'<!DOCTYPE html><html><body style="margin:0">{svg2}</body></html>','fig2',int(W)+20,H+20)

# ================= FIG 1: use case diagram (dark) =================
BG='#141414'
s=''
def ell(x,y,t,rx=150,ry=28):
    ls=t.split('\n')
    o=f'<ellipse cx="{x}" cy="{y}" rx="{rx}" ry="{ry}" fill="#000" stroke="#fff" stroke-width="1.5"/>'
    for i,l in enumerate(ls):
        o+=f'<text x="{x}" y="{y+5+(i-(len(ls)-1)/2)*16}" text-anchor="middle" fill="#fff" font-size="13">{l}</text>'
    return o
def grp(y1,y2): return f'<rect x="320" y="{y1}" width="740" height="{y2-y1}" fill="none" stroke="#fff" stroke-width="1.5"/>'
def actor(x,y,t):
    return (f'<circle cx="{x}" cy="{y-30}" r="12" fill="none" stroke="#fff" stroke-width="1.5"/><line x1="{x}" y1="{y-18}" x2="{x}" y2="{y+16}" stroke="#fff" stroke-width="1.5"/>'
            f'<line x1="{x-24}" y1="{y-8}" x2="{x+24}" y2="{y-8}" stroke="#fff" stroke-width="1.5"/><line x1="{x}" y1="{y+16}" x2="{x-20}" y2="{y+46}" stroke="#fff" stroke-width="1.5"/>'
            f'<line x1="{x}" y1="{y+16}" x2="{x+20}" y2="{y+46}" stroke="#fff" stroke-width="1.5"/><text x="{x}" y="{y+66}" text-anchor="middle" fill="#fff" font-weight="700" font-size="14">{t}</text>')
UX=500
s+=f'<rect x="300" y="30" width="780" height="1310" fill="none" stroke="#fff" stroke-width="2"/><text x="318" y="58" fill="#fff" font-weight="700" font-size="16">Система «Archy»</text>'
rows={}
def uc(k,y,t,x=UX,rx=150):
    global s
    rows[k]=(x,y,rx); s+=ell(x,y,t,rx)
s+=grp(70,310);  uc('auth',110,'Регистрация и авторизация\nпользователей'); uc('dash',190,'Просмотр проектов на\nглавной панели управления'); uc('proj',270,'Создание и конфигурация\nпроекта')
s+=grp(340,700); uc('ucs',390,'Ведение прецедентов и\nдиаграммы прецедентов'); uc('wins',470,'Макеты окон и\nкарта переходов'); uc('dm',550,'Модель данных'); uc('chk',630,'Проверка полноты\nмодели ТЗ')
s+=grp(730,1070); uc('gen',780,'Генерация каркаса проекта'); uc('prev',860,'Просмотр и выгрузка\nкаркаса проекта'); uc('ver',940,'Верификация кода\nпо требованиям ТЗ'); uc('rev',1020,'Обратное проектирование')
uc('rep',940,'Анализ расхождений и\nприменение автопатчей',880,140); uc('exp',1020,'Просмотр и экспорт\nсгенерированного ТЗ',880,140)
s+=grp(1100,1320); uc('llm',1150,'Управление моделями LLM\nи параметрами интеграции'); uc('mon',1270,'Мониторинг моделей и\nприменение исправлений')
# fix group D: ensure boxes enclose ellipses
lines=''
def link(ax,ay,k):
    global lines
    x,y,rx=rows[k]; lines+=f'<line x1="{ax}" y1="{ay}" x2="{x-rx}" y2="{y}" stroke="#fff" stroke-width="1.2"/>'
for k in ['auth','dash','proj','ucs','wins','dm','chk','gen','prev','ver','rev']: link(150,560,k)
for k in ['llm']: link(126,1142,k)
for k in ['mon']: link(126,1282,k)
for ay in (1130,1215):
    lines+=f'<polyline points="{150-60},{ay} 50,{ay} 50,110 {UX-150},110" fill="none" stroke="#fff" stroke-width="1.2"/>' if False else ''
# admin/support to auth via left margin
lines+=f'<polyline points="76,1142 40,1142 40,104 350,104" fill="none" stroke="#fff" stroke-width="1.2"/><line x1="350" y1="104" x2="{UX-148}" y2="108" stroke="#fff" stroke-width="1.2"/>'
lines+=f'<polyline points="76,1282 24,1282 24,116 350,116" fill="none" stroke="#fff" stroke-width="1.2"/><line x1="350" y1="116" x2="{UX-146}" y2="112" stroke="#fff" stroke-width="1.2"/>'
def incl(a,b):
    global lines
    xa,ya,ra=rows[a]; xb,yb,rb=rows[b]
    lines+=f'<line x1="{xa+ra}" y1="{ya}" x2="{xb-rb-6}" y2="{yb}" stroke="#fff" stroke-width="1.2" stroke-dasharray="6 4" marker-end="url(#h)"/>'
    lines+=f'<text x="{(xa+ra+xb-rb)/2}" y="{ya-6}" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">«include»</text>'
incl('ver','rep'); incl('rev','exp')
acts=actor(100,560,'Пользователь')+actor(100,1150,'Администратор')+actor(100,1290,'Поддержка')
# the third actor overlaps: shift support lower
svg1=f'<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="1390" font-family="Arial,Helvetica,sans-serif"><defs><marker id="h" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 z" fill="#fff"/></marker></defs><rect width="100%" height="100%" fill="{BG}"/>{lines}{s}{acts}</svg>'
shot(f'<!DOCTYPE html><html><body style="margin:0;background:#141414">{svg1}</body></html>','fig1',1100,1390,bg=(0x14,0x14,0x14))

# ================= ER figs 18, 19 =================
T={
 'users':['id|bigint UNSIGNED|pk','full_name|varchar(255)','email|varchar(255)','password_hash|varchar(255)','role|enum','session_token|varchar(255)','is_active|tinyint(1)','created_at|timestamp','updated_at|timestamp'],
 'projects':['id|bigint UNSIGNED|pk','user_id|bigint UNSIGNED|fk','name|varchar(255)','description|text','arch_pattern|enum','backend_stack|varchar(255)','frontend_stack|varchar(255)','llm_model_id|int UNSIGNED|fk','working_directory|varchar(500)','model_status|enum','scaffolding_status|enum','verification_rate|decimal(5, 2)','reverse_engineering_status|enum','created_at|timestamp','updated_at|timestamp'],
 'llm_models':['id|int UNSIGNED|pk','provider_name|varchar(100)','model_name|varchar(150)','model_code|varchar(100)','api_base_url|varchar(255)','api_key_masked|varchar(100)','fallback_url|varchar(255)','temperature|decimal(3, 2)','max_context_tokens|int UNSIGNED','prompt_template_version|varchar(50)','status|enum','latency_seconds|decimal(5, 2)','error_rate_percent|decimal(5, 2)','is_fallback|tinyint(1)','last_health_check_at|timestamp','updated_at|timestamp'],
 'project_files':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','file_path|varchar(500)','file_name|varchar(255)','language|varchar(50)','content|longtext','file_size_bytes|int UNSIGNED','is_modified|tinyint(1)','updated_at|timestamp'],
 'llm_model_fixes':['id|bigint UNSIGNED|pk','model_id|int UNSIGNED|fk','applied_by_user_id|bigint UNSIGNED|fk','fix_type|enum','details|varchar(500)','status|enum','applied_at|timestamp'],
 'verification_jobs':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','git_repo_url|varchar(500)','git_branch|varchar(100)','check_use_cases|tinyint(1)','check_windows_routes|tinyint(1)','check_dto_validation|tinyint(1)','check_hidden_endpoints|tinyint(1)','check_edge_exceptions|tinyint(1)','checked_files_count|int UNSIGNED','compliance_index|decimal(5, 2)','total_use_cases_count|int UNSIGNED','matched_use_cases_count|int UNSIGNED','discrepant_use_cases_count|int UNSIGNED','status|enum','report_file_path|varchar(500)','verified_at|timestamp'],
 'verification_discrepancies':['id|bigint UNSIGNED|pk','verification_job_id|bigint UNSIGNED|fk','use_case_id|bigint UNSIGNED|fk','status|enum','compliance_percentage|decimal(5, 2)','code_reference|varchar(500)','model_requirement|text','discrepancy_details|text','patch_code|longtext','patch_status|enum','created_at|timestamp'],
 'reverse_engineering_docs':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','git_repo_url|varchar(500)','languages_and_frameworks|varchar(255)','detected_endpoints_count|int UNSIGNED','detected_models_count|int UNSIGNED','detected_business_scenarios_count|int UNSIGNED','document_title|varchar(255)','page_count|int UNSIGNED','sections_json|json','export_docx_path|varchar(500)','export_pdf_path|varchar(500)','export_md_path|varchar(500)','status|enum','created_at|timestamp','updated_at|timestamp'],
 'use_cases':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','actor_id|bigint UNSIGNED|fk','code|varchar(50)','title|varchar(255)','preconditions|text','main_scenario|text','postcondition|text','alt_scenarios|text','status|enum'],
 'actors':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','name|varchar(255)'],
 'diagrams':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','kind|enum','plantuml_source|longtext','updated_at|timestamp'],
 'ui_windows':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','name|varchar(255)','image_path|varchar(500)','updated_at|timestamp'],
 'window_use_cases':['window_id|bigint UNSIGNED|fk','use_case_id|bigint UNSIGNED|fk'],
 'window_transitions':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','from_window_id|bigint UNSIGNED|fk','to_window_id|bigint UNSIGNED|fk','use_case_id|bigint UNSIGNED|fk','action|varchar(255)'],
 'data_entities':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','name|varchar(100)','description|text'],
 'entity_fields':['id|bigint UNSIGNED|pk','entity_id|bigint UNSIGNED|fk','name|varchar(100)','type|varchar(50)','is_required|tinyint(1)','constraints|varchar(255)'],
 'use_case_fields':['use_case_id|bigint UNSIGNED|fk','field_id|bigint UNSIGNED|fk','direction|enum'],
 'model_checks':['id|bigint UNSIGNED|pk','project_id|bigint UNSIGNED|fk','critical_count|int UNSIGNED','warning_count|int UNSIGNED','report_json|json','checked_at|timestamp'],
}
FK={'users':'','projects':'users, llm_models','llm_models':'','project_files':'projects','llm_model_fixes':'llm_models, users','verification_jobs':'projects','verification_discrepancies':'verification_jobs, use_cases','reverse_engineering_docs':'projects',
 'use_cases':'projects, actors','actors':'projects','diagrams':'projects','ui_windows':'projects','window_use_cases':'ui_windows, use_cases','window_transitions':'projects, ui_windows (2), use_cases','data_entities':'projects','entity_fields':'data_entities','use_case_fields':'use_cases, entity_fields','model_checks':'projects'}
def card(n):
    rows_=''
    for f in T[n]:
        a=f.split('|'); nm,tp=a[0],a[1]; k=a[2] if len(a)>2 else ''
        ic={'pk':'<b style="color:#d4a017">&#128273;</b>','fk':'<b style="color:#94a3b8">&#9670;</b>','':'&nbsp;&nbsp;'}[k]
        rows_+=f'<div class="r">{ic} <span class="n">{nm}</span> <span class="t">{tp}</span></div>'
    fk=f'<div class="fk">FK: {FK[n]}</div>' if FK[n] else ''
    return f'<div class="c"><div class="h">{n}</div>{rows_}{fk}</div>'
CSSER='''body{background:#fff;margin:0;padding:10px;font-family:Segoe UI,Arial,sans-serif}
.g{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:16px;width:960px;align-items:start}
.c{border:2px solid #3a7ebf;border-radius:8px;background:#fff;overflow:hidden}
.h{background:#3a7ebf;color:#fff;font-weight:700;text-align:center;padding:5px;font-size:13px}
.r{font-size:11px;padding:2px 8px;color:#222;white-space:nowrap}.n{font-weight:600}.t{color:#777;font-size:10px}
.fk{font-size:10px;color:#64748b;border-top:1px dashed #cbd5e1;margin-top:4px;padding:3px 8px;font-style:italic}'''
def er(rows_,name):
    body=''.join('<div class="g">'+''.join(card(n) for n in r)+'</div>' for r in rows_)
    shot(f'<!DOCTYPE html><html><head><meta charset="UTF-8"><style>{CSSER}</style></head><body>{body}</body></html>',name,1000,1900)
er([['users','projects','llm_models'],['project_files','llm_model_fixes','verification_jobs'],['verification_discrepancies','reverse_engineering_docs']],'fig18')
er([['use_cases','actors','diagrams'],['ui_windows','window_use_cases','window_transitions'],['data_entities','entity_fields','use_case_fields'],['model_checks']],'fig19')
