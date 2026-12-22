import prisma from '../../persistence/prisma.js';

/** Bumped when the shipped default catalog changes (v0.13.2 = 32; NG-775 +PARTNER = 33). */
export const ACTIVITY_TYPES_CATALOG_VERSION = 4;

type ActivityTypeSeed = {
  key: string;
  name: string;
  description: string;
  icon: string;
  color: string;
};

/**
 * Descriptions that were shipped before the v0.13.2 wording refresh.
 * Used to detect customer overrides (skip update when current ≠ previous).
 */
const PREVIOUS_SHIPPED_DESCRIPTIONS: Record<string, string> = {
  THEME: 'Strategic theme for portfolio planning',
  EPIC: 'Large body of work',
  INITIATIVE: 'Strategic initiative',
  FEATURE: 'Product feature',
  STORY: 'User story',
  TASK: 'Generic task',
  BUG: 'Software bug',
  SUB_TASK: 'Subtask of another item',
  AGENT_TASK: 'Work performed by a MOBA agent worker',
  INCIDENT: 'Service incident',
  PROBLEM: 'Root cause problem',
  REQUEST: 'Service request',
  CHANGE: 'Change request',
  PROJECT: 'Project container',
  DELIVERABLE: 'Project deliverable',
  ACTION: 'Action item',
  RISK: 'Project risk',
  PHASE: 'Project phase',
};

const defaultActivityTypes: ActivityTypeSeed[] = [
  // Portfolio types
  {
    key: 'THEME',
    name: 'Theme',
    description: 'Broad strategic focus grouping related initiatives and investments.',
    icon: 'Target',
    color: '#F97316',
  },
  {
    key: 'EPIC',
    name: 'Epic',
    description: 'Large outcome-oriented body of work decomposed into smaller activities.',
    icon: 'Zap',
    color: '#A855F7',
  },
  {
    key: 'INITIATIVE',
    name: 'Initiative',
    description: 'Strategic effort coordinating multiple outcomes, projects or workstreams.',
    icon: 'Flag',
    color: '#EAB308',
  },

  // Program types
  {
    key: 'FEATURE',
    name: 'Feature',
    description: 'Product capability or enhancement delivering identifiable user or business value.',
    icon: 'Sparkles',
    color: '#3B82F6',
  },

  // Development types
  {
    key: 'STORY',
    name: 'Story',
    description: 'User-centered requirement expressing value and testable acceptance criteria.',
    icon: 'BookOpen',
    color: '#10B981',
  },
  {
    key: 'TASK',
    name: 'Task',
    description: 'General-purpose unit of work with an owner and completion outcome.',
    icon: 'CheckSquare',
    color: '#6366F1',
  },
  {
    key: 'BUG',
    name: 'Bug',
    description: 'Verified or suspected software defect requiring investigation, correction and validation.',
    icon: 'Bug',
    color: '#EF4444',
  },
  {
    key: 'DOCUMENT',
    name: 'Document',
    description: 'Plan, write and review documentation',
    icon: 'FileText',
    color: '#2563eb',
  },
  {
    key: 'SUB_TASK',
    name: 'Sub-task',
    description: 'Small unit of work completed within a parent activity.',
    icon: 'ListTree',
    color: '#6B7280',
  },
  {
    key: 'AGENT_TASK',
    name: 'Agent Task',
    description: 'Work assigned to a MOBA agent worker, with execution and review traceability.',
    icon: 'CheckCircle',
    color: '#000000',
  },

  // Service Desk types
  {
    key: 'INCIDENT',
    name: 'Incident',
    description: 'Unplanned service disruption or degradation requiring restoration and follow-up.',
    icon: 'AlertTriangle',
    color: '#EF4444',
  },
  {
    key: 'PROBLEM',
    name: 'Problem',
    description: 'Underlying cause of one or more incidents requiring diagnosis and prevention.',
    icon: 'AlertCircle',
    color: '#F97316',
  },
  {
    key: 'REQUEST',
    name: 'Request',
    description: 'General request for service, information, access or assistance requiring fulfillment.',
    icon: 'Mail',
    color: '#3B82F6',
  },
  {
    key: 'CHANGE',
    name: 'Change',
    description:
      'Proposed modification to a service, system or controlled configuration requiring assessment and authorization.',
    icon: 'GitBranch',
    color: '#8B5CF6',
  },

  // Project & Planning types
  {
    key: 'PROJECT',
    name: 'Project',
    description: 'Coordinated endeavor with defined scope, ownership, objectives and completion criteria.',
    icon: 'Flag',
    color: '#111827',
  },
  {
    key: 'DELIVERABLE',
    name: 'Deliverable',
    description: 'Tangible output committed by a project or initiative, tracked through acceptance.',
    icon: 'Package',
    color: '#111827',
  },
  {
    key: 'ACTION',
    name: 'Action',
    description: 'Discrete follow-up or commitment with an accountable owner and completion outcome.',
    icon: 'BookmarkCheck',
    color: '#3B82F6',
  },
  {
    key: 'RISK',
    name: 'Risk',
    description: 'Uncertain event or condition assessed for likelihood, impact and mitigation.',
    icon: 'OctagonAlert',
    color: '#F97316',
  },
  {
    key: 'PHASE',
    name: 'Phase',
    description: 'Defined stage of a project with entry, exit and completion criteria.',
    icon: 'MapPinCheckInside',
    color: '#1E3A8A',
  },

  // v0.13.2 cross-functional additions
  {
    key: 'SPIKE',
    name: 'Spike',
    description: 'Time-boxed investigation to validate feasibility or reduce uncertainty.',
    icon: 'FlaskConical',
    color: '#8B5CF6',
  },
  {
    key: 'REQUIREMENT',
    name: 'Requirement',
    description: 'Business or technical requirement tracked through definition, review and acceptance.',
    icon: 'ClipboardList',
    color: '#2563EB',
  },
  {
    key: 'TEST_CASE',
    name: 'Test Case',
    description: 'Defined test scenario with expected results and validation criteria.',
    icon: 'ListChecks',
    color: '#16A34A',
  },
  {
    key: 'RELEASE',
    name: 'Release',
    description: 'Coordinated product release from preparation through deployment and verification.',
    icon: 'PackageCheck',
    color: '#0891B2',
  },
  {
    key: 'ONBOARDING',
    name: 'Onboarding',
    description:
      'Structured onboarding of employees, customers, partners or other participants, according to workspace context.',
    icon: 'UserRoundPlus',
    color: '#10B981',
  },
  {
    key: 'OFFBOARDING',
    name: 'Offboarding',
    description: 'Structured departure or disengagement process involving handover and closure.',
    icon: 'UserRoundMinus',
    color: '#F97316',
  },
  {
    key: 'CAMPAIGN',
    name: 'Campaign',
    description: 'Coordinated campaign involving planning, execution and performance measurement.',
    icon: 'Megaphone',
    color: '#EC4899',
  },
  {
    key: 'EVENT',
    name: 'Event',
    description: 'Planned event involving preparation, coordination, execution and follow-up.',
    icon: 'CalendarDays',
    color: '#A855F7',
  },
  {
    key: 'CONTENT',
    name: 'Content',
    description: 'Content production from drafting through review, approval and publication.',
    icon: 'FilePenLine',
    color: '#EAB308',
  },
  {
    key: 'FUNDRAISING',
    name: 'Fundraising',
    description: 'Fundraising initiative tracking targets, investor engagement, due diligence and closing.',
    icon: 'HandCoins',
    color: '#0D9488',
  },
  {
    key: 'OPPORTUNITY',
    name: 'Opportunity',
    description:
      'Potential business opportunity tracked through qualification, engagement, negotiation and outcome.',
    icon: 'Handshake',
    color: '#6366F1',
  },
  {
    key: 'PARTNER',
    name: 'Partner',
    description:
      'Partner, investor, customer/prospect, or collaborator relationship tracked with partner type, contact and follow-up.',
    icon: 'Users',
    color: '#0D9488',
  },
  {
    key: 'ESCALATION',
    name: 'Escalation',
    description: 'Issue requiring elevated attention, coordinated intervention and resolution.',
    icon: 'Siren',
    color: '#DC2626',
  },
  {
    key: 'SUPPORT_TICKET',
    name: 'Support Ticket',
    description: 'Support case requiring triage, investigation, communication and resolution.',
    icon: 'Ticket',
    color: '#0284C7',
  },
  {
    key: 'FEEDBACK',
    name: 'Feedback',
    description: 'Feedback requiring collection, evaluation, prioritization and disposition.',
    icon: 'MessageSquare',
    color: '#F59E0B',
  },
];

function shouldRefreshDescription(key: string, current: string | null | undefined): boolean {
  if (current == null || current.trim() === '') return true;
  const previous = PREVIOUS_SHIPPED_DESCRIPTIONS[key];
  if (previous == null) return false;
  return current === previous;
}

export async function seedActivityTypes() {
  console.log(
    `🌱 Seeding default activity types (catalog v${ACTIVITY_TYPES_CATALOG_VERSION}, ${defaultActivityTypes.length} keys)...`,
  );

  let inserted = 0;
  let descriptionUpdated = 0;
  let descriptionSkipped = 0;
  let verified = 0;

  for (const typeData of defaultActivityTypes) {
    const existing = await prisma.activityType.findUnique({ where: { key: typeData.key } });

    if (!existing) {
      await prisma.activityType.create({ data: typeData });
      inserted += 1;
      console.log(`  ✓ Inserted activity type: ${typeData.name} (${typeData.key})`);
      continue;
    }

    verified += 1;

    if (shouldRefreshDescription(typeData.key, existing.description)) {
      if (existing.description !== typeData.description) {
        await prisma.activityType.update({
          where: { key: typeData.key },
          data: { description: typeData.description },
        });
        descriptionUpdated += 1;
        console.log(`  ✓ Refreshed description: ${typeData.name} (${typeData.key})`);
      } else {
        descriptionSkipped += 1;
      }
    } else {
      descriptionSkipped += 1;
      console.log(
        `  · Preserved customized description: ${typeData.name} (${typeData.key})`,
      );
    }
  }

  console.log(
    `✅ Activity types seeded — inserted=${inserted} verified=${verified} descriptionUpdated=${descriptionUpdated} descriptionSkipped=${descriptionSkipped}`,
  );
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  seedActivityTypes()
    .then(() => {
      console.log('✅ Seed completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Seed failed:', error);
      process.exit(1);
    });
}
