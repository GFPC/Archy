/**
 * Разбор Python настоящим парсером (модуль ast). Запускается как `python -c <скрипт>`,
 * на вход (stdin) получает [{path, content}], на выход (stdout) отдаёт JSON.
 * Код проверяемого репозитория не импортируется и не исполняется: только разбор синтаксического дерева.
 */
export const PY_AST_SCRIPT = String.raw`
import ast, json, sys

files = json.load(sys.stdin)
HTTP = {"get", "post", "put", "patch", "delete", "head", "options"}


def seg(src, node):
    try:
        return ast.get_source_segment(src, node) or ""
    except Exception:
        return ""


def const_str(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def kw(call, name):
    for k in call.keywords:
        if k.arg == name:
            return k.value
    return None


def status_codes(fn):
    codes = []
    for n in ast.walk(fn):
        if isinstance(n, ast.Call) and getattr(n.func, "id", getattr(n.func, "attr", "")) == "HTTPException":
            v = kw(n, "status_code")
            if isinstance(v, ast.Constant) and isinstance(v.value, int):
                codes.append(v.value)
    return codes


out = {"endpoints": [], "classes": [], "models": [], "errors": []}
routers = {}      # (file, var) -> prefix внутри файла
includes = []     # (file, ref, prefix) вызовы include_router
imports = {}      # file -> {alias: "пакет/модуль"}
local_eps = []    # эндпоинты до подстановки префиксов

for f in files:
    path, src = f["path"], f["content"]
    if not path.endswith(".py"):
        continue
    try:
        tree = ast.parse(src)
    except SyntaxError as e:
        out["errors"].append(path + ": " + str(e))
        continue
    imp = imports.setdefault(path, {})
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            mod = (node.module or "").replace(".", "/")
            for a in node.names:
                imp[a.asname or a.name] = (mod + "/" + a.name).strip("/")
        elif isinstance(node, ast.Import):
            for a in node.names:
                imp[a.asname or a.name.split(".")[-1]] = a.name.replace(".", "/")
    for node in ast.walk(tree):
        # APIRouter(prefix="...") / FastAPI()
        if isinstance(node, ast.Assign) and isinstance(node.value, ast.Call):
            name = getattr(node.value.func, "id", getattr(node.value.func, "attr", ""))
            if name in ("APIRouter", "FastAPI", "Blueprint", "Flask") and node.targets and isinstance(node.targets[0], ast.Name):
                pv = kw(node.value, "prefix") or kw(node.value, "url_prefix")
                routers[(path, node.targets[0].id)] = const_str(pv) or ""
        # app.include_router(x.router, prefix="...") / router.include_router(router=x.router, prefix="...")
        if isinstance(node, ast.Call) and getattr(node.func, "attr", "") in ("include_router", "register_blueprint", "add_router"):
            ref = node.args[0] if node.args else (kw(node, "router") or kw(node, "blueprint"))
            if node.args and len(node.args) > 1 and getattr(node.func, "attr", "") == "add_router" and const_str(node.args[0]) is not None:
                # NinjaAPI.add_router("/prefix", router)
                pref = const_str(node.args[0])
                ref = node.args[1]
            else:
                pref = const_str(kw(node, "prefix")) or const_str(kw(node, "url_prefix")) or ""
            recv = node.func.value.id if isinstance(node.func.value, ast.Name) else ""
            if isinstance(ref, ast.Attribute) and isinstance(ref.value, ast.Name):
                includes.append((path, ref.value.id, pref, ref.attr, recv))
            elif isinstance(ref, ast.Name):
                includes.append((path, "", pref, ref.id, recv))
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            eps = []
            for d in node.decorator_list:
                if isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute):
                    meth = d.func.attr.lower()
                    owner = d.func.value.id if isinstance(d.func.value, ast.Name) else ""
                    if meth in HTTP and d.args:
                        eps.append((owner, meth.upper(), const_str(d.args[0]) or ""))
                    elif meth == "route" and d.args:
                        ms = kw(d, "methods")
                        m0 = "GET"
                        if isinstance(ms, (ast.List, ast.Tuple)) and ms.elts and const_str(ms.elts[0]):
                            m0 = const_str(ms.elts[0]).upper()
                        eps.append((owner, m0, const_str(d.args[0]) or ""))
                    elif meth in HTTP and not d.args:
                        eps.append((owner, meth.upper(), ""))
            codes = status_codes(node)
            for owner, meth, sub in eps:
                local_eps.append({"file": path, "owner": owner, "method": meth, "sub": sub, "handler": node.name, "line": node.lineno, "statuses": codes})
            if not node.name.startswith("_"):
                note = ", ".join(m + " " + s for _, m, s in eps)
                if codes:
                    note += "; ошибки HTTP: " + ",".join(str(c) for c in sorted(set(codes)))
                out["classes"].append({"name": node.name, "file": path, "line": node.lineno, "kind": "function", "methods": [], "fields": [], "note": note})
        elif isinstance(node, ast.ClassDef):
            bases = [seg(src, b) for b in node.bases]
            is_model = any(b.endswith("BaseModel") or b.endswith("Base") or b.endswith("Model") or b.endswith("SQLModel") for b in bases)
            fields = []
            for st in node.body:
                if isinstance(st, ast.AnnAssign) and isinstance(st.target, ast.Name):
                    fields.append({"name": st.target.id, "type": seg(src, st.annotation), "nullable": "Optional" in seg(src, st.annotation) or "None" in seg(src, st.annotation), "default": seg(src, st.value) if st.value is not None else ""})
            methods = [{"name": m.name, "line": m.lineno} for m in node.body if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))]
            out["classes"].append({"name": node.name, "file": path, "line": node.lineno, "kind": "class", "methods": methods, "fields": [x["name"] for x in fields], "note": ""})
            if is_model and fields:
                out["models"].append({"name": node.name, "file": path, "line": node.lineno, "fields": fields})


def module_of(path):
    return path[:-3] if path.endswith(".py") else path


def full_prefix(file, var, depth=0):
    """Префикс подключения роутера: цепочка include_router вверх до приложения."""
    if depth > 6:
        return ""
    for (ifile, owner_mod, pref, attr, recv) in includes:
        hit = False
        fm = file[:-3]
        if fm.endswith("/__init__"):
            fm = fm[:-9]
        if owner_mod:
            mod = imports.get(ifile, {}).get(owner_mod, "")
            hit = bool(mod) and attr == var and fm.endswith(mod)
        else:
            # роутер объявлен в том же файле, где подключается, либо импортирован по имени
            imp = imports.get(ifile, {}).get(attr, "")
            hit = attr == var and (ifile == file or (bool(imp) and fm.endswith(imp.rsplit("/", 1)[0])))
        if hit:
            parent = full_prefix(ifile, recv, depth + 1) + routers.get((ifile, recv), "") if recv else ""
            return parent + pref
    return ""


for ep in local_eps:
    own = routers.get((ep["file"], ep["owner"]), "")
    path = (full_prefix(ep["file"], ep["owner"]) + own + ep["sub"]) or "/"
    if not path.startswith("/"):
        path = "/" + path
    out["endpoints"].append({"method": ep["method"], "path": path, "file": ep["file"], "line": ep["line"], "handler": ep["handler"], "statuses": ep["statuses"]})

json.dump(out, sys.stdout, ensure_ascii=False)
`;
