-- =============================================================================
-- Sprint 4 – neue Rolle EXTERNAL ("Extern")
-- =============================================================================
-- Für Personen, die weder Studierende noch Mitarbeitende sind. Lokal
-- registrierte Konten bekommen ab jetzt immer diese Rolle.
--
-- Idempotent: kann mehrfach ausgeführt werden.
--
-- Anwendung (Projekt-Root):
--   cat db/migrations/005_role_external.sql |
--     docker exec -i newscenter-db psql -U newscenter -d newscenter -v ON_ERROR_STOP=1
-- =============================================================================

BEGIN;

-- 1) CHECK-Constraint um EXTERNAL erweitern
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('STUDENT', 'EMPLOYEE', 'EXTERNAL'));

-- 2) Bestehende LOKALE Konten umstellen. LDAP-Konten erkennt man am
--    Platzhalter-Hash "INVALID_LOCAL_LOGIN" – diese bleiben unverändert.
UPDATE users
   SET role = 'EXTERNAL'
 WHERE POSITION('INVALID_LOCAL_LOGIN' IN password_hash) = 0
   AND role <> 'EXTERNAL';

COMMIT;
