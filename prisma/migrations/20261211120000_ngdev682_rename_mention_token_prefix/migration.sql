-- NGDEV-682-B2: data-only. Rename stored mention tokens {{nogira-mention:<kind>:<uuid>:... -> {{nogy-mention:<kind>:<uuid>:...
-- No DDL. Idempotent (WHERE filters migrated rows).
-- Matches REAL tokens only (prefix + kind + 36-char id), so prose/docs that merely describe
-- the token with placeholders (e.g. `{{nogira-mention:user:<uuid>:...}}`) are left untouched.
-- Covers canonical and legacy multi-field forms (both start with <kind>:<uuid>:).

UPDATE "WikiPage"                  SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageDraft"             SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPagePublishedRevision" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "Activity"                  SET "description"     = regexp_replace("description",     '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "description"     ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "ActivityComment"           SET "body"            = regexp_replace("body",            '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "body"            ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageComment"           SET "body"            = regexp_replace("body",            '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "body"            ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';

-- jsonb: token chars ({ } : - hex letters) need no JSON escaping, so text regexp_replace + cast back is safe.
UPDATE "Whiteboard" SET "documentJson" = regexp_replace("documentJson"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "documentJson"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';

-- History rows (locked Q682.2 = A).
UPDATE "ActivityEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "fromValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "ActivityEvent" SET "toValue"   = regexp_replace("toValue"::text,   '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "toValue"::text   ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "fromValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageEvent" SET "toValue"   = regexp_replace("toValue"::text,   '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "toValue"::text   ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
