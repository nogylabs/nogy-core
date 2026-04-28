import bcrypt from 'bcrypt';
import prisma from '../persistence/prisma.js';
import { seedActivityTypes } from '../../seed-activity-types.js';
import { seedActivityStatuses } from '../../seed-activity-statuses.js';
import { seedSystemFields } from '../../seed-system-fields.js';
import { seedCustomFields } from '../../seed-custom-fields.js';
import { seedFieldSchemes } from '../../seed-field-schemes.js';
import { seedActivityFlows } from '../../seed-activity-flows.js';
import { seedActivityTypeSchemes } from '../../seed-activity-type-schemes.js';
import { seedActivityFlowSchemas } from '../../seed-activity-flow-schemas.js';
import { seedScreens } from '../../seed-screens.js';
import { seedScreenSchemes } from '../../seed-screen-schemes.js';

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

  const settings = await prisma.instanceSettings.findUnique({
    where: { id: 'INSTANCE' },
  });

  if (settings) {
    console.log('✅ Instance already initialized');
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
}
