-- =============================================================================
-- Sprint 4 – weitere LDAP-Attribute (nur Speicherung/Anzeige, keine Logik)
-- =============================================================================
-- Additiv und idempotent. Speichert ausgewählte LDAP-Attribute (ou, employeeType,
-- memberOf, bei Mitarbeitenden ggf. department/title …) als JSON.
-- NULL für lokale Konten; wird beim nächsten LDAP-Login befüllt.
--
-- Anwendung (Projekt-Root):
--   cat db/migrations/004_user_ldap_attributes.sql |
--     docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1
-- =============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS ldap_attributes JSONB;
