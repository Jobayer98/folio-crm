-- The outbox relay's login role. It starts with no table rights; the migrations grant it the outbox only.
-- A new database volume runs this after init.sql. It can also be run again on an existing database, to add the role or
-- to change its password:
--   docker compose ... exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/20-relay-role.sql'
\set ON_ERROR_STOP on
\getenv relay_password RELAY_DB_PASSWORD
\getenv database POSTGRES_DB
BEGIN;
SELECT 'CREATE ROLE folio_relay LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_relay')
\gexec
ALTER ROLE folio_relay PASSWORD :'relay_password';
GRANT CONNECT ON DATABASE :"database" TO folio_relay;
GRANT USAGE ON SCHEMA public TO folio_relay;
COMMIT;
