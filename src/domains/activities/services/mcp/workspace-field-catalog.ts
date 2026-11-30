import prisma from '../../../../platform/persistence/prisma.js';
import { capFieldOptions, MCP_FIELD_OPTION_CAP } from './mcp-field-value.js';

/**
 * Fields an agent can read on a workspace: field scheme, screen scheme, and
 * published or disabled forms. Draft forms stay out of discovery.
 */

export type ApplicableFieldSource = 'scheme' | 'screen' | 'form';

export type ApplicableFieldRef = {
  id: string;
  sources: ApplicableFieldSource[];
};

export type ApplicableField = {
  id: string;
  key: string;
  name: string;
  type: string;
  isSystem: boolean;
  options: Array<{ id: string; key: string; label: string }>;
  optionsTruncated: boolean;
  sources: ApplicableFieldSource[];
};

export function mergeApplicableFieldRefs(input: {
  schemeFieldIds: string[];
  screenFieldIds: string[];
  formFieldIds: string[];
}): ApplicableFieldRef[] {
  const groups: Array<[ApplicableFieldSource, string[]]> = [
    ['scheme', input.schemeFieldIds],
    ['screen', input.screenFieldIds],
    ['form', input.formFieldIds],
  ];
  const byId = new Map<string, ApplicableFieldRef>();
  const out: ApplicableFieldRef[] = [];
  for (const [source, ids] of groups) {
    for (const id of ids) {
      if (!id) continue;
      const existing = byId.get(id);
      if (existing) {
        if (!existing.sources.includes(source)) existing.sources.push(source);
        continue;
      }
      const ref: ApplicableFieldRef = { id, sources: [source] };
      byId.set(id, ref);
      out.push(ref);
    }
  }
  return out;
}

export async function loadWorkspaceApplicableFields(workspaceId: string): Promise<ApplicableField[]> {
  const [workspace, formFields] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        screenScheme: {
          select: {
            fieldScheme: {
              select: {
                fields: {
                  select: { fieldId: true },
                  orderBy: { orderIndex: 'asc' },
                },
              },
            },
            assignments: {
              orderBy: { createdAt: 'asc' },
              select: {
                screen: {
                  select: {
                    fields: {
                      select: { fieldId: true },
                      orderBy: { orderIndex: 'asc' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    }),
    prisma.activityFormField.findMany({
      where: {
        form: { workspaceId, status: { in: ['PUBLISHED', 'DISABLED'] } },
      },
      select: { fieldId: true },
      orderBy: [{ formId: 'asc' }, { position: 'asc' }],
    }),
  ]);

  if (!workspace) return [];

  const refs = mergeApplicableFieldRefs({
    schemeFieldIds: workspace.screenScheme?.fieldScheme?.fields.map((f) => f.fieldId) ?? [],
    screenFieldIds:
      workspace.screenScheme?.assignments.flatMap((a) => a.screen.fields.map((f) => f.fieldId)) ?? [],
    formFieldIds: formFields.map((f) => f.fieldId),
  });
  if (refs.length === 0) return [];

  const defs = await prisma.fieldDefinition.findMany({
    where: { id: { in: refs.map((r) => r.id) } },
    select: {
      id: true,
      key: true,
      name: true,
      type: true,
      isSystem: true,
      options: {
        select: { id: true, key: true, label: true },
        orderBy: { orderIndex: 'asc' },
        take: MCP_FIELD_OPTION_CAP + 1,
      },
    },
  });
  const byId = new Map(defs.map((d) => [d.id, d]));

  const fields: ApplicableField[] = [];
  for (const ref of refs) {
    const def = byId.get(ref.id);
    if (!def) continue;
    const capped = capFieldOptions(def.options);
    fields.push({
      id: def.id,
      key: def.key,
      name: def.name,
      type: def.type,
      isSystem: def.isSystem,
      options: capped.options,
      optionsTruncated: capped.truncated,
      sources: ref.sources,
    });
  }
  return fields;
}
