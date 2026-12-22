import prisma from '../../persistence/prisma.js';

type ScreenDefinition = {
  name: string;
  description: string;
  fieldScheme: string;
  fields: string[];
  types: string[];
};

export async function seedScreens() {
  console.log('🌱 Seeding default screens...');

  // Define screens directly based on the YAML file
  const screensData: ScreenDefinition[] = [
    {
      name: "DEFAULT: Documentation Screen",
      description: "Writing and review details",
      fieldScheme: "DEFAULT: Documentation Field Scheme",
      fields: ["Summary (Required)", "Description", "Reporter (Required)", "Parent", "Assignee", "Priority (Required)", "Labels", "Due Date", "Start Date"],
      types: ["Document", "Sub-task", "Agent task"]
    },
    {
      name: "DEFAULT: Scrum Screen",
      description: "Optimised screen for software development stories and bugs",
      fieldScheme: "DEFAULT: Software Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Story Points",
        "Sprint",
        "Fix Version",
        "Priority (Required)",
        "Parent",
        "Assignee",
        "Reporter (Required)",
        "Labels",
        "Component",
        "Environment",
        "Acceptance Criteria",
        "Due Date",
        "Start Date"
      ],
      types: ["Story", "Task", "Bug"]
    },
    {
      name: "DEFAULT: Kanban Screen",
      description: "Lightweight screen for continuous flow tasks",
      fieldScheme: "DEFAULT: Software Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Priority (Required)",
        "Parent",
        "Assignee",
        "Reporter (Required)",
        "Labels",
        "Component",
        "Due Date"
      ],
      types: ["Task", "Bug"]
    },
    {
      name: "DEFAULT: Project Management Screen",
      description: "Comprehensive screen for project-level tracking and planning",
      fieldScheme: "DEFAULT: Project Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Owner (Required)",
        "Progress",
        "Budget",
        "Risk Level",
        "Dependencies",
        "Priority (Required)",
        "Start Date",
        "Due Date",
        "Resolution"
      ],
      types: ["Project", "Deliverable", "Phase"]
    },
    {
      name: "DEFAULT: Portfolio Screen",
      description: "Three-level screen for portfolio and program management",
      fieldScheme: "DEFAULT: Complete Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Owner (Required)",
        "Progress",
        "Budget",
        "Risk Level",
        "Dependencies",
        "Priority (Required)",
        "Start Date",
        "Due Date",
        "Resolution"
      ],
      types: ["Theme", "Epic", "Initiative"]
    },
    {
      name: "DEFAULT: Service Desk Screen",
      description: "Screen for customer support and incident management",
      fieldScheme: "DEFAULT: Service Desk Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Reporter (Required)",
        "Parent",
        "Assignee",
        "Request Type",
        "Impact",
        "Urgency",
        "Affected Service",
        "Customer",
        "Root Cause",
        "SLA Target",
        "Priority (Required)",
        "Labels",
        "Due Date"
      ],
      types: ["Incident", "Problem", "Request", "Change"]
    },
    {
      name: "DEFAULT: Program Screen",
      description: "Simplified screen for managing features at program level",
      fieldScheme: "DEFAULT: Program Type Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Owner (Required)",
        "Progress",
        "Dependencies",
        "Risk Level",
        "Priority (Required)",
        "Start Date",
        "Due Date"
      ],
      types: ["Feature"]
    },
    {
      name: "DEFAULT: Generic Screen",
      description: "Minimal screen for simple task management and generic use",
      fieldScheme: "DEFAULT: Minimal Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Reporter (Required)",
        "Parent",
        "Assignee",
        "Priority (Required)",
        "Labels",
        "Due Date",
        "Start Date",
      ],
      types: ["Task", "Sub-task"]
    },
    {
      name: "DEFAULT: Software Generic Screen",
      description: "Generic screen for software-related features and sub-tasks",
      fieldScheme: "DEFAULT: Software Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Reporter (Required)",
        "Parent",
        "Assignee (Required)",
        "Priority (Required)",
        "Labels",
        "Component",
        "Environment",
        "Fix Version",
        "Story Points",
        "Sprint",
        "Acceptance Criteria",
        "Due Date",
        "Start Date"
      ],
      types: ["Feature", "Sub-task"]
    },
    {
      name: "DEFAULT: Development Generic Screen",
      description: "Simplified screen for development sub-tasks and internal work items",
      fieldScheme: "DEFAULT: Software Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Parent",
        "Assignee (Required)",
        "Reporter",
        "Priority (Required)",
        "Labels",
        "Component",
        "Environment",
        "Due Date",
        "Start Date"
      ],
      types: ["Sub-task"]
    },
    // NG-775
    {
      name: "DEFAULT: Ops General Screen",
      description: "General screen for operations tasks and requests",
      fieldScheme: "DEFAULT: Ops Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Due Date",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Task", "Request", "Sub-task"]
    },
    {
      name: "DEFAULT: Ops Incident Screen",
      description: "Incident and problem screen with severity and business impact",
      fieldScheme: "DEFAULT: Ops Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Due Date",
        "Labels",
        "Product",
        "Service",
        "Component",
        "Severity",
        "Business Impact"
      ],
      types: ["Incident", "Problem"]
    },
    {
      name: "DEFAULT: BizDev Partner Screen",
      description: "Partner screen with partner type, organization and follow-up",
      fieldScheme: "DEFAULT: BizDev Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Partner Type (Required)",
        "Organization",
        "Primary Contact",
        "Source",
        "Next Follow Up",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Partner"]
    },
    {
      name: "DEFAULT: BizDev Opportunity Screen",
      description: "Opportunity screen with organization and follow-up",
      fieldScheme: "DEFAULT: BizDev Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Organization",
        "Primary Contact",
        "Source",
        "Next Follow Up",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Opportunity"]
    },
    {
      name: "DEFAULT: BizDev General Screen",
      description: "General task screen for business development",
      fieldScheme: "DEFAULT: BizDev Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Due Date",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Task", "Sub-task"]
    },
    {
      name: "DEFAULT: Marketing Campaign Screen",
      description: "Campaign and content screen with planning dates",
      fieldScheme: "DEFAULT: Marketing Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Start Date",
        "Due Date",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Campaign", "Content"]
    },
    {
      name: "DEFAULT: Marketing Event Screen",
      description: "Event and conference screen with location and URL",
      fieldScheme: "DEFAULT: Marketing Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Start Date",
        "Due Date",
        "Event Location",
        "Event Url",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Event"]
    },
    {
      name: "DEFAULT: Marketing General Screen",
      description: "General task screen for marketing & community",
      fieldScheme: "DEFAULT: Marketing Field Scheme",
      fields: [
        "Summary (Required)",
        "Description",
        "Assignee",
        "Reporter (Required)",
        "Parent",
        "Priority (Required)",
        "Due Date",
        "Labels",
        "Product",
        "Service",
        "Component"
      ],
      types: ["Task", "Sub-task"]
    }
  ];

  for (const screenDef of screensData) {
    // Upsert screen (independent of field schemes)
    const screen = await prisma.screen.upsert({
      where: { name: screenDef.name },
      create: {
        name: screenDef.name,
        description: screenDef.description,
        screenType: 'STANDARD',
        isDefault: true,
      },
      update: {}, // Don't update if already exists
    });

    console.log(`  ✓ Created/verified screen: ${screenDef.name}`);

    // Process screen fields
    await processScreenFields(screen.id, screenDef.fields, screenDef.name);

    console.log(`  → Screen "${screenDef.name}" ready for ${screenDef.types.join(', ')} types`);
  }

  console.log('✅ Screens seeded');
}


async function processScreenFields(screenId: string, fields: string[], screenName: string) {
  let addedCount = 0;
  let skippedCount = 0;

  for (let i = 0; i < fields.length; i++) {
    const fieldSpec = fields[i];
    
    // Parse field name and required status
    const isRequired = fieldSpec.includes('(Required)');
    const fieldName = fieldSpec.replace(' (Required)', '').trim();
    
    // Convert to uppercase key (standardize)
    const fieldKey = fieldName.toUpperCase().replace(/\s+/g, '_');

    // Find field definition by key
    const field = await prisma.fieldDefinition.findUnique({
      where: { key: fieldKey },
    });

    if (!field) {
      console.warn(`  ⚠️  Field "${fieldKey}" not found for screen "${screenName}", skipping`);
      skippedCount++;
      continue;
    }

    // Check if screen field already exists
    const existingScreenField = await prisma.screenField.findUnique({
      where: {
        screenId_fieldId: {
          screenId: screenId,
          fieldId: field.id,
        },
      },
    });

    if (!existingScreenField) {
      // Create screen field
      await prisma.screenField.create({
        data: {
          screenId: screenId,
          fieldId: field.id,
          orderIndex: i,
          required: isRequired,
          isLocked: false, // Not locked for custom screens
        },
      });
      addedCount++;
    }
  }

  console.log(`    → Added ${addedCount} fields, skipped ${skippedCount} missing fields`);
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  seedScreens()
    .catch((error) => {
      console.error('Screen seeding error:', error);
      process.exit(1);
    })
    .finally(() => {
      prisma.$disconnect();
    });
}
