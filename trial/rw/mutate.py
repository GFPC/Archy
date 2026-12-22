"""Мутации кода с известным эталоном: delete — удалить обработчик целиком, rule — удалить первую проверку с raise в обработчике.
Использование: python mutate.py <каталог репозитория> <plan.json>; печатает JSON с итогом по каждой мутации."""
import ast, json, os, sys


def find_fn(tree, name):
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name:
            return n
    return None


def span(fn, kind):
    if kind == 'delete':
        start = min([d.lineno for d in fn.decorator_list] + [fn.lineno])
        return start, fn.end_lineno
    for n in ast.walk(fn):
        if isinstance(n, ast.If) and any(isinstance(x, ast.Raise) for x in ast.walk(n)):
            return n.lineno, n.end_lineno
    return None


def apply(root, plan):
    out = []
    by_file = {}
    for it in plan:
        by_file.setdefault(it['file'], []).append(it)
    for file, items in by_file.items():
        path = os.path.join(root, file)
        src = open(path, encoding='utf-8').read()
        lines = src.split('\n')
        ranges = []
        for it in items:
            res = {'id': it['id'], 'kind': it['kind'], 'file': file, 'handler': it['handler'], 'applied': False}
            try:
                fn = find_fn(ast.parse(src), it['handler'])
                sp = span(fn, it['kind']) if fn else None
                if sp:
                    trial = lines[: sp[0] - 1] + lines[sp[1]:]
                    ast.parse('\n'.join(trial))  # изменённый файл обязан остаться корректным Python
                    if not any(not (sp[1] < a or sp[0] > b) for a, b in ranges):
                        ranges.append(sp)
                        res.update(applied=True, lines=sp[1] - sp[0] + 1, removed=lines[sp[0] - 1].strip()[:80])
                    else:
                        res['reason'] = 'пересекается с другой мутацией'
                else:
                    res['reason'] = 'обработчик или правило не найдены'
            except SyntaxError as e:
                res['reason'] = 'после удаления был бы некорректный код: ' + str(e)[:60]
            out.append(res)
        keep = [l for i, l in enumerate(lines, 1) if not any(a <= i <= b for a, b in ranges)]
        new = '\n'.join(keep)
        ast.parse(new)
        open(path, 'w', encoding='utf-8', newline='\n').write(new)
    return out


if __name__ == '__main__':
    print(json.dumps(apply(sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8'))), ensure_ascii=False))
