CREATE TABLE IF NOT EXISTS observation (
  id uuid PRIMARY KEY,
  version integer NOT NULL CHECK (version > 0),
  payload jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS receipt (
  operation uuid PRIMARY KEY,
  observation_id uuid NOT NULL REFERENCES observation(id),
  request_hash text NOT NULL CHECK (length(request_hash) = 64),
  version integer NOT NULL CHECK (version > 0)
);
