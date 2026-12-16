-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- USERS
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,            -- placeholder for later auth
  role VARCHAR(50) NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'EMPLOYEE', 'EXTERNAL')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Sprint 3: LDAP-Profildaten (additiv, NULL für lokale Konten/Mitarbeiter)
  student_id        TEXT UNIQUE,          -- Studierendenkennung, z.B. "if24b032"
  study_program     TEXT,                 -- z.B. "Informatik"
  degree            TEXT,                 -- z.B. "Bachelor"
  study_start_year  SMALLINT,             -- z.B. 2024
  -- Sprint 4: Fakultätsschlüssel aus config/studyPrograms.json, z.B. "compsci"
  faculty           TEXT,
  -- Sprint 4: weitere LDAP-Attribute, nur Anzeige (z.B. {"ou": ["BIF"], "memberOf": ["BIF5D3"]})
  ldap_attributes   JSONB
);

-- TAGS
CREATE TABLE tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT UNIQUE NOT NULL,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- MESSAGES (publisher posts message with tags)
CREATE TABLE messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_role VARCHAR(50) NOT NULL DEFAULT 'ALL',
  -- Sprint 4: Ziel-Fakultäten (z.B. {compsci}); leer = alle Fakultäten
  target_faculties TEXT[] NOT NULL DEFAULT '{}',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- MESSAGE_TAGS (many-to-many)
CREATE TABLE message_tags (
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  tag_id     UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, tag_id)
);

-- SUBSCRIPTIONS: users subscribe to tags
CREATE TABLE subscriptions (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tag_id  UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, tag_id)
);

-- Helpful indexes
CREATE INDEX idx_messages_author   ON messages(author_id);
CREATE INDEX idx_message_tags_tag  ON message_tags(tag_id);
CREATE INDEX idx_subscriptions_tag ON subscriptions(tag_id);
