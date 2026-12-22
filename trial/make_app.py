"""Создаёт trial/library-app: учебный сервис с намеренно внесёнными дефектами (эталон в ground_truth.json)."""
import os, subprocess, json, shutil
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'library-app')
shutil.rmtree(ROOT, ignore_errors=True)
FILES = {}

FILES['backend/app/db.py'] = r'''"""Хранилище в памяти: достаточно для учебного сервиса."""
BOOKS: dict[str, dict] = {}
READERS: dict[str, dict] = {}
LOANS: dict[str, dict] = {}
'''

FILES['backend/app/models.py'] = r'''from datetime import date
from typing import Optional

from pydantic import BaseModel, Field


class Book(BaseModel):
    id: str
    title: str = Field(max_length=255)
    author: str = Field(max_length=255)
    isbn: str
    copies_total: int = Field(ge=1)
    copies_available: int = Field(ge=0)


class Reader(BaseModel):
    id: str
    full_name: str = Field(max_length=255)
    email: str


class Loan(BaseModel):
    id: str
    book_id: str
    reader_id: str
    issued_at: date
    due_at: date
    returned_at: Optional[date] = None
    renewals: int = Field(ge=0, le=2, default=0)
'''

FILES['backend/app/catalog/books.py'] = r'''import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..db import BOOKS
from ..models import Book

router = APIRouter(prefix="/books", tags=["catalog"])


class NewBook(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    author: str = Field(min_length=1, max_length=255)
    isbn: str
    copies_total: int = Field(ge=1)


@router.post("", response_model=Book, status_code=201)
def add_book(payload: NewBook) -> Book:
    if any(b["isbn"] == payload.isbn for b in BOOKS.values()):
        raise HTTPException(status_code=409, detail="Книга с таким ISBN уже есть")
    book = Book(
        id=str(uuid.uuid4()),
        title=payload.title,
        author=payload.author,
        isbn=payload.isbn,
        copies_total=payload.copies_total,
        copies_available=payload.copies_total,
    )
    BOOKS[book.id] = book.model_dump()
    return book
'''

FILES['backend/app/readers/service.py'] = r'''import uuid

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ..db import READERS
from ..models import Reader

router = APIRouter(prefix="/readers", tags=["readers"])


class NewReader(BaseModel):
    full_name: str = Field(min_length=1, max_length=255)
    email: str


@router.post("", response_model=Reader, status_code=201)
def register_reader(payload: NewReader) -> Reader:
    if any(r["email"] == payload.email for r in READERS.values()):
        raise HTTPException(status_code=409, detail="Читатель с таким email уже зарегистрирован")
    reader = Reader(id=str(uuid.uuid4()), full_name=payload.full_name, email=payload.email)
    READERS[reader.id] = reader.model_dump()
    return reader
'''

FILES['backend/app/lending/issuing.py'] = r'''import uuid
from datetime import date, timedelta

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..db import BOOKS, LOANS, READERS
from ..models import Loan

router = APIRouter(prefix="/loans", tags=["lending"])

LOAN_DAYS = 14


class IssueRequest(BaseModel):
    reader_id: str
    book_id: str


@router.post("", response_model=Loan, status_code=201)
def issue_book(payload: IssueRequest) -> Loan:
    reader = READERS.get(payload.reader_id)
    book = BOOKS.get(payload.book_id)
    if reader is None or book is None:
        raise HTTPException(status_code=404, detail="Читатель или книга не найдены")
    if book["copies_available"] < 1:
        raise HTTPException(status_code=409, detail="Свободных экземпляров нет")
    book["copies_available"] -= 1
    today = date.today()
    loan = Loan(
        id=str(uuid.uuid4()),
        book_id=book["id"],
        reader_id=reader["id"],
        issued_at=today,
        due_at=today + timedelta(days=LOAN_DAYS),
    )
    LOANS[loan.id] = loan.model_dump()
    return loan
'''

FILES['backend/app/lending/returns.py'] = r'''from datetime import date

from fastapi import APIRouter, HTTPException

from ..db import BOOKS, LOANS
from ..models import Loan

router = APIRouter(prefix="/loans", tags=["lending"])


@router.post("/{loan_id}/return", response_model=Loan)
def return_book(loan_id: str) -> Loan:
    loan = LOANS.get(loan_id)
    if loan is None:
        raise HTTPException(status_code=404, detail="Выдача не найдена")
    if loan["returned_at"] is not None:
        raise HTTPException(status_code=409, detail="Книга уже возвращена")
    loan["returned_at"] = date.today()
    BOOKS[loan["book_id"]]["copies_available"] += 1
    return Loan(**loan)
'''

FILES['backend/app/lending/renewals.py'] = r'''from datetime import date, timedelta

from fastapi import APIRouter, HTTPException

from ..db import LOANS
from ..models import Loan

router = APIRouter(prefix="/loans", tags=["lending"])

RENEW_DAYS = 7


@router.post("/{loan_id}/renew", response_model=Loan)
def extend_due_date(loan_id: str) -> Loan:
    loan = LOANS.get(loan_id)
    if loan is None:
        raise HTTPException(status_code=404, detail="Выдача не найдена")
    if loan["due_at"] < date.today():
        raise HTTPException(status_code=409, detail="Выдача просрочена, продление невозможно")
    loan["due_at"] = loan["due_at"] + timedelta(days=RENEW_DAYS)
    loan["renewals"] += 1
    return Loan(**loan)
'''

FILES['backend/app/main.py'] = r'''from fastapi import FastAPI

from .catalog import books
from .db import BOOKS, LOANS, READERS
from .lending import issuing, renewals, returns
from .readers import service as readers_service

app = FastAPI(title="Library")
app.include_router(books.router)
app.include_router(readers_service.router)
app.include_router(issuing.router)
app.include_router(returns.router)
app.include_router(renewals.router)


@app.post("/admin/purge")
def purge_all() -> dict:
    """Служебная очистка данных."""
    BOOKS.clear()
    READERS.clear()
    LOANS.clear()
    return {"ok": True}
'''

FILES['frontend/src/App.tsx'] = r'''import { BrowserRouter, Route, Routes } from 'react-router-dom';
import CatalogPage from './pages/CatalogPage';
import AddBookPage from './pages/AddBookPage';
import RegisterReaderPage from './pages/RegisterReaderPage';
import IssueBookPage from './pages/IssueBookPage';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CatalogPage />} />
        <Route path="/books/new" element={<AddBookPage />} />
        <Route path="/readers/new" element={<RegisterReaderPage />} />
        <Route path="/loans/new" element={<IssueBookPage />} />
      </Routes>
    </BrowserRouter>
  );
}
'''

FILES['frontend/src/pages/CatalogPage.tsx'] = r'''import { Link } from 'react-router-dom';

export default function CatalogPage() {
  return (
    <main>
      <h1>Каталог книг</h1>
      <nav>
        <Link to="/books/new">+ Книга</Link>
        <Link to="/readers/new">Новый читатель</Link>
        <Link to="/loans/new">Выдать</Link>
      </nav>
    </main>
  );
}
'''

FILES['frontend/src/pages/AddBookPage.tsx'] = r'''import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

export default function AddBookPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [isbn, setIsbn] = useState('');
  const [copies, setCopies] = useState(1);

  async function submit(e: FormEvent) {
    e.preventDefault();
    await fetch('/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, author, isbn, copies_total: copies }),
    });
    navigate('/');
  }

  return (
    <form onSubmit={submit}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название" />
      <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Автор" />
      <input value={isbn} onChange={(e) => setIsbn(e.target.value)} placeholder="ISBN" />
      <input type="number" value={copies} onChange={(e) => setCopies(Number(e.target.value))} />
      <button type="submit">Сохранить</button>
    </form>
  );
}
'''

FILES['frontend/src/pages/RegisterReaderPage.tsx'] = r'''import { FormEvent, useState } from 'react';

export default function RegisterReaderPage() {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [result, setResult] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = await fetch('/readers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: fullName, email }),
    });
    setResult(res.ok ? 'Читатель зарегистрирован' : 'Ошибка регистрации');
  }

  return (
    <form onSubmit={submit}>
      <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="ФИО" />
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
      <button type="submit">Зарегистрировать</button>
      <p>{result}</p>
    </form>
  );
}
'''

FILES['frontend/src/pages/IssueBookPage.tsx'] = r'''import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

export default function IssueBookPage() {
  const navigate = useNavigate();
  const [readerId, setReaderId] = useState('');
  const [bookId, setBookId] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    await fetch('/loans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reader_id: readerId, book_id: bookId }),
    });
    navigate('/loans');
  }

  return (
    <form onSubmit={submit}>
      <input value={readerId} onChange={(e) => setReaderId(e.target.value)} placeholder="Читатель" />
      <input value={bookId} onChange={(e) => setBookId(e.target.value)} placeholder="Книга" />
      <button type="submit">Оформить</button>
    </form>
  );
}
'''

for rel, content in FILES.items():
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8', newline='\n').write(content)

truth = {
  "note": "Эталон: что на самом деле реализовано в trial/library-app. Дефекты внесены автором теста намеренно.",
  "USE_CASE": {
    "Добавление книги в каталог": {"truth": "OK", "ref": "backend/app/catalog/books.py"},
    "Регистрация читателя": {"truth": "OK", "ref": "backend/app/readers/service.py"},
    "Выдача книги читателю": {"truth": "DEFECT", "ref": "backend/app/lending/issuing.py", "defect": "нет правила «не более трёх книг на руках»"},
    "Возврат книги": {"truth": "OK", "ref": "backend/app/lending/returns.py"},
    "Продление срока выдачи": {"truth": "DEFECT", "ref": "backend/app/lending/renewals.py", "defect": "нет лимита двух продлений"},
    "Поиск книг в каталоге": {"truth": "MISSING", "ref": None, "defect": "поиск не реализован ни в API, ни в интерфейсе"}
  },
  "WINDOW": {
    "Каталог книг": {"truth": "OK", "ref": "frontend/src/pages/CatalogPage.tsx"},
    "Добавление книги": {"truth": "OK", "ref": "frontend/src/pages/AddBookPage.tsx"},
    "Регистрация читателя": {"truth": "OK", "ref": "frontend/src/pages/RegisterReaderPage.tsx"},
    "Выдача книги": {"truth": "OK", "ref": "frontend/src/pages/IssueBookPage.tsx"},
    "Выдачи читателя": {"truth": "MISSING", "ref": None, "defect": "страницы и маршрута нет"}
  },
  "ENTITY": {
    "Book": {"truth": "OK", "ref": "backend/app/models.py"},
    "Reader": {"truth": "DEFECT", "ref": "backend/app/models.py", "defect": "нет поля card_number"},
    "Loan": {"truth": "OK", "ref": "backend/app/models.py"}
  },
  "TRANSITION": {
    "Каталог книг → Добавление книги": {"truth": "OK"},
    "Добавление книги → Каталог книг": {"truth": "OK"},
    "Каталог книг → Регистрация читателя": {"truth": "OK"},
    "Каталог книг → Выдача книги": {"truth": "OK"},
    "Выдача книги → Выдачи читателя": {"truth": "MISSING", "defect": "navigate('/loans'), маршрута нет"},
    "Выдачи читателя → Каталог книг": {"truth": "MISSING", "defect": "страницы-источника нет"}
  },
  "undocumented": ["POST /admin/purge"]
}
json.dump(truth, open(os.path.join(os.path.dirname(ROOT), 'ground_truth.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)

git = ['git', '-c', 'user.name=trial', '-c', 'user.email=trial@local']
subprocess.run(['git', 'init', '-q', '-b', 'main'], cwd=ROOT, check=True)
subprocess.run(['git', 'add', '-A'], cwd=ROOT, check=True)
subprocess.run(git + ['commit', '-q', '-m', 'library app'], cwd=ROOT, check=True)
print('files:', len(FILES), '| repo:', ROOT)
