-- Результаты проверок, которые раньше жили только в ответе API и пропадали
-- после перезагрузки страницы: эндпоинты вне ТЗ и статистика смысловой проверки ИИ.
ALTER TABLE verification_jobs
    ADD COLUMN undocumented_json LONGTEXT NULL COMMENT 'Эндпоинты вне ТЗ (JSON)' AFTER classes_puml,
    ADD COLUMN semantic_json LONGTEXT NULL COMMENT 'Статистика смысловой проверки ИИ (JSON)' AFTER undocumented_json;
