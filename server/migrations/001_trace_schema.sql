-- Нормализованные связи модели ТЗ: каждая ссылка — строка с внешними ключами.
-- Удаление элемента каскадно убирает его связи, переименование не ломает ссылки (ссылаются по id).

CREATE TABLE entity_fields (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    entity_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(100) NOT NULL,
    type VARCHAR(100) NOT NULL,
    required BOOLEAN NOT NULL DEFAULT TRUE,
    constraints_text VARCHAR(255) NOT NULL DEFAULT '',
    position INT NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    UNIQUE KEY uk_field_name (entity_id, name),
    CONSTRAINT fk_field_entity FOREIGN KEY (entity_id) REFERENCES data_entities (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Поля сущностей со стабильным id';

CREATE TABLE use_case_steps (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    use_case_id BIGINT UNSIGNED NOT NULL,
    position INT NOT NULL,
    text VARCHAR(2000) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_step_pos (use_case_id, position),
    CONSTRAINT fk_step_uc FOREIGN KEY (use_case_id) REFERENCES use_cases (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Шаги основного сценария';

CREATE TABLE use_case_fields (
    use_case_id BIGINT UNSIGNED NOT NULL,
    field_id BIGINT UNSIGNED NOT NULL,
    direction ENUM('IN', 'OUT') NOT NULL,
    PRIMARY KEY (use_case_id, field_id, direction),
    INDEX idx_ucf_field (field_id),
    CONSTRAINT fk_ucf_uc FOREIGN KEY (use_case_id) REFERENCES use_cases (id) ON DELETE CASCADE,
    CONSTRAINT fk_ucf_field FOREIGN KEY (field_id) REFERENCES entity_fields (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Входные и выходные данные прецедента';

CREATE TABLE use_case_unresolved_refs (
    use_case_id BIGINT UNSIGNED NOT NULL,
    direction ENUM('IN', 'OUT') NOT NULL,
    ref_text VARCHAR(255) NOT NULL,
    PRIMARY KEY (use_case_id, direction, ref_text),
    CONSTRAINT fk_ucu_uc FOREIGN KEY (use_case_id) REFERENCES use_cases (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Ссылки на поля, которых нет в модели данных';

CREATE TABLE use_case_windows (
    use_case_id BIGINT UNSIGNED NOT NULL,
    window_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (use_case_id, window_id),
    INDEX idx_ucw_window (window_id),
    CONSTRAINT fk_ucw_uc FOREIGN KEY (use_case_id) REFERENCES use_cases (id) ON DELETE CASCADE,
    CONSTRAINT fk_ucw_window FOREIGN KEY (window_id) REFERENCES ui_windows (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Окна, в которых выполняется прецедент';

CREATE TABLE step_windows (
    step_id BIGINT UNSIGNED NOT NULL,
    window_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (step_id, window_id),
    INDEX idx_sw_window (window_id),
    CONSTRAINT fk_sw_step FOREIGN KEY (step_id) REFERENCES use_case_steps (id) ON DELETE CASCADE,
    CONSTRAINT fk_sw_window FOREIGN KEY (window_id) REFERENCES ui_windows (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Окно, в котором выполняется шаг';

CREATE TABLE step_fields (
    step_id BIGINT UNSIGNED NOT NULL,
    field_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (step_id, field_id),
    INDEX idx_sf_field (field_id),
    CONSTRAINT fk_sf_step FOREIGN KEY (step_id) REFERENCES use_case_steps (id) ON DELETE CASCADE,
    CONSTRAINT fk_sf_field FOREIGN KEY (field_id) REFERENCES entity_fields (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Поле данных, которое использует шаг';

-- Замечания целостности: пересчитываются движком при каждой правке модели.
CREATE TABLE model_issues (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    project_id BIGINT UNSIGNED NOT NULL,
    rule VARCHAR(60) NOT NULL,
    severity ENUM('CRITICAL', 'WARN') NOT NULL,
    element_type ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY', 'FIELD', 'PROJECT') NOT NULL,
    element_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    message VARCHAR(500) NOT NULL,
    detail VARCHAR(1000) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_issue (project_id, rule, element_type, element_id, message(190)),
    INDEX idx_issue_el (project_id, element_type, element_id),
    CONSTRAINT fk_issue_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Замечания целостности модели ТЗ';

-- Журнал изменений: что было и что стало, для истории элемента и отката.
CREATE TABLE change_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    project_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NULL,
    element_type ENUM('USE_CASE', 'WINDOW', 'TRANSITION', 'ENTITY', 'FIELD', 'LINK') NOT NULL,
    element_id BIGINT UNSIGNED NOT NULL,
    action ENUM('CREATE', 'UPDATE', 'DELETE') NOT NULL,
    before_json JSON NULL,
    after_json JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    INDEX idx_log_el (project_id, element_type, element_id, id),
    INDEX idx_log_time (project_id, id),
    CONSTRAINT fk_log_project FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Журнал изменений модели ТЗ';

-- Единая карта связей для поиска зависимостей: «кто на кого ссылается».
CREATE VIEW trace_edges AS
    SELECT 'USE_CASE' AS src_type, uf.use_case_id AS src_id, 'FIELD' AS dst_type, uf.field_id AS dst_id,
           IF(uf.direction = 'IN', 'INPUT', 'OUTPUT') AS kind
      FROM use_case_fields uf
    UNION ALL
    SELECT 'USE_CASE', uw.use_case_id, 'WINDOW', uw.window_id, 'EXECUTES_IN' FROM use_case_windows uw
    UNION ALL
    SELECT 'STEP', sw.step_id, 'WINDOW', sw.window_id, 'STEP_IN' FROM step_windows sw
    UNION ALL
    SELECT 'STEP', sf.step_id, 'FIELD', sf.field_id, 'STEP_USES' FROM step_fields sf
    UNION ALL
    SELECT 'TRANSITION', t.id, 'USE_CASE', t.use_case_id, 'BELONGS_TO' FROM window_transitions t WHERE t.use_case_id IS NOT NULL
    UNION ALL
    SELECT 'TRANSITION', t.id, 'WINDOW', t.from_window_id, 'FROM' FROM window_transitions t
    UNION ALL
    SELECT 'TRANSITION', t.id, 'WINDOW', t.to_window_id, 'TO' FROM window_transitions t;
