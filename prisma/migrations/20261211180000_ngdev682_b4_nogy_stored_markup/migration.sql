-- NGDEV-682-B4 P4: data-only. Rename stored markup prefixes nogira-* → nogy-*.
-- Idempotent. Also re-runs B2 mention conversion for leftover tokens.

-- 1) img-align class
UPDATE "WikiPage" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "contentMarkdown" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "WikiPageDraft" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "contentMarkdown" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "WikiPagePublishedRevision" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "contentMarkdown" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "Activity" SET "description" = regexp_replace("description", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "description" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "ActivityComment" SET "body" = regexp_replace("body", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "body" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "WikiPageComment" SET "body" = regexp_replace("body", '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g') WHERE "body" ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "Whiteboard" SET "documentJson" = regexp_replace("documentJson"::text, '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g')::jsonb WHERE "documentJson"::text ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "ActivityEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g')::jsonb WHERE "fromValue"::text ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "ActivityEvent" SET "toValue" = regexp_replace("toValue"::text, '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g')::jsonb WHERE "toValue"::text ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "WikiPageEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g')::jsonb WHERE "fromValue"::text ~ '\mnogira-img-align-(left|center|right)\M';
UPDATE "WikiPageEvent" SET "toValue" = regexp_replace("toValue"::text, '\mnogira-img-align-(left|center|right)\M', 'nogy-img-align-\1', 'g')::jsonb WHERE "toValue"::text ~ '\mnogira-img-align-(left|center|right)\M';

-- 2) any data-nogira-* attribute name → data-nogy-*
UPDATE "WikiPage" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "contentMarkdown" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "WikiPageDraft" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "contentMarkdown" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "WikiPagePublishedRevision" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "contentMarkdown" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "Activity" SET "description" = regexp_replace("description", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "description" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "ActivityComment" SET "body" = regexp_replace("body", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "body" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "WikiPageComment" SET "body" = regexp_replace("body", '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g') WHERE "body" ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "Whiteboard" SET "documentJson" = regexp_replace("documentJson"::text, '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g')::jsonb WHERE "documentJson"::text ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "ActivityEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g')::jsonb WHERE "fromValue"::text ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "ActivityEvent" SET "toValue" = regexp_replace("toValue"::text, '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g')::jsonb WHERE "toValue"::text ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "WikiPageEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g')::jsonb WHERE "fromValue"::text ~ '\mdata-nogira-[A-Za-z0-9_-]+';
UPDATE "WikiPageEvent" SET "toValue" = regexp_replace("toValue"::text, '\mdata-nogira-([A-Za-z0-9_-]+)', 'data-nogy-\1', 'g')::jsonb WHERE "toValue"::text ~ '\mdata-nogira-[A-Za-z0-9_-]+';

-- 3) B2 re-run leftover mention tokens
UPDATE "WikiPage" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageDraft" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPagePublishedRevision" SET "contentMarkdown" = regexp_replace("contentMarkdown", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "contentMarkdown" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "Activity" SET "description" = regexp_replace("description", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "description" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "ActivityComment" SET "body" = regexp_replace("body", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "body" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageComment" SET "body" = regexp_replace("body", '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g') WHERE "body" ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "Whiteboard" SET "documentJson" = regexp_replace("documentJson"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "documentJson"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "ActivityEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "fromValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "ActivityEvent" SET "toValue" = regexp_replace("toValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "toValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageEvent" SET "fromValue" = regexp_replace("fromValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "fromValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
UPDATE "WikiPageEvent" SET "toValue" = regexp_replace("toValue"::text, '\{\{nogira-mention:(user|activity):([0-9a-fA-F-]{36}):', '{{nogy-mention:\1:\2:', 'g')::jsonb WHERE "toValue"::text ~ '\{\{nogira-mention:(user|activity):[0-9a-fA-F-]{36}:';
