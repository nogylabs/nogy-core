import prisma from '../../persistence/prisma.js';

type FieldSchemeDefinition = {
  name: string;
  description: string;
  fields: Array<{
    fieldKey: string;
    required: boolean;
    hidden: boolean;
    orderIndex: number;
  }>;
};

const defaultFieldSchemes: FieldSchemeDefinition[] = [
  {
    name: 'DEFAULT: Minimal Field Scheme',
    description: 'Essential fields only for simple tracking',
    fields: [
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      // Universal planning + tags (NGB-027 — aligns Minimal clone sources for Generic Screen + Onboarding Desk)
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
    ],
  },
  {
    name: 'DEFAULT: Documentation Field Scheme',
    description: 'Writing, ownership and review',
    fields: ['SUMMARY','DESCRIPTION','REPORTER','PARENT','ASSIGNEE','PRIORITY','LABELS','DUE_DATE','START_DATE','RESOLUTION']
      .map((fieldKey,orderIndex) => ({fieldKey,orderIndex,required:['SUMMARY','REPORTER','PRIORITY'].includes(fieldKey),hidden:false})),
  },
  {
    name: 'DEFAULT: Software Field Scheme',
    description: 'Complete field set for software development teams',
    fields: [
      // System fields
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      // Universal
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'RESOLUTION', required: false, hidden: false, orderIndex: 9 },
      // Software-specific
      { fieldKey: 'STORY_POINTS', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'SPRINT', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'PRODUCT', required: false, hidden: false, orderIndex: 12 },
      { fieldKey: 'SERVICE', required: false, hidden: false, orderIndex: 13 },
      { fieldKey: 'VERSION', required: false, hidden: false, orderIndex: 14 },
      { fieldKey: 'COMPONENT', required: false, hidden: false, orderIndex: 15 },
      { fieldKey: 'ENVIRONMENT', required: false, hidden: false, orderIndex: 16 },
      { fieldKey: 'ACCEPTANCE_CRITERIA', required: false, hidden: false, orderIndex: 17 },
    ],
  },
  {
    name: 'DEFAULT: Service Desk Field Scheme',
    description: 'Complete field set for customer support and incident management',
    fields: [
      // System fields
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      // Universal
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'RESOLUTION', required: false, hidden: false, orderIndex: 9 },
      // Service Desk-specific
      { fieldKey: 'REQUEST_TYPE', required: true, hidden: false, orderIndex: 10 },
      { fieldKey: 'IMPACT', required: true, hidden: false, orderIndex: 11 },
      { fieldKey: 'URGENCY', required: true, hidden: false, orderIndex: 12 },
      { fieldKey: 'AFFECTED_SERVICE', required: false, hidden: false, orderIndex: 13 },
      { fieldKey: 'CUSTOMER', required: false, hidden: false, orderIndex: 14 },
      { fieldKey: 'ROOT_CAUSE', required: false, hidden: false, orderIndex: 15 },
      { fieldKey: 'SLA_TARGET', required: false, hidden: false, orderIndex: 16 },
    ],
  },
  {
    name: 'DEFAULT: Project Field Scheme',
    description: 'Complete field set for project and portfolio management',
    fields: [
      // System fields
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      // Universal
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'RESOLUTION', required: false, hidden: false, orderIndex: 9 },
      // Project-specific
      { fieldKey: 'OWNER', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'PROGRESS', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'BUDGET', required: false, hidden: false, orderIndex: 12 },
      { fieldKey: 'RISK_LEVEL', required: false, hidden: false, orderIndex: 13 },
      { fieldKey: 'DEPENDENCIES', required: false, hidden: false, orderIndex: 14 },
    ],
  },
  {
    name: 'DEFAULT: Complete Field Scheme',
    description: 'All available fields for maximum flexibility',
    fields: [
      // System fields
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      // Universal
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'RESOLUTION', required: false, hidden: false, orderIndex: 9 },
      // Software
      { fieldKey: 'STORY_POINTS', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'SPRINT', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'PRODUCT', required: false, hidden: false, orderIndex: 12 },
      { fieldKey: 'SERVICE', required: false, hidden: false, orderIndex: 13 },
      { fieldKey: 'VERSION', required: false, hidden: false, orderIndex: 14 },
      { fieldKey: 'COMPONENT', required: false, hidden: false, orderIndex: 15 },
      { fieldKey: 'ENVIRONMENT', required: false, hidden: false, orderIndex: 16 },
      { fieldKey: 'ACCEPTANCE_CRITERIA', required: false, hidden: false, orderIndex: 17 },
      // Service Desk
      { fieldKey: 'REQUEST_TYPE', required: false, hidden: false, orderIndex: 18 },
      { fieldKey: 'IMPACT', required: false, hidden: false, orderIndex: 19 },
      { fieldKey: 'URGENCY', required: false, hidden: false, orderIndex: 20 },
      { fieldKey: 'AFFECTED_SERVICE', required: false, hidden: false, orderIndex: 21 },
      { fieldKey: 'CUSTOMER', required: false, hidden: false, orderIndex: 22 },
      { fieldKey: 'ROOT_CAUSE', required: false, hidden: false, orderIndex: 23 },
      { fieldKey: 'SLA_TARGET', required: false, hidden: false, orderIndex: 24 },
      // Project
      { fieldKey: 'OWNER', required: false, hidden: false, orderIndex: 25 },
      { fieldKey: 'PROGRESS', required: false, hidden: false, orderIndex: 26 },
      { fieldKey: 'BUDGET', required: false, hidden: false, orderIndex: 27 },
      { fieldKey: 'RISK_LEVEL', required: false, hidden: false, orderIndex: 26 },
      { fieldKey: 'DEPENDENCIES', required: false, hidden: false, orderIndex: 27 },
    ],
  },
  {
    name: 'DEFAULT: Program Type Scheme',
    description: 'Field scheme for program-level feature management',
    fields: [
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'OWNER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PROGRESS', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'DEPENDENCIES', required: false, hidden: false, orderIndex: 4 },
      { fieldKey: 'RISK_LEVEL', required: false, hidden: false, orderIndex: 5 },
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 6 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 8 },
    ],
  },
  // NG-775
  {
    name: 'DEFAULT: Ops Field Scheme',
    description: 'Fields for operations workspaces (requests, incidents, problems, tasks)',
    fields: [
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'PRODUCT', required: false, hidden: false, orderIndex: 9 },
      { fieldKey: 'SERVICE', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'COMPONENT', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'SEVERITY', required: false, hidden: false, orderIndex: 12 },
      { fieldKey: 'BUSINESS_IMPACT', required: false, hidden: false, orderIndex: 13 },
    ],
  },
  {
    name: 'DEFAULT: BizDev Field Scheme',
    description: 'Fields for business development & partnerships workspaces',
    fields: [
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'PRODUCT', required: false, hidden: false, orderIndex: 9 },
      { fieldKey: 'SERVICE', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'COMPONENT', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'PARTNER_TYPE', required: true, hidden: false, orderIndex: 12 },
      { fieldKey: 'ORGANIZATION', required: false, hidden: false, orderIndex: 13 },
      { fieldKey: 'PRIMARY_CONTACT', required: false, hidden: false, orderIndex: 14 },
      { fieldKey: 'SOURCE', required: false, hidden: false, orderIndex: 15 },
      { fieldKey: 'NEXT_FOLLOW_UP', required: false, hidden: false, orderIndex: 16 },
    ],
  },
  {
    name: 'DEFAULT: Marketing Field Scheme',
    description: 'Fields for marketing & community workspaces',
    fields: [
      { fieldKey: 'SUMMARY', required: true, hidden: false, orderIndex: 0 },
      { fieldKey: 'DESCRIPTION', required: false, hidden: false, orderIndex: 1 },
      { fieldKey: 'REPORTER', required: true, hidden: false, orderIndex: 2 },
      { fieldKey: 'PARENT', required: false, hidden: false, orderIndex: 3 },
      { fieldKey: 'ASSIGNEE', required: false, hidden: false, orderIndex: 4 },
      { fieldKey: 'PRIORITY', required: true, hidden: false, orderIndex: 5 },
      { fieldKey: 'LABELS', required: false, hidden: false, orderIndex: 6 },
      { fieldKey: 'DUE_DATE', required: false, hidden: false, orderIndex: 7 },
      { fieldKey: 'START_DATE', required: false, hidden: false, orderIndex: 8 },
      { fieldKey: 'PRODUCT', required: false, hidden: false, orderIndex: 9 },
      { fieldKey: 'SERVICE', required: false, hidden: false, orderIndex: 10 },
      { fieldKey: 'COMPONENT', required: false, hidden: false, orderIndex: 11 },
      { fieldKey: 'EVENT_LOCATION', required: false, hidden: false, orderIndex: 12 },
      { fieldKey: 'EVENT_URL', required: false, hidden: false, orderIndex: 13 },
    ],
  },
];

export async function seedFieldSchemes() {
  console.log('🌱 Seeding default field schemes...');

  for (const schemeDef of defaultFieldSchemes) {
    // Upsert field scheme (create if not exists, don't update if exists)
    const scheme = await prisma.fieldScheme.upsert({
      where: { name: schemeDef.name },
      create: {
        name: schemeDef.name,
        description: schemeDef.description,
        isDefault: true,
      },
      update: {}, // Don't update if already exists
    });

    // Add fields to scheme (upsert each field mapping)
    let addedCount = 0;
    for (const fieldMapping of schemeDef.fields) {
      // Find field by key
      const field = await prisma.fieldDefinition.findUnique({
        where: { key: fieldMapping.fieldKey },
      });

      if (!field) {
        console.warn(`  ⚠️  Field "${fieldMapping.fieldKey}" not found, skipping`);
        continue;
      }

      // Upsert field scheme field
      await prisma.fieldSchemeField.upsert({
        where: {
          fieldSchemeId_fieldId: {
            fieldSchemeId: scheme.id,
            fieldId: field.id,
          },
        },
        create: {
          fieldSchemeId: scheme.id,
          fieldId: field.id,
          required: fieldMapping.required,
          hidden: fieldMapping.hidden,
          orderIndex: fieldMapping.orderIndex,
        },
        update: {}, // Don't update if already exists
      });

      addedCount++;
    }

    console.log(`  ✓ Created/verified field scheme: ${schemeDef.name} (${addedCount} fields)`);
  }

  console.log('✅ Field schemes seeded');
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  seedFieldSchemes()
    .then(() => {
      console.log('✅ Seed completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Seed failed:', error);
      process.exit(1);
    });
}
