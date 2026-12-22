-- Пометки «устарело» у производных артефактов: каркас, результаты верификации, диаграмма в экспорте.
-- Строка появляется, когда модель ТЗ изменилась после построения артефакта, и удаляется при его пересоздании.
CREATE TABLE project_stale (
    project_id BIGINT UNSIGNED NOT NULL,
    artifact ENUM('SCAFFOLD', 'VERIFICATION', 'EXPORT_DIAGRAM') NOT NULL,
    reason VARCHAR(500) NOT NULL,
    stale_since TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (project_id, artifact),
    CONSTRAINT fk_stale_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Устаревшие производные артефакты проекта';
