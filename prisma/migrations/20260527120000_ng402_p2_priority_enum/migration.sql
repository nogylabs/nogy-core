-- NG-402-P2: add PRIORITY to FieldType enum (must be its own migration — PG requires commit before use)
ALTER TYPE "FieldType" ADD VALUE 'PRIORITY';
