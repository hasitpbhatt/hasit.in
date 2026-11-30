-- Remove user-supplied credentials from the FreeLLM data model.
-- Historical migrations stay untouched; this forward migration deactivates and
-- deletes personal vault rows while preserving admin-managed pool keys,
-- usage history, and the audit trail.

-- Child rows first: freellm_key_health_events has a foreign key to connections.
DELETE FROM freellm_key_health_events
WHERE connection_id IN (
  SELECT id FROM freellm_connections WHERE scope = 'personal'
);

-- API tokens remain valid credentials, but must no longer dial a personal key.
UPDATE freellm_api_tokens
SET connection_id = NULL
WHERE connection_id IS NOT NULL;

DELETE FROM freellm_connections WHERE scope = 'personal';
