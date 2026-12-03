-- V22 (DRAFT, number proposed; TV1 assigns the final number and reviews it, CG-03): AI assistant phase 1.
-- One ai_request_logs row per assistant chat turn that calls Gemini, request_type ASSISTANT_CHAT. Metadata only, as V9:
-- prompt_hash is the SHA-256 of the latest user question after redaction; no chat text, context or signature is stored.
-- Only widens the request_type CHECK: existing TASK_PARSE rows stay valid, no data is changed or removed.
-- Never edit this file once applied; add a new V<n>__*.sql migration instead.

ALTER TABLE ai_request_logs DROP CONSTRAINT ck_ai_request_logs_request_type;

ALTER TABLE ai_request_logs
    ADD CONSTRAINT ck_ai_request_logs_request_type CHECK (request_type IN ('TASK_PARSE', 'ASSISTANT_CHAT'));
