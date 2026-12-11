/**
 * Русско-английский словарь предметных слов для сопоставления модели ТЗ с кодом.
 *
 * Модель ТЗ пишется по-русски («Карточка заказа»), а код — по-английски
 * (`OrderCard.tsx`). Транслит здесь не помогает: «Заказы» → `zakazy` ≠ `Orders`.
 * Словарь даёт латинские «псевдонимы» русских слов, по которым ищутся файлы,
 * классы и маршруты. Это эвристика, а не перевод: список покрывает типовые
 * сущности и экраны учётных систем.
 */

/** слово (в нижнем регистре, ё→е) → латинские псевдонимы */
const DICT: Record<string, string[]> = {
  // документы и операции
  заказ: ['order'],
  заказы: ['orders', 'order'],
  заказа: ['order'],
  заказов: ['orders', 'order'],
  заявка: ['request', 'ticket', 'application'],
  заявки: ['requests', 'ticket'],
  заявок: ['requests', 'ticket'],
  карточка: ['card', 'detail'],
  карточку: ['card', 'detail'],
  карточки: ['card', 'detail'],
  счет: ['invoice', 'account'],
  счета: ['invoices', 'account'],
  счёт: ['invoice', 'account'],
  договор: ['contract'],
  договоры: ['contracts', 'contract'],
  проект: ['project'],
  проекты: ['projects', 'project'],
  задача: ['task'],
  задачи: ['tasks', 'task'],
  задач: ['tasks', 'task'],
  документ: ['document'],
  документы: ['documents', 'document'],
  отчет: ['report'],
  отчёт: ['report'],
  отчеты: ['reports', 'report'],
  акт: ['act'],
  накладная: ['waybill', 'invoice'],

  // участники
  клиент: ['client', 'customer'],
  клиенты: ['clients', 'customer'],
  клиента: ['client', 'customer'],
  покупатель: ['buyer', 'customer'],
  пользователь: ['user'],
  пользователи: ['users', 'user'],
  сотрудник: ['employee', 'staff'],
  сотрудники: ['employees', 'staff'],
  администратор: ['admin'],
  менеджер: ['manager'],
  курьер: ['courier'],
  курьеры: ['couriers', 'courier'],
  поставщик: ['supplier', 'vendor'],
  поставщики: ['suppliers', 'vendor'],
  исполнитель: ['executor', 'assignee'],
  автор: ['author'],
  роль: ['role'],
  роли: ['roles', 'role'],

  // товары и склад
  товар: ['product', 'item', 'goods'],
  товары: ['products', 'item'],
  товаров: ['products', 'item'],
  продукт: ['product'],
  продукция: ['products', 'product'],
  каталог: ['catalog', 'catalogue'],
  категория: ['category'],
  категории: ['categories', 'category'],
  склад: ['warehouse', 'stock'],
  склада: ['warehouse', 'stock'],
  остатки: ['stock', 'balance'],
  остаток: ['stock', 'balance'],
  корзина: ['cart', 'basket'],
  цена: ['price'],
  цены: ['prices', 'price'],
  скидка: ['discount'],
  оплата: ['payment', 'pay'],
  платеж: ['payment'],
  платёж: ['payment'],
  доставка: ['delivery', 'shipping'],
  доставки: ['delivery', 'shipping'],
  отгрузка: ['shipment', 'shipping'],
  адрес: ['address'],
  адреса: ['addresses', 'address'],

  // интерфейс
  окно: ['window', 'screen', 'page'],
  окна: ['windows', 'screen', 'page'],
  экран: ['screen', 'page'],
  форма: ['form'],
  формы: ['forms', 'form'],
  список: ['list'],
  списка: ['list'],
  таблица: ['table', 'grid'],
  главная: ['home', 'main', 'dashboard'],
  панель: ['panel', 'dashboard'],
  профиль: ['profile'],
  настройки: ['settings', 'setting'],
  настройка: ['settings', 'setting'],
  авторизация: ['login', 'auth', 'signin'],
  вход: ['login', 'signin', 'auth'],
  регистрация: ['register', 'signup'],
  уведомление: ['notification', 'notify'],
  уведомления: ['notifications', 'notification'],
  сообщение: ['message'],
  сообщения: ['messages', 'message'],
  поиск: ['search'],
  фильтр: ['filter'],
  фильтры: ['filters', 'filter'],
  редактор: ['editor'],
  детали: ['details', 'detail'],
  просмотр: ['view'],
  создание: ['create', 'new'],
  редактирование: ['edit', 'update'],
  удаление: ['delete', 'remove'],
  согласование: ['approval', 'approve'],
  статус: ['status'],
  статусы: ['statuses', 'status'],
  история: ['history'],
  журнал: ['log', 'journal'],
  архив: ['archive'],
  корзина_удаленных: ['trash'],
  документооборот: ['workflow'],
  справочник: ['reference', 'dictionary'],
  справочники: ['references', 'dictionary'],
  график: ['schedule'],
  календарь: ['calendar'],
  файл: ['file'],
  файлы: ['files', 'file'],
  изображение: ['image', 'picture'],
  фото: ['photo', 'image'],
  подпись: ['signature'],
  печать: ['print'],

  // действия (в названиях экранов и прецедентов)
  оформление: ['create', 'checkout'],
  оформления: ['create', 'checkout'],
  оформление_заказа: ['createorder', 'checkout'],
  добавление: ['add', 'create'],
  изменение: ['edit', 'update'],
  назначение: ['assign'],
  назначения: ['assign'],
  отмена: ['cancel'],
  отмены: ['cancel'],
  закрытие: ['close'],
  подтверждение: ['confirm'],
  регистрации: ['register'],
  возврат: ['return', 'refund'],
  возвраты: ['returns', 'refund'],
  приемка: ['receipt', 'accept'],
  приёмка: ['receipt', 'accept'],
  проверка: ['check', 'verify', 'validation'],
  проверки: ['check', 'verify'],
  валидация: ['validation', 'valid'],
  расчет: ['calc', 'calculation'],
  расчёт: ['calc', 'calculation'],
  статистика: ['statistics', 'stats'],
  аналитика: ['analytics', 'analysis'],
};

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');

/** Транслитерация для грубого «слепка» названия. */
const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export const translitRu = (s: string) =>
  norm(s)
    .split('')
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join('');

const identKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Латинские ключи названия для поиска в коде.
 * «Карточка заказа» → ['kartochkazakaza', 'card', 'order'].
 * Первым идёт транслит всего названия, затем — псевдонимы отдельных слов.
 */
export function nameKeys(name: string): string[] {
  const keys: string[] = [];
  const full = identKey(translitRu(name));
  if (full.length > 3) keys.push(full);

  const words = norm(name)
    .split(/[^a-zа-я0-9]+/i)
    .filter(Boolean);

  for (const w of words) {
    for (const alias of DICT[w] ?? []) {
      const k = identKey(alias);
      if (k.length > 2 && !keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

/**
 * Лучший файл по набору ключей: побеждает файл с наибольшим числом совпавших
 * ключей (длинные ключи весомее). Возвращает undefined, если совпадений нет.
 */
export function bestFileMatch(
  files: Iterable<string>,
  keys: string[],
  exclude?: string,
): string | undefined {
  const usable = keys.filter((k) => k.length > 3);
  if (usable.length === 0) return undefined;

  let best: string | undefined;
  let bestScore = 0;
  for (const file of files) {
    if (file === exclude) continue;
    const key = identKey(file);
    let score = 0;
    for (const k of usable) if (key.includes(k)) score += Math.min(k.length, 12);
    if (score > bestScore) {
      bestScore = score;
      best = file;
    }
  }
  return bestScore > 0 ? best : undefined;
}

/** Имя компонента по пути файла: web/src/pages/OrderCard.tsx → ordercard. */
export const baseIdent = (file: string) =>
  identKey((file.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, ''));

export { identKey };
