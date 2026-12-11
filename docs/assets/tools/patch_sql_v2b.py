f='F:/Projects/My/Archy/v2/archy_db.sql'
s=open(f,encoding='utf-8').read()
open('C:/Users/greg/.claude/jobs/bb45f810/tmp/archy_db_v2_before_audit.sql','w',encoding='utf-8').write(s)
def rep(a,b,n=1):
    global s
    assert s.count(a)==n,(a[:70],s.count(a)); s=s.replace(a,b)

# alternative scenarios: a list (condition + system actions)
rep("`alt_scenarios` TEXT NULL COMMENT 'Альтернативные сценарии',",
    "`alt_scenarios` JSON NULL COMMENT 'Альтернативные сценарии: список, в каждом условие (condition) и действия системы (text)',")
def alt(cond,text): return "JSON_OBJECT('condition', '"+cond+"', 'text', '"+text+"')"
pairs=[("'Адрес не указан: выводится сообщение об ошибке.'",
        "JSON_ARRAY("+alt('Адрес не указан','Система выводит сообщение об ошибке.')+", "+alt('Адрес вне зоны доставки','Система выводит сообщение, заявка не создаётся.')+")"),
       ("'Нет свободных курьеров: выводится сообщение.'","JSON_ARRAY("+alt('Нет свободных курьеров','Система выводит сообщение.')+")"),
       ("'Заказов нет: выводится сообщение «Заказов пока нет».'","JSON_ARRAY("+alt('Заказов нет','Система выводит сообщение «Заказов пока нет».')+")"),
       ("'Заявок нет: выводится пустой список.'","JSON_ARRAY("+alt('Заявок нет','Система выводит пустой список.')+")"),
       ("'Неверный пароль: выводится сообщение об ошибке.'","JSON_ARRAY("+alt('Неверный пароль','Система выводит сообщение об ошибке.')+")"),
       ("'Номер недоступен: уведомление повторяется до трёх раз.'","JSON_ARRAY("+alt('Номер недоступен','Уведомление повторяется до трёх раз.')+")"),
       ("'Период не указан: выводится сообщение об ошибке.'","JSON_ARRAY("+alt('Период не указан','Система выводит сообщение об ошибке.')+")")]
for a,b in pairs: rep(a,b)

# transitions: optional condition
rep("    `action` VARCHAR(255) NOT NULL COMMENT 'Действие (кнопка или элемент интерфейса)',\n",
    "    `action` VARCHAR(255) NOT NULL COMMENT 'Действие (кнопка или элемент интерфейса)',\n    `transition_condition` VARCHAR(255) NULL COMMENT 'Условие перехода, если одно действие ведёт в разные окна (п. 1.6)',\n")
a=s.index("INSERT INTO `window_transitions`"); b=s.index(';',a)+1
s=s[:a]+"""INSERT INTO `window_transitions` (`project_id`, `from_window_id`, `to_window_id`, `action`, `transition_condition`, `use_case_id`) VALUES
(1, 1, 2, 'Кнопка «Войти»', 'Пользователь - диспетчер', 6),
(1, 1, 4, 'Кнопка «Войти»', 'Пользователь - клиент', 6),
(1, 2, 6, 'Кнопка «Назначить курьера»', NULL, 2),
(1, 6, 2, 'Кнопка «Назначить»', NULL, 2),
(1, 2, 7, 'Пункт меню «Отчёты»', NULL, 8),
(1, 7, 2, 'Кнопка «Назад»', NULL, 8),
(1, 2, 8, 'Пункт меню «Уведомления»', NULL, 7),
(1, 4, 3, 'Кнопка «+ Новая заявка»', NULL, 1),
(1, 3, 4, 'Кнопка «Создать заявку»', NULL, 1),
(1, 4, 5, 'Клик по строке заказа', NULL, 3),
(1, 5, 4, 'Кнопка «Отменить заказ»', NULL, 4);"""+s[b:]
open(f,'w',encoding='utf-8').write(s)
print('ok')
