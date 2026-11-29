-- =============================================================================
-- Sprint 4 – Fakultäts-Mapping
-- =============================================================================
-- Additiv und idempotent. Speichert den Fakultätsschlüssel (z.B. "compsci"),
-- der beim LDAP-Login aus dem Studiengangskürzel über
-- backend/src/config/studyPrograms.json abgeleitet wird.
-- NULL für lokale Konten/Mitarbeiter; wird beim nächsten LDAP-Login befüllt.
--
-- Anwendung (Projekt-Root):
--   cat db/migrations/002_user_faculty.sql |
--     docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1
-- =============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS faculty TEXT;
