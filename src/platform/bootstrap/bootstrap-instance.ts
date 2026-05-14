import bcrypt from 'bcrypt';
import prisma from '../persistence/prisma.js';
import { seedActivityTypes } from '../seeding/seeds/activity-types.seed.js';
import { seedActivityStatuses } from '../seeding/seeds/activity-statuses.seed.js';
import { seedSystemFields } from '../seeding/seeds/system-fields.seed.js';
import { seedCustomFields } from '../seeding/seeds/custom-fields.seed.js';
import { seedFieldSchemes } from '../seeding/seeds/field-schemes.seed.js';
import { seedActivityFlows } from '../seeding/seeds/activity-flows.seed.js';
import { seedActivityTypeSchemes } from '../seeding/seeds/activity-type-schemes.seed.js';
import { seedActivityFlowSchemas } from '../seeding/seeds/activity-flow-schemas.seed.js';
import { seedScreens } from '../seeding/seeds/screens.seed.js';
import { seedScreenSchemes } from '../seeding/seeds/screen-schemes.seed.js';
import { seedPermissionsCatalog } from '../seeding/seeds/permissions-catalog.seed.js';
import { ensureDefaultMatricesForAllWorkspaces } from '../seeding/seeds/workspace-permission-matrix.seed.js';
import { ensureOnboardingDeskWorkspace } from './provision-onboarding-desk-workspace.js';

function generateRandom(length: number, charset: string): string {
  let result = '';
  for (let i = 0; i < length; i++) {
    result += charset.charAt(Math.floor(Math.random() * charset.length));
  }
  return result;
}

function generateAdminEmail(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const randomPart = generateRandom(8, chars);
  return `${randomPart}@nogira.local`;
}

function generatePassword(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$%&!+=';
  return generateRandom(12, chars);
}

export async function bootstrapInstance() {
  console.log('🔍 Checking instance initialization...');

  await seedPermissionsCatalog();
  await ensureDefaultMatricesForAllWorkspaces();

  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
  });

  if (settings) {
    console.log('✅ Instance already initialized');
    await ensureOnboardingDeskWorkspace();
    return;
  }

  console.log('🚀 First startup detected - initializing instance...\n');

  await prisma.instanceSettings.create({
    data: {
      id: 'INSTANCE',
      auditRetentionDays: null,
      passwordTokenTTLHours: 48,
      smtpEnabled: false,
    },
  });
  console.log('✅ Created InstanceSettings');

  const localDir = await prisma.directory.create({
    data: {
      name: 'Local',
      type: 'INTERNAL',
      isDefault: true,
      isActive: true,
    },
  });
  console.log('✅ Created default Local directory');

  const adminEmail = generateAdminEmail();
  const adminPassword = generatePassword();
  const hashedPassword = await bcrypt.hash(adminPassword, 10);

  const adminUser = await prisma.user.create({
    data: {
      email: adminEmail,
      password: hashedPassword,
      emailVerified: true,
      globalRole: 'SYSTEM_ADMIN',
    },
  });
  console.log('✅ Created SYSTEM_ADMIN user');

  await prisma.userDirectoryAccount.create({
    data: {
      userId: adminUser.id,
      directoryId: localDir.id,
      username: adminEmail,
      isActive: true,
    },
  });
  console.log('✅ Linked SYSTEM_ADMIN to Local directory');

  console.log('\n========================================');
  console.log('   NoGira Instance Initialized');
  console.log('========================================');
  console.log('SYSTEM ADMIN CREDENTIALS (save these!)');
  console.log(`Email:    ${adminEmail}`);
  console.log(`Password: ${adminPassword}`);
  console.log('========================================\n');
  console.log('⚠️  IMPORTANT: Save these credentials now!');
  console.log('   SMTP is disabled. Enable it in settings to send password reset emails.\n');

  await seedActivityTypes();
  await seedActivityStatuses();
  await seedSystemFields();
  await seedCustomFields();
  await seedFieldSchemes();
  await seedActivityFlows();
  await seedActivityTypeSchemes();
  await seedActivityFlowSchemas();
  await seedScreens();
  await seedScreenSchemes();

  await ensureOnboardingDeskWorkspace(adminUser.id);
}
