\getenv migration_password MIGRATION_PASSWORD
\getenv app_password APP_DB_PASSWORD
\getenv database POSTGRES_DB
BEGIN;
CREATE ROLE folio_migrator LOGIN PASSWORD :'migration_password';
CREATE ROLE folio_app LOGIN PASSWORD :'app_password';
REVOKE ALL ON DATABASE :"database" FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE :"database" TO folio_migrator;
GRANT CONNECT ON DATABASE :"database" TO folio_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CREATE, USAGE ON SCHEMA public TO folio_migrator;
GRANT USAGE ON SCHEMA public TO folio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE folio_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO folio_app;
ALTER DEFAULT PRIVILEGES FOR ROLE folio_migrator IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO folio_app;
COMMIT;
