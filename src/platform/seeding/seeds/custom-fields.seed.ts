import prisma from '../../persistence/prisma.js';

type FieldDefinitionSeed = {
  key: string;
  name: string;
  type: string;
  uiHint: string;
  isSystem: boolean;
  isEditable: boolean;
  settings: any;
  description?: string;
  options?: Array<{
    key: string;
    label: string;
    color?: string;
    orderIndex: number;
  }>;
};

const customFields: FieldDefinitionSeed[] = [
  // ========== UNIVERSAL CUSTOM FIELDS (5) ==========
  {
    key: 'PRIORITY',
    name: 'Priority',
    type: 'PRIORITY',
    uiHint: 'DROPDOWN',
    isSystem: true, // Cannot delete, but can hide
    isEditable: true,
    settings: {},
    description: 'Importance or urgency level',
    options: [
      { key: 'HIGHEST', label: 'Highest', color: '#B42318', orderIndex: 0 },
      { key: 'HIGH', label: 'High', color: '#F97316', orderIndex: 1 },
      { key: 'MEDIUM', label: 'Medium', color: '#EAB308', orderIndex: 2 },
      { key: 'LOW', label: 'Low', color: '#3B82F6', orderIndex: 3 },
      { key: 'LOWEST', label: 'Lowest', color: '#9CA3AF', orderIndex: 4 },
    ],
  },
  {
    key: 'LABELS',
    name: 'Labels',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: true,
    isEditable: true,
    settings: {},
    description: 'Free-text tags for categorization',
    options: [], // TODO: Implement tag creation UI
  },
  {
    key: 'DUE_DATE',
    name: 'Due Date',
    type: 'DATE',
    uiHint: 'DROPDOWN',
    isSystem: true,
    isEditable: true,
    settings: {},
    description: 'Deadline for completion',
  },
  {
    key: 'START_DATE',
    name: 'Start Date',
    type: 'DATE',
    uiHint: 'DROPDOWN',
    isSystem: true,
    isEditable: true,
    settings: {},
    description: 'Work start date',
  },
  {
    key: 'RESOLUTION',
    name: 'Resolution',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: true,
    isEditable: true,
    settings: {},
    description: 'Outcome after closure',
    options: [
      { key: 'FIXED', label: 'Fixed', orderIndex: 0 },
      { key: 'WONT_FIX', label: "Won't Fix", orderIndex: 1 },
      { key: 'DUPLICATE', label: 'Duplicate', orderIndex: 2 },
      { key: 'CANNOT_REPRODUCE', label: 'Cannot Reproduce', orderIndex: 3 },
      { key: 'DONE', label: 'Done', orderIndex: 4 },
    ],
  },

  // ========== SOFTWARE DEVELOPMENT FIELDS (6) ==========
  {
    key: 'STORY_POINTS',
    name: 'Story Points',
    type: 'NUMBER',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { min: 0, max: 100, allowDecimal: false },
    description: 'Effort estimation for agile teams',
  },
  {
    key: 'SPRINT',
    name: 'Sprint',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Sprint or iteration assignment',
    options: [], // Populated by workspace sprint management
  },
  {
    key: 'PRODUCT',
    name: 'Product',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: false,
    isEditable: true,
    settings: { catalogueSource: 'product', catalogueField: true },
    description: 'Linked catalogue product(s)',
    options: [],
  },
  {
    key: 'SERVICE',
    name: 'Service',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: false,
    isEditable: true,
    settings: { catalogueSource: 'service', catalogueField: true },
    description: 'Linked catalogue service(s)',
    options: [],
  },
  {
    key: 'VERSION',
    name: 'Version',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: false,
    isEditable: true,
    settings: { catalogueSource: 'productVersion', catalogueField: true },
    description: 'Target product version(s) from catalogue',
    // Legacy FIX_VERSION options kept only via dual-read migration; new installs use catalogue.
    options: [],
  },
  {
    key: 'COMPONENT',
    name: 'Component',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: false,
    isEditable: true,
    settings: { catalogueSource: 'component', catalogueField: true },
    description: 'Catalogue component(s) inherited via attached products/services',
    options: [],
  },
  {
    key: 'ENVIRONMENT',
    name: 'Environment',
    type: 'SINGLE_SELECT',
    uiHint: 'COLOR_DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Context where issue occurs',
    options: [
      { key: 'DEVELOPMENT', label: 'Development', color: '#3B82F6', orderIndex: 0 },
      { key: 'STAGING', label: 'Staging', color: '#EAB308', orderIndex: 1 },
      { key: 'PRODUCTION', label: 'Production', color: '#B42318', orderIndex: 2 },
    ],
  },
  {
    key: 'ACCEPTANCE_CRITERIA',
    name: 'Acceptance Criteria',
    type: 'MARKDOWN',
    uiHint: 'MARKDOWN',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 5000 },
    description: 'Defines completion requirements',
  },

  // ========== SERVICE DESK FIELDS (7) ==========
  {
    key: 'REQUEST_TYPE',
    name: 'Request Type',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Category of service request',
    options: [
      { key: 'INCIDENT', label: 'Incident', orderIndex: 0 },
      { key: 'SERVICE_REQUEST', label: 'Service Request', orderIndex: 1 },
      { key: 'ACCESS_REQUEST', label: 'Access Request', orderIndex: 2 },
      { key: 'GENERAL_INQUIRY', label: 'General Inquiry', orderIndex: 3 },
    ],
  },
  {
    key: 'IMPACT',
    name: 'Impact',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Scope of impact on business',
    options: [
      { key: 'HIGH', label: 'High', color: '#B42318', orderIndex: 0 },
      { key: 'MEDIUM', label: 'Medium', color: '#EAB308', orderIndex: 1 },
      { key: 'LOW', label: 'Low', color: '#10B981', orderIndex: 2 },
    ],
  },
  {
    key: 'URGENCY',
    name: 'Urgency',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Required response speed',
    options: [
      { key: 'CRITICAL', label: 'Critical', color: '#B42318', orderIndex: 0 },
      { key: 'HIGH', label: 'High', color: '#F97316', orderIndex: 1 },
      { key: 'MEDIUM', label: 'Medium', color: '#EAB308', orderIndex: 2 },
      { key: 'LOW', label: 'Low', color: '#10B981', orderIndex: 3 },
    ],
  },
  {
    key: 'AFFECTED_SERVICE',
    name: 'Affected Service',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Impacted service or system',
    options: [
      { key: 'EMAIL', label: 'Email', orderIndex: 0 },
      { key: 'VPN', label: 'VPN', orderIndex: 1 },
      { key: 'CRM', label: 'CRM', orderIndex: 2 },
      { key: 'PAYROLL', label: 'Payroll', orderIndex: 3 },
      { key: 'NETWORK', label: 'Network', orderIndex: 4 },
      { key: 'HARDWARE', label: 'Hardware', orderIndex: 5 },
    ],
  },
  {
    key: 'CUSTOMER',
    name: 'Customer',
    type: 'USER_SINGLE',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'External or internal requester',
  },
  {
    key: 'ROOT_CAUSE',
    name: 'Root Cause',
    type: 'TEXTAREA',
    uiHint: 'TEXTAREA',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 2000 },
    description: 'Identified problem origin',
  },
  {
    key: 'SLA_TARGET',
    name: 'SLA Target',
    type: 'DATETIME',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Service level agreement deadline',
  },

  // ========== GENERIC/PROJECT FIELDS (5) ==========
  {
    key: 'OWNER',
    name: 'Owner',
    type: 'USER_SINGLE',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Accountable project owner',
  },
  {
    key: 'PROGRESS',
    name: 'Progress',
    type: 'NUMBER',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { min: 0, max: 100, allowDecimal: false, suffix: '%' },
    description: 'Completion percentage',
  },
  {
    key: 'BUDGET',
    name: 'Budget',
    type: 'NUMBER',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { min: 0, allowDecimal: true, prefix: '£' },
    description: 'Estimated or actual cost',
  },
  {
    key: 'RISK_LEVEL',
    name: 'Risk Level',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Risk severity assessment',
    options: [
      { key: 'LOW', label: 'Low', color: '#10B981', orderIndex: 0 },
      { key: 'MEDIUM', label: 'Medium', color: '#EAB308', orderIndex: 1 },
      { key: 'HIGH', label: 'High', color: '#F97316', orderIndex: 2 },
      { key: 'CRITICAL', label: 'Critical', color: '#B42318', orderIndex: 3 },
    ],
  },
  {
    key: 'DEPENDENCIES',
    name: 'Dependencies',
    type: 'TEXTAREA',
    uiHint: 'TEXTAREA',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 2000 },
    description: 'Related or blocking activities',
  },

  // ========== NG-775 OPS / BIZ_DEV / MARKETING ==========
  {
    key: 'SEVERITY',
    name: 'Severity',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Severity for incidents and problems',
    options: [
      { key: 'CRITICAL', label: 'Critical', color: '#B42318', orderIndex: 0 },
      { key: 'HIGH', label: 'High', color: '#F97316', orderIndex: 1 },
      { key: 'MEDIUM', label: 'Medium', color: '#EAB308', orderIndex: 2 },
      { key: 'LOW', label: 'Low', color: '#10B981', orderIndex: 3 },
    ],
  },
  {
    key: 'BUSINESS_IMPACT',
    name: 'Business Impact',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Breadth of operational impact',
    options: [
      { key: 'ORGANIZATION_WIDE', label: 'Organization-wide', orderIndex: 0 },
      { key: 'MULTIPLE_TEAMS', label: 'Multiple Teams', orderIndex: 1 },
      { key: 'SINGLE_TEAM', label: 'Single Team', orderIndex: 2 },
      { key: 'INDIVIDUAL', label: 'Individual', orderIndex: 3 },
    ],
  },
  {
    key: 'PARTNER_TYPE',
    name: 'Partner Type',
    type: 'MULTI_SELECT',
    uiHint: 'TAGS',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Kinds of relationship a partner covers (multi-select)',
    options: [
      { key: 'INVESTOR', label: 'Investor', orderIndex: 0 },
      { key: 'DEVELOPMENT_PARTNER', label: 'Development Partner', orderIndex: 1 },
      { key: 'SOLUTION_PARTNER', label: 'Solution Partner', orderIndex: 2 },
      { key: 'TECHNOLOGY_PARTNER', label: 'Technology Partner', orderIndex: 3 },
      { key: 'BETA_TESTER', label: 'Beta Tester', orderIndex: 4 },
      { key: 'CUSTOMER_PROSPECT', label: 'Customer / Prospect', orderIndex: 5 },
      { key: 'COMMUNITY_COLLABORATOR', label: 'Community Collaborator', orderIndex: 6 },
      { key: 'ADVISOR', label: 'Advisor', orderIndex: 7 },
      { key: 'OTHER', label: 'Other', orderIndex: 8 },
    ],
  },
  {
    key: 'ORGANIZATION',
    name: 'Organization',
    type: 'TEXT',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 255 },
    description: 'Organization or company name',
  },
  {
    key: 'PRIMARY_CONTACT',
    name: 'Primary Contact',
    type: 'TEXT',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 255 },
    description: 'Primary contact person (plain text)',
  },
  {
    key: 'SOURCE',
    name: 'Source',
    type: 'SINGLE_SELECT',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'How the partner or opportunity was sourced',
    options: [
      { key: 'WEBSITE_INBOUND', label: 'Website / Inbound', orderIndex: 0 },
      { key: 'REFERRAL', label: 'Referral / Introduction', orderIndex: 1 },
      { key: 'EVENT_CONFERENCE', label: 'Event / Conference', orderIndex: 2 },
      { key: 'COMMUNITY_FORUM', label: 'Community / Forum', orderIndex: 3 },
      { key: 'SOCIAL_MEDIA', label: 'Social Media', orderIndex: 4 },
      { key: 'DIRECT_OUTREACH', label: 'Direct Outreach', orderIndex: 5 },
      { key: 'PARTNER_REFERRAL', label: 'Partner Referral', orderIndex: 6 },
      { key: 'EXISTING_NETWORK', label: 'Existing Network', orderIndex: 7 },
      { key: 'MARKETPLACE', label: 'Marketplace / Directory', orderIndex: 8 },
      { key: 'OTHER', label: 'Other', orderIndex: 9 },
    ],
  },
  {
    key: 'NEXT_FOLLOW_UP',
    name: 'Next Follow Up',
    type: 'DATE',
    uiHint: 'DROPDOWN',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Next follow-up date',
  },
  {
    key: 'EVENT_LOCATION',
    name: 'Event Location',
    type: 'TEXT',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: { maxLength: 500 },
    description: 'Venue, city, or online location',
  },
  {
    key: 'EVENT_URL',
    name: 'Event Url',
    type: 'URL',
    uiHint: 'INPUT',
    isSystem: false,
    isEditable: true,
    settings: {},
    description: 'Event or registration URL',
  },
];

export async function seedCustomFields() {
  console.log('🌱 Seeding custom fields...');

  // NG-759-P8/P11 — retire legacy Fix Version key (idempotent).
  const legacyFix = await prisma.fieldDefinition.findUnique({ where: { key: 'FIX_VERSION' } });
  if (legacyFix) {
    const versionExists = await prisma.fieldDefinition.findUnique({ where: { key: 'VERSION' } });
    if (!versionExists) {
      await prisma.fieldDefinition.update({
        where: { key: 'FIX_VERSION' },
        data: {
          key: 'VERSION',
          name: 'Version',
          uiHint: 'TAGS' as any,
          settings: { catalogueSource: 'productVersion', catalogueField: true },
        },
      });
      console.log('  → Renamed FIX_VERSION → VERSION');
    } else {
      // Both keys exist: re-point scheme/screen/form/value rows to VERSION, then drop FIX_VERSION.
      const versionId = versionExists.id;
      const legacyId = legacyFix.id;
      await prisma.$transaction(async (tx) => {
        const schemeRows = await tx.fieldSchemeField.findMany({ where: { fieldId: legacyId } });
        for (const row of schemeRows) {
          const clash = await tx.fieldSchemeField.findUnique({
            where: { fieldSchemeId_fieldId: { fieldSchemeId: row.fieldSchemeId, fieldId: versionId } },
          });
          if (clash) await tx.fieldSchemeField.delete({ where: { id: row.id } });
          else await tx.fieldSchemeField.update({ where: { id: row.id }, data: { fieldId: versionId } });
        }
        const screenRows = await tx.screenField.findMany({ where: { fieldId: legacyId } });
        for (const row of screenRows) {
          const clash = await tx.screenField.findUnique({
            where: { screenId_fieldId: { screenId: row.screenId, fieldId: versionId } },
          });
          if (clash) await tx.screenField.delete({ where: { id: row.id } });
          else await tx.screenField.update({ where: { id: row.id }, data: { fieldId: versionId } });
        }
        const formRows = await tx.activityFormField.findMany({ where: { fieldId: legacyId } });
        for (const row of formRows) {
          const clash = await tx.activityFormField.findUnique({
            where: { formId_fieldId: { formId: row.formId, fieldId: versionId } },
          });
          if (clash) await tx.activityFormField.delete({ where: { id: row.id } });
          else await tx.activityFormField.update({ where: { id: row.id }, data: { fieldId: versionId } });
        }
        const valueRows = await tx.activityFieldValue.findMany({ where: { fieldId: legacyId } });
        for (const row of valueRows) {
          const clash = await tx.activityFieldValue.findUnique({
            where: { activityId_fieldId: { activityId: row.activityId, fieldId: versionId } },
          });
          if (clash) await tx.activityFieldValue.delete({ where: { id: row.id } });
          else await tx.activityFieldValue.update({ where: { id: row.id }, data: { fieldId: versionId } });
        }
        await tx.fieldOption.deleteMany({ where: { fieldId: legacyId } });
        await tx.fieldDefinition.delete({ where: { id: legacyId } });
      });
      console.log('  → Merged FIX_VERSION into VERSION and removed legacy key');
    }
  }

  for (const fieldDef of customFields) {
    // Check if field already exists
    const existing = await prisma.fieldDefinition.findUnique({
      where: { key: fieldDef.key },
    });

    if (existing) {
      if (
        fieldDef.key === 'PRODUCT' ||
        fieldDef.key === 'SERVICE' ||
        fieldDef.key === 'VERSION' ||
        fieldDef.key === 'COMPONENT'
      ) {
        await prisma.fieldDefinition.update({
          where: { key: fieldDef.key },
          data: {
            name: fieldDef.name,
            uiHint: fieldDef.uiHint as any,
            settings: fieldDef.settings,
          },
        });
        console.log(`  → Updated catalogue field: ${fieldDef.name}`);
      } else if (fieldDef.key === 'PRIORITY' && fieldDef.type === 'PRIORITY' && existing.type !== 'PRIORITY') {
        await prisma.fieldDefinition.update({
          where: { key: fieldDef.key },
          data: { type: 'PRIORITY' as any },
        });
        console.log(`  → Updated field type to PRIORITY: ${fieldDef.name}`);
      } else if (fieldDef.key === 'ENVIRONMENT') {
        await prisma.fieldDefinition.update({
          where: { key: fieldDef.key },
          data: { uiHint: 'COLOR_DROPDOWN' as any },
        });
        if (fieldDef.options?.length) {
          for (const option of fieldDef.options) {
            await prisma.fieldOption.updateMany({
              where: { fieldId: existing.id, key: option.key },
              data: {
                label: option.label,
                color: option.color || null,
                orderIndex: option.orderIndex,
              },
            });
          }
        }
        console.log(`  → Updated ENVIRONMENT field (COLOR_DROPDOWN + option colors)`);
      } else {
        console.log(`  → Field already exists: ${fieldDef.name}`);
      }
      continue;
    }

    // Create field
    const field = await prisma.fieldDefinition.create({
      data: {
        key: fieldDef.key,
        name: fieldDef.name,
        type: fieldDef.type as any,
        uiHint: fieldDef.uiHint as any,
        isSystem: fieldDef.isSystem,
        isEditable: fieldDef.isEditable,
        settings: fieldDef.settings,
      },
    });

    if (fieldDef.key === 'PRIORITY') {
      console.log(`  ✓ Created field: ${fieldDef.name} (options on PriorityScheme)`);
      continue;
    }

    // Create options if provided
    if (fieldDef.options && fieldDef.options.length > 0) {
      for (const option of fieldDef.options) {
        await prisma.fieldOption.create({
          data: {
            fieldId: field.id,
            key: option.key,
            label: option.label,
            color: option.color || null,
            orderIndex: option.orderIndex,
          },
        });
      }
      console.log(`  ✓ Created field: ${fieldDef.name} (${fieldDef.options.length} options)`);
    } else {
      console.log(`  ✓ Created field: ${fieldDef.name}`);
    }
  }

  console.log(`✅ Seeded ${customFields.length} custom fields`);
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  seedCustomFields()
    .then(() => {
      console.log('✅ Seed completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Seed failed:', error);
      process.exit(1);
    });
}
