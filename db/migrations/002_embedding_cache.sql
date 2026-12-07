ALTER TABLE user_profiles
  ADD COLUMN embedding_json jsonb,
  ADD COLUMN embedding_model text,
  ADD COLUMN embedding_provider text,
  ADD COLUMN embedding_content_hash text,
  ADD COLUMN embedding_failure_reason text,
  ADD CONSTRAINT profile_embedding_valid CHECK (
    (embedding_json IS NULL AND num_nonnulls(embedding_model, embedding_provider, embedding_content_hash) = 0)
    OR (jsonb_typeof(embedding_json) = 'array' AND num_nonnulls(embedding_json, embedding_model, embedding_provider, embedding_content_hash) = 4)
  );

ALTER TABLE contacts
  ADD COLUMN embedding_json jsonb,
  ADD COLUMN embedding_model text,
  ADD COLUMN embedding_provider text,
  ADD COLUMN embedding_content_hash text,
  ADD COLUMN embedding_failure_reason text,
  ADD COLUMN embedding_input_hash text,
  ADD CONSTRAINT contact_embedding_valid CHECK (
    (embedding_json IS NULL AND num_nonnulls(embedding_model, embedding_provider, embedding_content_hash) = 0)
    OR (jsonb_typeof(embedding_json) = 'array' AND num_nonnulls(embedding_json, embedding_model, embedding_provider, embedding_content_hash) = 4)
  );
