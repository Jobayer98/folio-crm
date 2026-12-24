-- The operator console's login role. It starts with no table rights; the migrations grant it the console's own tables,
-- and later the columns it may read of others. Without OPERATOR_DB_PASSWORD the role exists but cannot sign in, and the
-- console stays off. A new database volume runs this after init.sql. It can also be run again on an existing database, to
-- add the role or to change its password:
--   docker compose ... exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/40-operator-role.sql'
\set ON_ERROR_STOP on
\set operator_password ''
\getenv operator_password OPERATOR_DB_PASSWORD
\getenv database POSTGRES_DB
SELECT :'operator_password' <> '' AS has_password \gset
BEGIN;
SELECT 'CREATE ROLE folio_operator NOLOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_operator')
\gexec
\if :has_password
ALTER ROLE folio_operator LOGIN PASSWORD :'operator_password';
\else
ALTER ROLE folio_operator NOLOGIN PASSWORD NULL;
\endif
GRANT CONNECT ON DATABASE :"database" TO folio_operator;
GRANT USAGE ON SCHEMA public TO folio_operator;
COMMIT;
