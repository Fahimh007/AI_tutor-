-- AI Tutor initial schema. All timestamps are stored as timestamptz.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  education_level text CHECK (education_level IN ('middle_school', 'high_school', 'undergraduate', 'graduate', 'self_learner')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subject text NOT NULL,
  description text NOT NULL DEFAULT '',
  grade_level text,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS course_enrollments (
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'teacher', 'student')),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id)
);
CREATE INDEX IF NOT EXISTS course_enrollments_user_idx ON course_enrollments (user_id);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  original_filename text NOT NULL,
  stored_filename text,
  mime_type text NOT NULL,
  extension text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  content_hash text,
  scope text NOT NULL CHECK (scope IN ('global', 'course', 'personal')),
  course_id uuid REFERENCES courses(id) ON DELETE SET NULL,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  class_id text NOT NULL DEFAULT '',
  subject text NOT NULL DEFAULT '',
  topic text NOT NULL DEFAULT '',
  source_type text NOT NULL DEFAULT 'other' CHECK (source_type IN ('textbook', 'lecture_notes', 'handout', 'research_paper', 'other')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  error_message text,
  chunk_count integer NOT NULL DEFAULT 0,
  page_count integer NOT NULL DEFAULT 0,
  embedding_provider text,
  embedding_model text,
  embedding_dimension integer,
  indexed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_scope_course_idx ON documents (scope, course_id);
CREATE INDEX IF NOT EXISTS documents_owner_idx ON documents (owner_id);
CREATE INDEX IF NOT EXISTS documents_status_idx ON documents (status);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ingestion_jobs_claim_idx ON ingestion_jobs (status, available_at, created_at);
CREATE INDEX IF NOT EXISTS ingestion_jobs_document_idx ON ingestion_jobs (document_id);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id uuid REFERENCES courses(id) ON DELETE SET NULL,
  title text NOT NULL DEFAULT 'New conversation',
  retrieval_mode text NOT NULL DEFAULT 'hybrid' CHECK (retrieval_mode IN ('rag', 'web', 'hybrid')),
  summary text,
  summary_upto integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz
);
CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations (user_id, last_message_at DESC NULLS LAST, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete', 'error', 'cancelled')),
  client_message_id text,
  retrieval_mode text CHECK (retrieval_mode IN ('rag', 'web', 'hybrid')),
  course_id uuid,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation_idx ON messages (conversation_id, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_id_key ON messages (conversation_id, client_message_id) WHERE client_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS knowledge_base_meta (
  id integer PRIMARY KEY CHECK (id = 1),
  embedding_provider text NOT NULL,
  embedding_model text NOT NULL,
  embedding_dimension integer,
  chunk_size_tokens integer,
  chunk_overlap_tokens integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
