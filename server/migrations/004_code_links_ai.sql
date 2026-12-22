-- ИИ-линковка: кто предложил пару (эвристика, ИИ или оба), уверенность и краткое объяснение ИИ.
ALTER TABLE code_links
    ADD COLUMN source ENUM('HEURISTIC', 'AI', 'BOTH') NOT NULL DEFAULT 'HEURISTIC' COMMENT 'Источник предложения' AFTER status,
    ADD COLUMN ai_confidence DECIMAL(3,2) NULL COMMENT 'Уверенность ИИ, 0..1' AFTER source,
    ADD COLUMN ai_reason VARCHAR(255) NULL COMMENT 'Объяснение выбора, данное ИИ' AFTER ai_confidence;
