"""
Проверка документа ТЗ, сгенерированного Archy, на соответствие эталону
docs/doc.docx: параметры страницы, стили, нумерация, колонтитул, рисунки.

Запуск: python server/test/gost_docx_check.py <путь к .docx>
"""
import docx
import sys
import re
import zipfile
from docx.shared import Pt

path = sys.argv[1] if len(sys.argv) > 1 else "out.docx"
d = docx.Document(path)
ok = True
fails = []


def check(name, condition, detail=""):
    global ok
    if condition:
        print(f"  OK   {name}" + (f" ({detail})" if detail else ""))
    else:
        ok = False
        fails.append(name)
        print(f"  FAIL {name}" + (f" ({detail})" if detail else ""))


print(f"=== {path} ===")
s = d.sections[0]
check("A4 210x297 мм",
      round(s.page_width.cm, 1) == 21.0 and round(s.page_height.cm, 1) == 29.7,
      f"{round(s.page_width.cm,1)}x{round(s.page_height.cm,1)}")
check("поля 3/1/2/2 см",
      round(s.left_margin.cm, 2) == 3.0 and round(s.right_margin.cm, 2) == 1.0
      and round(s.top_margin.cm, 2) == 2.0 and round(s.bottom_margin.cm, 2) == 2.0,
      f"L{round(s.left_margin.cm,2)} R{round(s.right_margin.cm,2)} T{round(s.top_margin.cm,2)} B{round(s.bottom_margin.cm,2)}")

# титульный лист без номера страницы
check("titlePg (титул без номера)", "titlePg" in s._sectPr.xml)

# колонтитул с полем PAGE
z = zipfile.ZipFile(path)
footers = [n for n in z.namelist() if re.match(r"word/footer\d+\.xml$", n)]
page_fields = []
for n in footers:
    x = z.read(n).decode()
    if "PAGE" in x:
        page_fields.append(n)
check("поле PAGE в колонтитуле", len(page_fields) >= 1, ", ".join(page_fields))

# стили
normal = d.styles["Normal"]
check("шрифт Times New Roman 14 пт",
      (normal.font.name == "Times New Roman") and normal.font.size == Pt(14),
      f"{normal.font.name} {normal.font.size.pt if normal.font.size else None}")

try:
    text1 = d.styles["Text1"]
    pf = text1.paragraph_format
    check("стиль Text1: абзац 1,25 см, по ширине",
          abs((pf.first_line_indent.cm if pf.first_line_indent else 0) - 1.25) < 0.02 and str(pf.alignment) == "JUSTIFY (3)",
          f"indent={round(pf.first_line_indent.cm,2) if pf.first_line_indent else None}")
except KeyError:
    check("стиль Text1", False, "стиль отсутствует")

for name, size, align in (("Heading1", 14, "CENTER (1)"), ("Heading2", 13, "JUSTIFY (3)")):
    try:
        st = d.styles[name]
        got_align = str(st.paragraph_format.alignment)
        check(f"стиль {name}: полужирный {size} пт, {align}",
              bool(st.font.bold) and st.font.size == Pt(size) and got_align == align,
              f"bold={st.font.bold} size={st.font.size.pt if st.font.size else None} align={got_align}")
    except KeyError:
        check(f"стиль {name}", False, "стиль отсутствует")

try:
    cap = d.styles["Caption1"]
    check("стиль Caption1: 12 пт, по центру",
          cap.font.size == Pt(12) and str(cap.paragraph_format.alignment) == "CENTER (1)",
          f"size={cap.font.size.pt if cap.font.size else None}")
except KeyError:
    check("стиль Caption1", False, "стиль отсутствует")

# структура
heads1 = [p.text.strip() for p in d.paragraphs if p.style.name in ("Heading1", "Heading 1")]
heads2 = [p.text.strip() for p in d.paragraphs if p.style.name in ("Heading2", "Heading 2")]
check("есть ВВЕДЕНИЕ", any("ВВЕДЕНИЕ" in h for h in heads1), str(heads1[:3]))
check("есть СОДЕРЖАНИЕ", any("СОДЕРЖАНИЕ" in h for h in heads1), str(heads1[:3]))
check("есть разделы 1.N", len(heads2) >= 2, f"разделов {len(heads2)}")

# нумерация шагов «1)»
body_xml = d.element.body.xml
check("нумерация шагов (numPr)", "<w:numPr>" in body_xml)
num_xml = z.read("word/numbering.xml").decode()
check("формат шагов %1)", "%1)" in num_xml)
check("маркер списка –", "–" in num_xml)

# рисунки
shapes = len(d.inline_shapes)
print(f"  --   встроенных рисунков: {shapes}")

# содержание (TOC)
check("поле TOC", "TOC" in body_xml)
# автообновление полей при открытии
settings = z.read("word/settings.xml").decode()
check("updateFields (обновление полей)", "updateFields" in settings)

print()
if ok:
    print("ИТОГ: документ соответствует эталону")
else:
    print(f"ИТОГ: расхождений {len(fails)}: {', '.join(fails)}")
sys.exit(0 if ok else 1)
