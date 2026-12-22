"""Поведенческая проверка патчей ИС: применяем их к копии репозитория и гоняем бизнес-правила из ТЗ через TestClient."""
import os, shutil, subprocess, sys, tempfile, glob

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'library-app')


def run_suite(root, label):
    sys.path.insert(0, os.path.join(root, 'backend'))
    for m in [m for m in sys.modules if m == 'app' or m.startswith('app.')]:
        del sys.modules[m]
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    res = {}
    book = c.post('/books', json={'title': 'T', 'author': 'A', 'isbn': '1', 'copies_total': 9}).json()
    r = c.post('/readers', json={'full_name': 'Иван', 'email': 'i@x.ru'})
    res['UC-02 номер читательского билета в ответе'] = 'card_number' in r.json()
    reader = r.json()
    codes = [c.post('/loans', json={'reader_id': reader['id'], 'book_id': book['id']}).status_code for _ in range(4)]
    res['UC-03 четвёртая книга отклонена (409)'] = codes == [201, 201, 201, 409]
    loan_id = c.post('/loans', json={'reader_id': c.post('/readers', json={'full_name': 'П', 'email': 'p@x.ru'}).json()['id'], 'book_id': book['id']}).json()['id']
    try:
        renew = [c.post(f'/loans/{loan_id}/renew').status_code for _ in range(3)]
    except Exception as e:  # ошибка валидации модели без обработчика даёт исключение, а не ответ 4xx
        renew = [f'исключение {type(e).__name__}']
    res['UC-05 третье продление отклонено (409)'] = renew == [200, 200, 409]
    res['_codes'] = (codes, renew)
    sys.path.pop(0)
    print(f'--- {label}')
    for k, v in res.items():
        if not k.startswith('_'):
            print(('  OK    ' if v else '  FAIL  ') + k)
    print('  (ответы выдачи / продления):', res['_codes'])
    return all(v for k, v in res.items() if not k.startswith('_'))


def copy_repo():
    d = tempfile.mkdtemp()
    shutil.copytree(SRC, d + '/r', ignore=shutil.ignore_patterns('__pycache__'))
    return d + '/r'


base = copy_repo()
ok_base = run_suite(base, 'исходный код (без патчей)')
patched = copy_repo()
patches = sorted(glob.glob(os.path.join(HERE, 'patch_3[6-9]*.diff')))
for p in patches:
    subprocess.run(['git', 'apply', '--ignore-whitespace', p], cwd=patched, check=True)
print('применено патчей:', [os.path.basename(p) for p in patches])
ok_patched = run_suite(patched, 'после патчей ИС')
print('ИТОГ: до', 'пройдено' if ok_base else 'не пройдено', '| после', 'пройдено' if ok_patched else 'не пройдено')
