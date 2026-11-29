-- =============================================================================
-- Sprint 4 – Fakultäts-Targeting für Nachrichten
-- =============================================================================
-- Additiv und idempotent. Leeres Array = Nachricht für alle Fakultäten, damit
-- bestehende Nachrichten unverändert für alle sichtbar bleiben.
--
-- Anwendung (Projekt-Root):
--   cat db/migrations/003_message_target_faculties.sql |
--     docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1
-- =============================================================================

ALTER TABLE messages ADD COLUMN IF NOT EXISTS target_faculties TEXT[] NOT NULL DEFAULT '{}';
