-- NGDEV-682-B4 P5: revoke + drop legacy worker roles (never fail a deploy).
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['nogira_worker', 'nogy_worker'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      BEGIN
        EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
        EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', r);
        EXECUTE format('REVOKE ALL ON DATABASE %I FROM %I', current_database(), r);
        EXECUTE format('DROP ROLE %I', r);
      EXCEPTION
        WHEN dependent_objects_still_exist OR insufficient_privilege THEN
          BEGIN
            EXECUTE format('ALTER ROLE %I NOLOGIN', r);
          EXCEPTION WHEN insufficient_privilege THEN NULL;
          END;
          RAISE NOTICE 'legacy worker role % kept as NOLOGIN', r;
      END;
    END IF;
  END LOOP;
END $$;
