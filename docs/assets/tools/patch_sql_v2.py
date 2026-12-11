f='F:/Projects/My/Archy/v2/archy_db.sql'
s=open(f,encoding='utf-8').read()
def rep(a,b,n=1):
    global s
    assert s.count(a)==n,(a[:70],s.count(a)); s=s.replace(a,b)

# ---- header / drop ----
rep('(компактная схема: 12 таблиц)','(компактная схема: 13 таблиц)')
rep('DROP TABLE IF EXISTS `generated_documents`;','DROP TABLE IF EXISTS `generated_documents`;\nDROP TABLE IF EXISTS `code_links`;')

# ---- verification_jobs ----
rep('-- 10. Задачи верификации кода по модели ТЗ (п. 1.11, рис. 13)','-- 10. Задачи верификации кода по модели ТЗ (п. 1.10, рис. 12)')
rep("""    `total_use_cases_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Всего прецедентов в анализе',
    `matched_use_cases_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Полностью реализовано',
    `discrepant_use_cases_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'С расхождениями',
""","""    `total_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Всего элементов модели в проверке (прецеденты, окна, переходы, сущности)',
    `matched_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Соответствует',
    `discrepant_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Расхождение',
    `missing_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Не реализовано',
    `classes_puml` LONGTEXT NULL COMMENT 'Диаграмма классов кода в формате PlantUML для отчёта (п. 1.12)',
""")
rep("COMMENT='10. Задачи верификации кода по модели ТЗ';","COMMENT='10. Задачи верификации кода по модели ТЗ';")

# ---- new table code_links (before the discrepancies block) ----
i=s.index('-- 11. Матрица трассируемости, расхождения и автопатчи')
i=s.rfind('-- ------',0,i)
newtable='''-- -----------------------------------------------------------------------------
-- 11. Сопоставление элементов модели ТЗ с кодом (п. 1.11, рис. 13)
-- Пары "элемент модели - элемент кода". Система предлагает пары (SUGGESTED),
-- пользователь подтверждает или меняет их (CONFIRMED). Подтверждённые пары
-- сохраняются и используются при следующих проверках проекта.
-- -----------------------------------------------------------------------------
CREATE TABLE `code_links` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID пары',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `element_kind` ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY') NOT NULL COMMENT 'Тип элемента модели: прецедент, окно, переход, сущность',
    `element_id` BIGINT UNSIGNED NOT NULL COMMENT 'ID элемента в соответствующей таблице модели',
    `code_ref` VARCHAR(500) NULL COMMENT 'Элемент кода: файл, класс, метод или маршрут (NULL - не найден)',
    `status` ENUM('SUGGESTED', 'CONFIRMED', 'NOT_FOUND') NOT NULL DEFAULT 'SUGGESTED' COMMENT 'ПРЕДЛОЖЕНО, ПОДТВЕРЖДЕНО, НЕ НАЙДЕНО',
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_code_link` (`project_id`, `element_kind`, `element_id`),
    CONSTRAINT `fk_links_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='11. Сопоставление элементов модели ТЗ с кодом';

'''
s=s[:i]+newtable+s[i:]

# ---- discrepancies: generic element ----
rep('-- 11. Матрица трассируемости, расхождения и автопатчи (п. 1.12, рис. 14)\n-- check_kind: проверка прецедента, окна, перехода или данных (DTO)',
    '-- 12. Матрица трассируемости, расхождения и автопатчи (п. 1.12, рис. 14)\n-- Строка матрицы относится к одному элементу модели: прецеденту, окну, переходу или сущности.')
rep("""    `check_kind` ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'DTO') NOT NULL DEFAULT 'USE_CASE' COMMENT 'Что проверялось',
    `use_case_id` BIGINT UNSIGNED NULL COMMENT 'Прецедент модели (если удалён - NULL)',
    `use_case_code` VARCHAR(50) NOT NULL COMMENT 'Код прецедента на момент проверки',
    `use_case_title` VARCHAR(255) NOT NULL COMMENT 'Название на момент проверки',
""","""    `element_kind` ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY') NOT NULL DEFAULT 'USE_CASE' COMMENT 'Тип проверяемого элемента модели',
    `element_id` BIGINT UNSIGNED NULL COMMENT 'ID элемента модели (если элемент удалён - NULL)',
    `element_title` VARCHAR(255) NOT NULL COMMENT 'Название элемента на момент проверки (UC-01 Создание заявки на доставку)',
""")
rep("""    CONSTRAINT `fk_discrepancy_job` FOREIGN KEY (`verification_job_id`) REFERENCES `verification_jobs` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_discrepancy_uc` FOREIGN KEY (`use_case_id`) REFERENCES `use_cases` (`id`) ON DELETE SET NULL
""","""    CONSTRAINT `fk_discrepancy_job` FOREIGN KEY (`verification_job_id`) REFERENCES `verification_jobs` (`id`) ON DELETE CASCADE
""")
rep("COMMENT='11. Матрица трассируемости, расхождения и автопатчи';","COMMENT='12. Матрица трассируемости, расхождения и автопатчи';")
rep('-- 12. Сформированные ТЗ и результаты обратного проектирования (п. 1.13, 1.14, рис. 15, 16)','-- 13. Сформированные ТЗ и результаты обратного проектирования (п. 1.13, 1.14, рис. 15, 16)')
rep("COMMENT='12. Сформированные ТЗ и результаты обратного проектирования';","COMMENT='13. Сформированные ТЗ и результаты обратного проектирования';")
# the status comment of the index column
# ---- project_files comment numbers ----
rep('-- 9. Файлы сгенерированного каркаса (п. 1.9, 1.10, рис. 11, 12)','-- 9. Файлы сгенерированного каркаса (п. 1.9, рис. 11)')
rep('-- Файлы сгенерированного каркаса проекта 1 (п. 1.10)','-- Файлы сгенерированного каркаса проекта 1 (п. 1.9)')

# ---- seeds: verification + links ----
a=s.index('-- Верификация проекта 1')
b=s.index('-- Сформированные ТЗ (п. 1.13, 1.14)')
seed='''-- Сопоставление элементов модели с кодом, проект 1 (п. 1.11)
INSERT INTO `code_links` (`project_id`, `element_kind`, `element_id`, `code_ref`, `status`) VALUES
(1, 'USE_CASE', 1, 'app/use_cases/create_order.py: CreateOrderUseCase', 'CONFIRMED'),
(1, 'USE_CASE', 4, 'app/orders.py: cancel_order()', 'SUGGESTED'),
(1, 'USE_CASE', 7, NULL, 'NOT_FOUND'),
(1, 'WINDOW', 3, 'src/pages/OrderForm.tsx', 'CONFIRMED'),
(1, 'WINDOW', 5, 'src/pages/OrderCard.tsx', 'SUGGESTED'),
(1, 'TRANSITION', 8, 'маршрут /orders/new', 'CONFIRMED'),
(1, 'ENTITY', 1, 'app/domain/models.py: Order', 'SUGGESTED');

-- Верификация проекта 1 (п. 1.10-1.12). В примере показана часть строк матрицы.
INSERT INTO `verification_jobs` (`id`, `project_id`, `git_repo_url`, `git_branch`, `check_use_cases`, `check_windows_routes`, `check_dto_validation`, `check_hidden_endpoints`, `check_edge_exceptions`, `checked_files_count`, `compliance_index`, `total_elements_count`, `matched_elements_count`, `discrepant_elements_count`, `missing_elements_count`, `classes_puml`, `status`, `report_file_path`, `verified_at`) VALUES
(1, 1, 'https://github.com/myteam/delivery-service.git', 'main', TRUE, TRUE, TRUE, TRUE, TRUE, 48, 75.00, 32, 24, 5, 3,
'@startuml
class CreateOrderUseCase #d1fae5
class CancelOrderUseCase #fef3c7
class OrderCreatedDTO #d1fae5
class Order #d1fae5
CreateOrderUseCase --> OrderCreatedDTO
CreateOrderUseCase --> Order
CancelOrderUseCase --> Order
@enduml',
'COMPLETED', '/storage/reports/crm-delivery/verification_report.docx', DATE_SUB(NOW(), INTERVAL 30 MINUTE));

INSERT INTO `verification_discrepancies` (`id`, `verification_job_id`, `element_kind`, `element_id`, `element_title`, `status`, `compliance_percentage`, `code_reference`, `model_requirement`, `discrepancy_details`, `patch_code`, `patch_status`) VALUES
(1, 1, 'USE_CASE', 1, 'UC-01 Создание заявки на доставку', 'MATCHED', 100.00, 'app/use_cases/create_order.py', 'Приём заявки, валидация адресов и сохранение со статусом «Новая»', 'Код полностью соответствует модели ТЗ.', NULL, 'NONE'),
(2, 1, 'USE_CASE', 4, 'UC-04 Отмена заказа клиентом', 'DISCREPANCY', 30.00, 'app/orders.py: cancel_order()', 'ТЗ требует: проверка статуса («Только до назначения курьера»)', 'Код: app/orders.py: cancel_order() не проверяет статус курьера. Заказ можно отменить во время доставки.',
'--- a/app/orders.py
+++ b/app/orders.py
@@ -45,6 +45,8 @@
 async def cancel_order(order_id: int):
     order = await get_order(order_id)
+    if order.courier_id is not None:
+        raise BusinessRuleException("Нельзя отменить заказ после назначения курьера")
     order.status = "CANCELLED"
     await save_order(order)
     return order
', 'GENERATED'),
(3, 1, 'USE_CASE', 7, 'UC-07 Уведомление клиента по SMS о доставке', 'NOT_IMPLEMENTED', 0.00, NULL, 'Отправка SMS при успешной доставке заказа курьером', 'Событие доставки фиксируется, но вызов SmsGateway отсутствует в кодовой базе.',
'--- a/app/services/notification.py
+++ b/app/services/notification.py
@@ -12,4 +12,7 @@
 async def on_order_delivered(order):
+    sms_gateway = SmsGateway()
+    await sms_gateway.send_sms(order.customer_phone, f"Ваш заказ #{order.id} успешно доставлен!")
     logger.info(f"Order {order.id} delivered")
', 'GENERATED'),
(4, 1, 'WINDOW', 3, 'Форма заявки', 'MATCHED', 100.00, 'src/pages/OrderForm.tsx', 'Поля адресов и кнопка «Создать заявку»', 'Окно реализовано полностью.', NULL, 'NONE'),
(5, 1, 'TRANSITION', 8, 'Список заказов клиента -> Форма заявки', 'MATCHED', 100.00, 'маршрут /orders/new', 'Переход по кнопке «+ Новая заявка»', 'Маршрут существует и вызывается из списка заказов.', NULL, 'NONE'),
(6, 1, 'ENTITY', 1, 'Order', 'DISCREPANCY', 80.00, 'app/domain/models.py: Order', 'Поля id, pickup_address, delivery_address, status, courier_id', 'В классе Order нет поля pickup_address.', NULL, 'NONE');

'''
s=s[:a]+seed+s[b:]
open(f,'w',encoding='utf-8').write(s)
print('ok')
