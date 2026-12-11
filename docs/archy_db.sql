-- =============================================================================
-- База данных: archy_db (компактная схема: 13 таблиц)
-- Система проектирования ТЗ, скаффолдинга, верификации кода по ТЗ и обратного проектирования
-- Версия 2: ТЗ создаётся в самой системе (модель ТЗ: прецеденты, окна, переходы, данные),
--           загрузка файлов ТЗ (docx/pdf/md) больше не используется.
-- СУБД: MySQL 8.0+ | Кодировка: utf8mb4 / utf8mb4_0900_ai_ci
-- Соответствие ТЗ: п. 1.1-1.16 (рисунки 3-18)
-- =============================================================================

DROP DATABASE IF EXISTS `archy_db`;
CREATE DATABASE `archy_db`
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;

USE `archy_db`;

SET FOREIGN_KEY_CHECKS = 0;

DROP VIEW  IF EXISTS `v_model_summary`;
DROP VIEW  IF EXISTS `v_project_dashboard`;
DROP VIEW  IF EXISTS `v_llm_monitoring`;
DROP TABLE IF EXISTS `generated_documents`;
DROP TABLE IF EXISTS `code_links`;
DROP TABLE IF EXISTS `reverse_engineering_docs`;
DROP TABLE IF EXISTS `verification_discrepancies`;
DROP TABLE IF EXISTS `verification_jobs`;
DROP TABLE IF EXISTS `project_files`;
DROP TABLE IF EXISTS `window_transitions`;
DROP TABLE IF EXISTS `use_cases`;
DROP TABLE IF EXISTS `ui_windows`;
DROP TABLE IF EXISTS `data_entities`;
DROP TABLE IF EXISTS `specification_use_cases`;
DROP TABLE IF EXISTS `project_specifications`;
DROP TABLE IF EXISTS `projects`;
DROP TABLE IF EXISTS `llm_model_fixes`;
DROP TABLE IF EXISTS `llm_models`;
DROP TABLE IF EXISTS `users`;

-- =============================================================================
-- БЛОК 1. ПОЛЬЗОВАТЕЛИ И LLM
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Пользователи (п. 1.1, рис. 3). Роли: USER, SUPPORT, ADMIN
-- -----------------------------------------------------------------------------
CREATE TABLE `users` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID пользователя',
    `full_name` VARCHAR(255) NOT NULL COMMENT 'ФИО',
    `email` VARCHAR(255) NOT NULL COMMENT 'Email / логин',
    `password_hash` VARCHAR(255) NOT NULL COMMENT 'Хеш пароля (bcrypt)',
    `role` ENUM('USER', 'SUPPORT', 'ADMIN') NOT NULL DEFAULT 'USER' COMMENT 'Роль: Пользователь, Поддержка, Администратор',
    `session_token` VARCHAR(255) NULL COMMENT 'Токен активной сессии',
    `is_active` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Активен ли аккаунт',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_users_email` (`email`),
    INDEX `idx_users_role` (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='1. Пользователи и роли системы';

-- -----------------------------------------------------------------------------
-- 2. Модели LLM и параметры интеграции (п. 1.15, 1.16, рис. 17, 18)
-- -----------------------------------------------------------------------------
CREATE TABLE `llm_models` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID модели',
    `provider_name` VARCHAR(100) NOT NULL COMMENT 'Провайдер (Anthropic, DeepSeek, OpenAI, Ollama / vLLM)',
    `model_name` VARCHAR(150) NOT NULL COMMENT 'Название модели',
    `model_code` VARCHAR(100) NOT NULL COMMENT 'Идентификатор модели в API',
    `api_base_url` VARCHAR(255) NOT NULL COMMENT 'URL API сервиса',
    `api_key_masked` VARCHAR(100) NULL COMMENT 'Маскированный API-ключ для отображения',
    `fallback_url` VARCHAR(255) NULL COMMENT 'URL локального резервного сервера (Ollama / vLLM)',
    `temperature` DECIMAL(3,2) NOT NULL DEFAULT 0.10 COMMENT 'Температура генерации',
    `max_context_tokens` INT UNSIGNED NOT NULL DEFAULT 128000 COMMENT 'Размер контекстного окна, токенов',
    `prompt_template_version` VARCHAR(50) NOT NULL DEFAULT '2.1.3' COMMENT 'Версия шаблона запросов',
    `status` ENUM('AVAILABLE', 'ISSUES') NOT NULL DEFAULT 'AVAILABLE' COMMENT 'Доступна, Сбой (Сбой - модель не прошла проверку связи)',
    `is_fallback` BOOLEAN NOT NULL DEFAULT FALSE COMMENT 'Является ли локальным резервом',
    `last_health_check_at` TIMESTAMP NULL COMMENT 'Время последней проверки связи',
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_llm_model_code` (`model_code`),
    INDEX `idx_llm_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='2. LLM-провайдеры, модели и параметры интеграции';

-- -----------------------------------------------------------------------------
-- 3. Журнал исправлений моделей LLM (п. 1.16, рис. 18)
-- -----------------------------------------------------------------------------
CREATE TABLE `llm_model_fixes` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID исправления',
    `model_id` INT UNSIGNED NOT NULL COMMENT 'Модель',
    `applied_by_user_id` BIGINT UNSIGNED NOT NULL COMMENT 'Сотрудник поддержки',
    `fix_type` ENUM('UPDATE_PROMPT_TEMPLATE', 'SWITCH_FALLBACK', 'RESTART_SERVICE') NOT NULL COMMENT 'Тип исправления',
    `details` VARCHAR(500) NOT NULL COMMENT 'Описание (версия шаблона, резервная модель)',
    `status` ENUM('APPLIED', 'FAILED', 'REVERTED') NOT NULL DEFAULT 'APPLIED' COMMENT 'Результат применения',
    `applied_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    INDEX `idx_fixes_model` (`model_id`),
    INDEX `idx_fixes_user` (`applied_by_user_id`),
    CONSTRAINT `fk_fixes_model` FOREIGN KEY (`model_id`) REFERENCES `llm_models` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_fixes_user` FOREIGN KEY (`applied_by_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='3. Журнал исправлений моделей LLM';

-- =============================================================================
-- БЛОК 2. ПРОЕКТЫ И МОДЕЛЬ ТЗ
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 4. Проекты (п. 1.2, 1.3, рис. 4, 5) + загруженная диаграмма прецедентов
-- Диаграмма прецедентов, загруженная из файла, хранится в проекте. Схема переходов
-- и модель данных отдельно не хранятся: система строит их по таблицам.
-- -----------------------------------------------------------------------------
CREATE TABLE `projects` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID проекта',
    `user_id` BIGINT UNSIGNED NOT NULL COMMENT 'Владелец проекта',
    `name` VARCHAR(255) NOT NULL COMMENT 'Наименование системы / проекта',
    `description` TEXT NULL COMMENT 'Описание проекта',
    `arch_pattern` ENUM('CLEAN_ARCHITECTURE', 'HEXAGONAL', 'LAYERED') NOT NULL DEFAULT 'CLEAN_ARCHITECTURE' COMMENT 'Архитектурный шаблон',
    `backend_stack` VARCHAR(255) NOT NULL COMMENT 'Целевой стек бэкенда',
    `frontend_stack` VARCHAR(255) NOT NULL COMMENT 'Целевой стек фронтенда',
    `llm_model_id` INT UNSIGNED NULL COMMENT 'Языковая модель проекта',
    `working_directory` VARCHAR(500) NULL COMMENT 'Рабочая директория проекта',
    -- модель ТЗ (п. 1.4-1.8)
    `usecase_puml` LONGTEXT NULL COMMENT 'Диаграмма прецедентов в формате PlantUML, загруженная пользователем (п. 1.4)',
    `model_status` ENUM('NOT_STARTED', 'DRAFT', 'READY') NOT NULL DEFAULT 'NOT_STARTED' COMMENT 'Состояние модели ТЗ (READY - прошла проверку без критичных замечаний)',
    `model_check_json` JSON NULL COMMENT 'Результат последней проверки полноты модели (п. 1.8)',
    `model_checked_at` TIMESTAMP NULL COMMENT 'Время последней проверки модели',
    -- статусы остальных процессов
    `scaffolding_status` ENUM('NOT_STARTED', 'IN_PROGRESS', 'GENERATED', 'FAILED') NOT NULL DEFAULT 'NOT_STARTED' COMMENT 'Статус генерации каркаса',
    `verification_rate` DECIMAL(5,2) NULL DEFAULT NULL COMMENT 'Индекс соответствия последней верификации, %',
    `reverse_engineering_status` ENUM('NONE', 'IN_PROGRESS', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'NONE' COMMENT 'Статус обратного проектирования',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    INDEX `idx_projects_user` (`user_id`),
    INDEX `idx_projects_name` (`name`),
    CONSTRAINT `fk_projects_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_projects_model` FOREIGN KEY (`llm_model_id`) REFERENCES `llm_models` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='4. Проекты и параметры архитектуры, диаграммы модели ТЗ';

-- -----------------------------------------------------------------------------
-- 5. Окна (макеты экранных форм) модели ТЗ (п. 1.5, 1.6, рис. 7, 8)
-- Окно хранит макет, положение на карте переходов (map_x, map_y) и прецеденты, которые в нём выполняются.
-- -----------------------------------------------------------------------------
CREATE TABLE `ui_windows` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID окна',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `name` VARCHAR(255) NOT NULL COMMENT 'Название окна',
    `image_path` VARCHAR(500) NULL COMMENT 'Путь к изображению макета (PNG / JPG)',
    `use_case_ids` JSON NULL COMMENT 'Прецеденты, которые выполняются в окне: [1, 3] (п. 1.5)',
    `map_x` INT NULL COMMENT 'Положение окна на карте переходов, X (п. 1.6)',
    `map_y` INT NULL COMMENT 'Положение окна на карте переходов, Y (п. 1.6)',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_window_name` (`project_id`, `name`),
    CONSTRAINT `fk_windows_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='5. Окна (макеты) модели ТЗ';

-- -----------------------------------------------------------------------------
-- 6. Сущности модели данных (п. 1.7, рис. 9)
-- Поля сущности хранятся в JSON: [{"name","type","required","constraints"}]
-- -----------------------------------------------------------------------------
CREATE TABLE `data_entities` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID сущности',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `name` VARCHAR(100) NOT NULL COMMENT 'Название сущности (Order, Client)',
    `description` TEXT NULL COMMENT 'Описание сущности',
    `fields` JSON NOT NULL COMMENT 'Поля: имя, тип, обязательность, ограничения / связь',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_entity_name` (`project_id`, `name`),
    CONSTRAINT `fk_entities_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='6. Сущности модели данных ТЗ';

-- -----------------------------------------------------------------------------
-- 7. Прецеденты модели ТЗ (п. 1.4, рис. 6)
-- Формат совпадает с форматом прецедента в ТЗ. Окна прецедента задаются в ui_windows
-- (use_case_ids). Входные и выходные данные прецедента - ссылки на поля сущностей
-- вида "Entity.field" (п. 1.7).
-- -----------------------------------------------------------------------------
CREATE TABLE `use_cases` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID прецедента',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `code` VARCHAR(50) NOT NULL COMMENT 'Код прецедента (UC-01)',
    `title` VARCHAR(255) NOT NULL COMMENT 'Название прецедента',
    `actor` VARCHAR(100) NOT NULL COMMENT 'Актор (Клиент, Диспетчер)',
    `preconditions` TEXT NULL COMMENT 'Предусловия',
    `main_scenario` TEXT NULL COMMENT 'Основной сценарий (шаги по строкам)',
    `postcondition` TEXT NULL COMMENT 'Постусловие',
    `alt_scenarios` JSON NULL COMMENT 'Альтернативные сценарии: список, в каждом условие (condition) и действия системы (text)',
    `input_fields` JSON NULL COMMENT 'Входные данные: ["Order.pickup_address", ...]',
    `output_fields` JSON NULL COMMENT 'Выходные данные: ["Order.id", ...]',
    `status` ENUM('DRAFT', 'FILLED') NOT NULL DEFAULT 'DRAFT' COMMENT 'Черновик / Заполнен',
    `selected_for_scaffolding` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Отмечен ли для генерации каркаса (п. 1.9)',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_uc_code` (`project_id`, `code`),
    CONSTRAINT `fk_uc_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='7. Прецеденты модели ТЗ';

-- -----------------------------------------------------------------------------
-- 8. Переходы между окнами (п. 1.6, рис. 8)
-- -----------------------------------------------------------------------------
CREATE TABLE `window_transitions` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID перехода',
    `from_window_id` BIGINT UNSIGNED NOT NULL COMMENT 'Исходное окно',
    `to_window_id` BIGINT UNSIGNED NOT NULL COMMENT 'Целевое окно',
    `action` VARCHAR(255) NOT NULL COMMENT 'Действие (кнопка или элемент интерфейса)',
    `transition_condition` VARCHAR(255) NULL COMMENT 'Условие перехода, если одно действие ведёт в разные окна (п. 1.6)',
    `use_case_id` BIGINT UNSIGNED NULL COMMENT 'Прецедент, к которому относится переход',
    PRIMARY KEY (`id`),
    INDEX `idx_tr_from` (`from_window_id`),
    INDEX `idx_tr_to` (`to_window_id`),
    CONSTRAINT `fk_tr_from` FOREIGN KEY (`from_window_id`) REFERENCES `ui_windows` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_tr_to` FOREIGN KEY (`to_window_id`) REFERENCES `ui_windows` (`id`) ON DELETE CASCADE,
    CONSTRAINT `fk_tr_uc` FOREIGN KEY (`use_case_id`) REFERENCES `use_cases` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='8. Переходы между окнами';

-- =============================================================================
-- БЛОК 3. ГЕНЕРАЦИЯ, ВЕРИФИКАЦИЯ, ДОКУМЕНТЫ
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 9. Файлы сгенерированного каркаса (п. 1.9, рис. 11)
-- -----------------------------------------------------------------------------
CREATE TABLE `project_files` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID файла',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `file_path` VARCHAR(500) NOT NULL COMMENT 'Относительный путь файла',
    `file_name` VARCHAR(255) NOT NULL COMMENT 'Имя файла',
    `language` VARCHAR(50) NOT NULL DEFAULT 'python' COMMENT 'Язык для подсветки синтаксиса',
    `content` LONGTEXT NOT NULL COMMENT 'Исходный код файла',
    `file_size_bytes` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Размер, байт',
    `is_modified` BOOLEAN NOT NULL DEFAULT FALSE COMMENT 'Правился ли вручную в редакторе',
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_project_file_path` (`project_id`, `file_path`),
    CONSTRAINT `fk_files_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='9. Файлы сгенерированного каркаса';

-- -----------------------------------------------------------------------------
-- 10. Задачи верификации кода по модели ТЗ (п. 1.10, рис. 12)
-- Эталон - текущая модель проекта (project_id), отдельный файл ТЗ не нужен.
-- -----------------------------------------------------------------------------
CREATE TABLE `verification_jobs` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID верификации',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект, модель ТЗ которого является эталоном',
    `git_repo_url` VARCHAR(500) NOT NULL COMMENT 'URL Git-репозитория проверяемого кода',
    `git_branch` VARCHAR(100) NOT NULL DEFAULT 'main' COMMENT 'Целевая ветка',
    `check_use_cases` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Полнота реализации прецедентов',
    `check_windows_routes` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Окна и переходы <-> компоненты и маршруты интерфейса',
    `check_dto_validation` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Валидация входных данных по модели данных',
    `check_hidden_endpoints` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Незадокументированные эндпоинты и скрытая логика',
    `check_edge_exceptions` BOOLEAN NOT NULL DEFAULT TRUE COMMENT 'Граничные условия и исключения',
    `checked_files_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Число проверенных файлов',
    `compliance_index` DECIMAL(5,2) NULL DEFAULT NULL COMMENT 'Индекс соответствия, %',
    `total_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Всего элементов модели в проверке (прецеденты, окна, переходы, сущности)',
    `matched_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Соответствует',
    `discrepant_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Расхождение',
    `missing_elements_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Не реализовано',
    `classes_puml` LONGTEXT NULL COMMENT 'Диаграмма классов кода в формате PlantUML для отчёта (п. 1.12)',
    `status` ENUM('PENDING', 'RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'PENDING' COMMENT 'Статус выполнения',
    `report_file_path` VARCHAR(500) NULL COMMENT 'Путь к полному отчёту (Word)',
    `verified_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    INDEX `idx_verif_project` (`project_id`),
    CONSTRAINT `fk_verif_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='10. Задачи верификации кода по модели ТЗ';

-- -----------------------------------------------------------------------------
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
    `status` ENUM('SUGGESTED', 'CONFIRMED', 'NOT_FOUND') NOT NULL DEFAULT 'SUGGESTED' COMMENT 'Предложено, Подтверждено, Не найдено',
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_code_link` (`project_id`, `element_kind`, `element_id`),
    CONSTRAINT `fk_links_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='11. Сопоставление элементов модели ТЗ с кодом';

-- -----------------------------------------------------------------------------
-- 12. Матрица трассируемости, расхождения и автопатчи (п. 1.12, рис. 14)
-- Строка матрицы относится к одному элементу модели: прецеденту, окну, переходу или сущности.
-- -----------------------------------------------------------------------------
CREATE TABLE `verification_discrepancies` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID записи матрицы',
    `verification_job_id` BIGINT UNSIGNED NOT NULL COMMENT 'Задача верификации',
    `element_kind` ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY') NOT NULL DEFAULT 'USE_CASE' COMMENT 'Тип проверяемого элемента модели',
    `element_id` BIGINT UNSIGNED NULL COMMENT 'ID элемента модели (если элемент удалён - NULL)',
    `element_title` VARCHAR(255) NOT NULL COMMENT 'Название элемента на момент проверки (UC-01 Создание заявки на доставку)',
    `status` ENUM('MATCHED', 'DISCREPANCY', 'NOT_IMPLEMENTED') NOT NULL COMMENT 'Соответствует, Расхождение, Не реализовано',
    `compliance_percentage` DECIMAL(5,2) NOT NULL DEFAULT 0.00 COMMENT 'Процент соответствия',
    `code_reference` VARCHAR(500) NULL COMMENT 'Файл и метод реализации в коде',
    `model_requirement` TEXT NULL COMMENT 'Требование модели ТЗ',
    `discrepancy_details` TEXT NULL COMMENT 'Суть расхождения',
    `patch_code` LONGTEXT NULL COMMENT 'Автопатч (diff)',
    `patch_status` ENUM('NONE', 'GENERATED', 'APPLIED', 'REJECTED') NOT NULL DEFAULT 'NONE' COMMENT 'Статус патча',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    INDEX `idx_discrepancy_job` (`verification_job_id`),
    INDEX `idx_discrepancy_status` (`status`),
    CONSTRAINT `fk_discrepancy_job` FOREIGN KEY (`verification_job_id`) REFERENCES `verification_jobs` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='12. Матрица трассируемости, расхождения и автопатчи';

-- -----------------------------------------------------------------------------
-- 13. Экспорты ТЗ и запуски обратного проектирования (п. 1.13, 1.14, рис. 15, 16)
-- source = MODEL: экспортированный файл ТЗ; source = REVERSE_ENGINEERING: параметры и счётчики анализа кода (файлов нет).
-- source = MODEL: ТЗ собрано из модели проекта (экспорт);
-- source = REVERSE_ENGINEERING: модель восстановлена из кода (поля git_* и detected_* заполнены).
-- -----------------------------------------------------------------------------
CREATE TABLE `generated_documents` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'ID документа',
    `project_id` BIGINT UNSIGNED NOT NULL COMMENT 'Проект',
    `source` ENUM('MODEL', 'REVERSE_ENGINEERING') NOT NULL DEFAULT 'MODEL' COMMENT 'Из модели проекта или из кода',
    `git_repo_url` VARCHAR(500) NULL COMMENT 'Репозиторий анализируемого проекта (обратное проектирование)',
    `languages_and_frameworks` VARCHAR(255) NULL COMMENT 'Языки и фреймворки (обратное проектирование)',
    `detected_endpoints_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Найдено эндпоинтов',
    `detected_models_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Найдено моделей данных',
    `detected_business_scenarios_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Найдено бизнес-сценариев',
    `document_title` VARCHAR(255) NOT NULL COMMENT 'Наименование документа',
    `page_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Объём, страниц',
    `sections_json` JSON NOT NULL COMMENT 'Разделы документа и отметки выгрузки',
    `export_docx_path` VARCHAR(500) NULL COMMENT 'Файл Word (.docx)',
    `export_pdf_path` VARCHAR(500) NULL COMMENT 'Файл PDF',
    `export_md_path` VARCHAR(500) NULL COMMENT 'Файл Markdown',
    `status` ENUM('DRAFT', 'READY_FOR_EXPORT', 'FAILED') NOT NULL DEFAULT 'READY_FOR_EXPORT' COMMENT 'Готовность к выгрузке',
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    INDEX `idx_doc_project` (`project_id`),
    CONSTRAINT `fk_doc_project` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='13. Экспорты ТЗ и запуски обратного проектирования';

-- =============================================================================
-- ПРЕДСТАВЛЕНИЯ
-- =============================================================================

-- Сводка модели ТЗ по проекту (проверка модели, рис. 10; окно генерации, рис. 11)
CREATE OR REPLACE VIEW `v_model_summary` AS
SELECT
    p.`id` AS `project_id`,
    (SELECT COUNT(*) FROM `use_cases` x WHERE x.`project_id` = p.`id`) AS `use_cases_count`,
    (SELECT COUNT(*) FROM `use_cases` x WHERE x.`project_id` = p.`id` AND x.`status` = 'DRAFT') AS `draft_use_cases_count`,
    (SELECT COUNT(*) FROM `use_cases` x WHERE x.`project_id` = p.`id` AND NOT EXISTS (SELECT 1 FROM `ui_windows` w WHERE w.`project_id` = p.`id` AND JSON_CONTAINS(w.`use_case_ids`, CAST(x.`id` AS JSON)))) AS `use_cases_without_window_count`,
    (SELECT COUNT(*) FROM `ui_windows` x WHERE x.`project_id` = p.`id`) AS `windows_count`,
    (SELECT COUNT(*) FROM `window_transitions` t JOIN `ui_windows` w ON w.`id` = t.`from_window_id` WHERE w.`project_id` = p.`id`) AS `transitions_count`,
    (SELECT COUNT(*) FROM `window_transitions` t JOIN `ui_windows` w ON w.`id` = t.`from_window_id` WHERE w.`project_id` = p.`id` AND t.`use_case_id` IS NULL) AS `transitions_without_use_case_count`,
    (SELECT COUNT(*) FROM `data_entities` x WHERE x.`project_id` = p.`id`) AS `entities_count`
FROM `projects` p;

-- Карточки проектов (главная панель, рис. 4)
CREATE OR REPLACE VIEW `v_project_dashboard` AS
SELECT
    p.`id` AS `project_id`,
    p.`name` AS `project_name`,
    p.`arch_pattern`,
    p.`backend_stack`,
    p.`frontend_stack`,
    m.`model_name` AS `llm_model_name`,
    p.`model_status`,
    s.`use_cases_count`,
    p.`scaffolding_status`,
    p.`verification_rate`,
    p.`reverse_engineering_status`,
    u.`full_name` AS `owner_name`,
    u.`email` AS `owner_email`,
    (SELECT COUNT(*) FROM `project_files` f WHERE f.`project_id` = p.`id`) AS `files_count`,
    p.`created_at`,
    p.`updated_at`
FROM `projects` p
LEFT JOIN `users` u ON u.`id` = p.`user_id`
LEFT JOIN `llm_models` m ON m.`id` = p.`llm_model_id`
LEFT JOIN `v_model_summary` s ON s.`project_id` = p.`id`;

-- Мониторинг моделей LLM (рис. 18)
CREATE OR REPLACE VIEW `v_llm_monitoring` AS
SELECT
    m.`id` AS `model_id`,
    m.`provider_name`,
    m.`model_name`,
    m.`status`,
    m.`prompt_template_version`,
    m.`fallback_url`,
    (SELECT COUNT(*) FROM `llm_model_fixes` f WHERE f.`model_id` = m.`id`) AS `fixes_applied_count`,
    m.`last_health_check_at`
FROM `llm_models` m;

SET FOREIGN_KEY_CHECKS = 1;

-- =============================================================================
-- ДЕМОНСТРАЦИОННЫЕ ДАННЫЕ (соответствуют рисункам 3-18 из ТЗ)
-- =============================================================================

-- Пользователи (п. 1.1)
INSERT INTO `users` (`id`, `full_name`, `email`, `password_hash`, `role`, `session_token`, `is_active`) VALUES
(1, 'Иванов Алексей', 'ivanov@company.ru', '$2b$12$e80yqVb0vQpG7Q0eJkE5wODcvy6cZtJ2V2Y4v0p5O9k3t2H7.lR7.', 'USER', 'token_user_ivanov_live_session', TRUE),
(2, 'Сергей Ковалёв', 'support@company.ru', '$2b$12$ZqF8b2bVjYgLw2r7w2t5.u8X2p0V3a7d4p1Y8z9k5o6I3t1M8.sS2', 'SUPPORT', 'token_support_kovalev_session', TRUE),
(3, 'Дмитрий Архипов', 'admin@company.ru', '$2b$12$M1r5m2y8p0q7t3w9v4x6.o2Z5t8u1a9c3p7Y2w5k8o1I4t0M7.sA1', 'ADMIN', 'token_admin_arkhipov_session', TRUE);

-- Модели LLM (п. 1.15, 1.16)
INSERT INTO `llm_models` (`id`, `provider_name`, `model_name`, `model_code`, `api_base_url`, `api_key_masked`, `fallback_url`, `temperature`, `max_context_tokens`, `prompt_template_version`, `status`, `is_fallback`, `last_health_check_at`) VALUES
(1, 'Claude', 'Claude 3.5 Sonnet', 'claude-3-5-sonnet', 'https://api.anthropic.com/v1', 'sk-ant-api03-••••••••••••••••••••••••••••••', 'http://localhost:11434/v1', 0.10, 128000, '2.1.3', 'AVAILABLE', FALSE, NOW()),
(2, 'DeepSeek', 'DeepSeek-Coder-V2', 'deepseek-coder-v2', 'https://api.deepseek.com/v1', 'sk-dpsk-••••••••••••••••••••••••••••••', 'http://localhost:11434/v1', 0.10, 128000, '2.1.2', 'ISSUES', FALSE, NOW()),
(3, 'Локальная модель', 'Llama 3.1 8B', 'llama-3.1-8b', 'http://localhost:11434/v1', 'none-local-key', 'http://localhost:11434/v1', 0.10, 128000, '2.1.3', 'AVAILABLE', TRUE, NOW()),
(4, 'GPT', 'GPT-4o', 'gpt-4o', 'https://api.openai.com/v1', 'sk-proj-••••••••••••••••••••••••••••••', 'http://localhost:11434/v1', 0.10, 128000, '2.1.3', 'AVAILABLE', FALSE, NOW());

INSERT INTO `llm_model_fixes` (`id`, `model_id`, `applied_by_user_id`, `fix_type`, `details`, `status`, `applied_at`) VALUES
(1, 2, 2, 'UPDATE_PROMPT_TEMPLATE', 'Обновление шаблона запросов (версия 2.1.3) для предотвращения таймаутов DeepSeek', 'APPLIED', NOW());

-- Проекты (п. 1.2, 1.3)
INSERT INTO `projects` (`id`, `user_id`, `name`, `description`, `arch_pattern`, `backend_stack`, `frontend_stack`, `llm_model_id`, `working_directory`,
                        `usecase_puml`,
                        `model_status`, `model_check_json`, `model_checked_at`,
                        `scaffolding_status`, `verification_rate`, `reverse_engineering_status`) VALUES
(1, 1, 'Сервис доставки заказов', 'Система маршрутизации и контроля доставки интернет-заказов', 'CLEAN_ARCHITECTURE', 'Python / FastAPI', 'React / TypeScript', 1, '/workspaces/projects/crm-delivery',
'@startuml
left to right direction
actor Клиент
actor Диспетчер
rectangle "Сервис доставки" {
  Клиент --> (Создание заявки на доставку)
  Клиент --> (Отмена заказа клиентом)
  Диспетчер --> (Назначение курьера)
}
@enduml',
'READY', JSON_OBJECT('critical_count', 0, 'warning_count', 2), DATE_SUB(NOW(), INTERVAL 2 HOUR),
'GENERATED', 75.00, 'NONE'),
(2, 1, 'Банковский биллинг', 'Шлюз тарификации и проведения транзакций банковского биллинга', 'HEXAGONAL', 'Go, PostgreSQL', 'Vue', 2, '/workspaces/projects/bank-billing',
NULL,
'DRAFT', NULL, NULL,
'NOT_STARTED', NULL, 'COMPLETED'),
(3, 1, 'Сервис уведомлений', 'Сервис формирования счетов и отправки клиентских уведомлений', 'CLEAN_ARCHITECTURE', 'Python / FastAPI', 'React / TypeScript', 1, '/workspaces/projects/billing-notification',
NULL,
'NOT_STARTED', NULL, NULL,
'NOT_STARTED', NULL, 'NONE');

-- Окна модели ТЗ проекта 1 (п. 1.5, 1.6)
INSERT INTO `ui_windows` (`id`, `project_id`, `name`, `image_path`, `use_case_ids`, `map_x`, `map_y`) VALUES
(1, 1, 'Вход', '/storage/models/crm-delivery/windows/login.png', JSON_ARRAY(6), 40, 40),
(2, 1, 'Панель диспетчера', '/storage/models/crm-delivery/windows/dispatcher_panel.png', JSON_ARRAY(5), NULL, NULL),
(3, 1, 'Форма заявки', '/storage/models/crm-delivery/windows/order_form.png', JSON_ARRAY(1), 480, 220),
(4, 1, 'Список заказов клиента', '/storage/models/crm-delivery/windows/client_orders.png', JSON_ARRAY(3), 260, 220),
(5, 1, 'Карточка заказа', '/storage/models/crm-delivery/windows/order_card.png', JSON_ARRAY(4), 700, 220),
(6, 1, 'Диалог назначения курьера', '/storage/models/crm-delivery/windows/assign_courier.png', JSON_ARRAY(2), NULL, NULL),
(7, 1, 'Отчёт по доставкам', '/storage/models/crm-delivery/windows/report.png', JSON_ARRAY(8), NULL, NULL),
(8, 1, 'Настройки уведомлений', '/storage/models/crm-delivery/windows/notifications.png', JSON_ARRAY(7), NULL, NULL);

-- Сущности модели данных проекта 1 (п. 1.7)
INSERT INTO `data_entities` (`id`, `project_id`, `name`, `description`, `fields`) VALUES
(1, 1, 'Order', 'Заявка на доставку', JSON_ARRAY(
    JSON_OBJECT('name', 'id', 'type', 'uuid', 'required', TRUE, 'constraints', 'уникальное'),
    JSON_OBJECT('name', 'pickup_address', 'type', 'string', 'required', TRUE, 'constraints', 'до 255 символов'),
    JSON_OBJECT('name', 'delivery_address', 'type', 'string', 'required', TRUE, 'constraints', 'до 255 символов'),
    JSON_OBJECT('name', 'status', 'type', 'enum', 'required', TRUE, 'constraints', 'Новая, Назначена, Отменена'),
    JSON_OBJECT('name', 'courier_id', 'type', 'ссылка на Courier', 'required', FALSE, 'constraints', ''))),
(2, 1, 'Client', 'Клиент сервиса', JSON_ARRAY(
    JSON_OBJECT('name', 'id', 'type', 'uuid', 'required', TRUE, 'constraints', 'уникальное'),
    JSON_OBJECT('name', 'full_name', 'type', 'string', 'required', TRUE, 'constraints', 'до 255 символов'),
    JSON_OBJECT('name', 'phone', 'type', 'string', 'required', TRUE, 'constraints', 'формат +7XXXXXXXXXX'))),
(3, 1, 'Courier', 'Курьер', JSON_ARRAY(
    JSON_OBJECT('name', 'id', 'type', 'uuid', 'required', TRUE, 'constraints', 'уникальное'),
    JSON_OBJECT('name', 'full_name', 'type', 'string', 'required', TRUE, 'constraints', 'до 255 символов'),
    JSON_OBJECT('name', 'is_free', 'type', 'boolean', 'required', TRUE, 'constraints', 'по умолчанию true'))),
(4, 1, 'Address', 'Адрес', JSON_ARRAY(
    JSON_OBJECT('name', 'id', 'type', 'uuid', 'required', TRUE, 'constraints', 'уникальное'),
    JSON_OBJECT('name', 'city', 'type', 'string', 'required', TRUE, 'constraints', 'до 100 символов'),
    JSON_OBJECT('name', 'street', 'type', 'string', 'required', TRUE, 'constraints', 'до 255 символов'))),
(5, 1, 'Report', 'Отчёт по доставкам', JSON_ARRAY(
    JSON_OBJECT('name', 'id', 'type', 'uuid', 'required', TRUE, 'constraints', 'уникальное'),
    JSON_OBJECT('name', 'period_from', 'type', 'date', 'required', TRUE, 'constraints', ''),
    JSON_OBJECT('name', 'period_to', 'type', 'date', 'required', TRUE, 'constraints', 'не раньше period_from')));

-- Прецеденты модели ТЗ проекта 1 (п. 1.4)
INSERT INTO `use_cases` (`id`, `project_id`, `code`, `title`, `actor`, `preconditions`, `main_scenario`, `postcondition`, `alt_scenarios`, `input_fields`, `output_fields`, `status`, `selected_for_scaffolding`) VALUES
(1, 1, 'UC-01', 'Создание заявки на доставку', 'Клиент',
 'Клиент авторизован, открыто окно «Форма заявки».',
 '1. Клиент вводит адрес забора и адрес доставки.\n2. Клиент нажимает кнопку «Создать заявку».',
 'Заявка сохранена со статусом «Новая».',
 JSON_ARRAY(JSON_OBJECT('condition', 'Адрес не указан', 'text', 'Система выводит сообщение об ошибке.'), JSON_OBJECT('condition', 'Адрес вне зоны доставки', 'text', 'Система выводит сообщение, заявка не создаётся.')),
 JSON_ARRAY('Order.pickup_address', 'Order.delivery_address'), JSON_ARRAY('Order.id', 'Order.status'), 'FILLED', TRUE),
(2, 1, 'UC-02', 'Назначение курьера', 'Диспетчер',
 'Диспетчер авторизован, открыто окно «Диалог назначения курьера».',
 '1. Диспетчер выбирает заявку со статусом «Новая».\n2. Диспетчер выбирает свободного курьера.\n3. Диспетчер нажимает кнопку «Назначить».',
 'Заявке назначен курьер, статус «Назначена».',
 JSON_ARRAY(JSON_OBJECT('condition', 'Нет свободных курьеров', 'text', 'Система выводит сообщение.')),
 JSON_ARRAY('Order.id', 'Order.courier_id'), JSON_ARRAY('Order.status'), 'FILLED', TRUE),
(3, 1, 'UC-03', 'Просмотр заказов клиентом', 'Клиент',
 'Клиент авторизован.',
 '1. Клиент открывает список заказов.\n2. Клиент выбирает заказ в списке.',
 'Открыта карточка выбранного заказа.',
 JSON_ARRAY(JSON_OBJECT('condition', 'Заказов нет', 'text', 'Система выводит сообщение «Заказов пока нет».')),
 JSON_ARRAY('Client.id'), JSON_ARRAY('Order.id', 'Order.status'), 'FILLED', FALSE),
(4, 1, 'UC-04', 'Отмена заказа клиентом', 'Клиент',
 'Клиент авторизован, открыта карточка заказа.',
 '1. Клиент нажимает кнопку «Отменить заказ».',
 NULL,
 NULL,
 JSON_ARRAY('Order.id'), JSON_ARRAY('Order.status'), 'DRAFT', TRUE),
(5, 1, 'UC-05', 'Просмотр списка заявок диспетчером', 'Диспетчер',
 'Диспетчер авторизован.',
 '1. Диспетчер открывает панель диспетчера.\n2. Система отображает список заявок.',
 'Список заявок отображён.',
 JSON_ARRAY(JSON_OBJECT('condition', 'Заявок нет', 'text', 'Система выводит пустой список.')),
 NULL, JSON_ARRAY('Order.id', 'Order.status'), 'FILLED', FALSE),
(6, 1, 'UC-06', 'Авторизация пользователя', 'Клиент',
 'Открыто окно «Вход».',
 '1. Пользователь вводит логин и пароль.\n2. Пользователь нажимает кнопку «Войти».',
 'Пользователь вошёл в систему.',
 JSON_ARRAY(JSON_OBJECT('condition', 'Неверный пароль', 'text', 'Система выводит сообщение об ошибке.')),
 JSON_ARRAY('Client.full_name'), NULL, 'FILLED', FALSE),
(7, 1, 'UC-07', 'Уведомление клиента по SMS', 'Система',
 'Заказ доставлен курьером.',
 '1. Система формирует текст уведомления.\n2. Система отправляет SMS на номер клиента.',
 'Клиент получил SMS-уведомление.',
 JSON_ARRAY(JSON_OBJECT('condition', 'Номер недоступен', 'text', 'Уведомление повторяется до трёх раз.')),
 JSON_ARRAY('Client.phone', 'Order.id'), NULL, 'FILLED', TRUE),
(8, 1, 'UC-08', 'Формирование отчёта по доставкам', 'Диспетчер',
 'Диспетчер авторизован, открыто окно «Отчёт по доставкам».',
 '1. Диспетчер выбирает период.\n2. Диспетчер нажимает кнопку «Сформировать».',
 'Отчёт сформирован и доступен для выгрузки.',
 JSON_ARRAY(JSON_OBJECT('condition', 'Период не указан', 'text', 'Система выводит сообщение об ошибке.')),
 JSON_ARRAY('Report.period_from', 'Report.period_to'), JSON_ARRAY('Report.id'), 'FILLED', TRUE);

-- Переходы между окнами проекта 1 (п. 1.6)
INSERT INTO `window_transitions` (`from_window_id`, `to_window_id`, `action`, `transition_condition`, `use_case_id`) VALUES
(1, 2, 'Кнопка «Войти»', 'Пользователь - диспетчер', 6),
(1, 4, 'Кнопка «Войти»', 'Пользователь - клиент', 6),
(2, 6, 'Кнопка «Назначить курьера»', NULL, 2),
(6, 2, 'Кнопка «Назначить»', NULL, 2),
(2, 7, 'Пункт меню «Отчёты»', NULL, 8),
(7, 2, 'Кнопка «Назад»', NULL, 8),
(2, 8, 'Пункт меню «Уведомления»', NULL, 7),
(4, 3, 'Кнопка «+ Новая заявка»', NULL, 1),
(3, 4, 'Кнопка «Создать заявку»', NULL, 1),
(4, 5, 'Клик по строке заказа', NULL, NULL),
(5, 4, 'Кнопка «Отменить заказ»', NULL, 4);

-- Файлы сгенерированного каркаса проекта 1 (п. 1.9)
INSERT INTO `project_files` (`id`, `project_id`, `file_path`, `file_name`, `language`, `content`, `file_size_bytes`, `is_modified`) VALUES
(1, 1, 'app/domain/models.py', 'models.py', 'python',
'from dataclasses import dataclass
from typing import Optional
from datetime import datetime

@dataclass
class Order:
    id: Optional[int]
    customer_id: int
    delivery_address: str
    status: str
    created_at: datetime
    courier_id: Optional[int] = None
', 245, FALSE),
(2, 1, 'app/use_cases/create_order.py', 'create_order.py', 'python',
'# Generated by Scaffolder (LLM) from the project TZ model
from app.domain.models import Order
from app.schemas.order_dto import OrderCreatedDTO

class CreateOrderUseCase:
    def __init__(self, repo: OrderRepository):
        self.repo = repo

    async def execute(self, dto: OrderCreatedDTO):
        # Validation of business rules
        order = Order.from_dto(dto)
        await self.repo.save(order)
        return order
', 380, FALSE),
(3, 1, 'app/use_cases/assign_courier.py', 'assign_courier.py', 'python',
'# Generated by Scaffolder (LLM)
class AssignCourierUseCase:
    def __init__(self, courier_repo, order_repo):
        self.courier_repo = courier_repo
        self.order_repo = order_repo

    async def execute(self, order_id: int, courier_id: int):
        order = await self.order_repo.get_by_id(order_id)
        order.courier_id = courier_id
        await self.order_repo.save(order)
        return order
', 350, FALSE),
(4, 1, 'app/api/v1_routes.py', 'v1_routes.py', 'python',
'from fastapi import APIRouter, Depends
from app.schemas.order_dto import OrderCreatedDTO
from app.use_cases.create_order import CreateOrderUseCase

router = APIRouter(prefix="/api/v1/orders")

@router.post("")
async def create_order(dto: OrderCreatedDTO, uc: CreateOrderUseCase = Depends()):
    return await uc.execute(dto)
', 290, FALSE),
(5, 1, 'app/schemas/order_dto.py', 'order_dto.py', 'python',
'from pydantic import BaseModel, Field

class OrderCreatedDTO(BaseModel):
    pickup_address: str = Field(..., max_length=255)
    delivery_address: str = Field(..., max_length=255)
', 170, FALSE),
(6, 1, 'requirements.txt', 'requirements.txt', 'text',
'fastapi==0.110.0
uvicorn==0.28.0
pydantic==2.6.4
sqlalchemy==2.0.28
asyncpg==0.29.0
', 85, FALSE),
(7, 1, 'Dockerfile', 'Dockerfile', 'dockerfile',
'FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
', 165, FALSE);

-- Сопоставление элементов модели с кодом, проект 1 (п. 1.11)
INSERT INTO `code_links` (`project_id`, `element_kind`, `element_id`, `code_ref`, `status`) VALUES
(1, 'USE_CASE', 1, 'app/use_cases/create_order.py: CreateOrderUseCase', 'CONFIRMED'),
(1, 'USE_CASE', 4, 'app/orders.py: cancel_order()', 'SUGGESTED'),
(1, 'USE_CASE', 7, NULL, 'NOT_FOUND'),
(1, 'WINDOW', 3, 'src/pages/OrderForm.tsx', 'CONFIRMED'),
(1, 'WINDOW', 5, 'src/pages/OrderCard.tsx', 'SUGGESTED'),
(1, 'TRANSITION', 8, 'маршрут /orders/new', 'CONFIRMED'),
(1, 'ENTITY', 1, 'app/domain/models.py: Order; app/schemas/order_dto.py: OrderCreatedDTO', 'SUGGESTED');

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
(3, 1, 'USE_CASE', 7, 'UC-07 Уведомление клиента по SMS', 'NOT_IMPLEMENTED', 0.00, NULL, 'Отправка SMS при успешной доставке заказа курьером', 'Событие доставки фиксируется, но вызов SmsGateway отсутствует в кодовой базе.',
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

-- Сформированные ТЗ (п. 1.13, 1.14)
INSERT INTO `generated_documents` (`id`, `project_id`, `source`, `git_repo_url`, `languages_and_frameworks`, `detected_endpoints_count`, `detected_models_count`, `detected_business_scenarios_count`, `document_title`, `page_count`, `sections_json`, `export_docx_path`, `export_pdf_path`, `export_md_path`, `status`) VALUES
(1, 2, 'REVERSE_ENGINEERING', 'https://github.com/company/legacy-crm-backend.git', 'Python, Django', 32, 14, 9, 'Анализ репозитория legacy-crm-backend', 0, JSON_ARRAY(),
NULL, NULL, NULL, 'DRAFT'),
(2, 1, 'MODEL', NULL, NULL, 0, 0, 0, 'Техническое задание', 18,
JSON_ARRAY(
    JSON_OBJECT('order', 1, 'title', 'Введение', 'selected', TRUE),
    JSON_OBJECT('order', 2, 'title', 'Диаграмма прецедентов', 'selected', TRUE),
    JSON_OBJECT('order', 3, 'title', 'Описание прецедентов', 'selected', TRUE),
    JSON_OBJECT('order', 4, 'title', 'Карта окон и переходов', 'selected', TRUE),
    JSON_OBJECT('order', 5, 'title', 'Модель данных', 'selected', TRUE)),
'/storage/exports/specs/ТЗ_Сервис_доставки_v1.0.docx', NULL, '/storage/exports/specs/ТЗ_Сервис_доставки_v1.0.md', 'READY_FOR_EXPORT');
