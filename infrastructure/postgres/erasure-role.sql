-- The erasure runner's login role. It starts with no table rights; the migrations let it delete the rows of one
-- workspace whose erasure has started. A new database volume runs this after init.sql. It can also be run again on an
-- existing database, to add the role or to change its password:
--   docker compose ... exec postgres sh -c 'psql -U postgres -d "$POSTGRES_DB" -f /docker-entrypoint-initdb.d/30-erasure-role.sql'
\set ON_ERROR_STOP on
\getenv erasure_password ERASURE_DB_PASSWORD
\getenv database POSTGRES_DB
BEGIN;
SELECT 'CREATE ROLE folio_erasure LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'folio_erasure')
\gexec
ALTER ROLE folio_erasure PASSWORD :'erasure_password';
GRANT CONNECT ON DATABASE :"database" TO folio_erasure;
GRANT USAGE ON SCHEMA public TO folio_erasure;
COMMIT;
