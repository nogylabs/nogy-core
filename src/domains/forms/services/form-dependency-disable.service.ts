import prisma from '../../../platform/persistence/prisma.js';

export async function disablePublishedForm(code: string, reason: string): Promise<void> {
  await prisma.activityForm.updateMany({
    where: { code, status: 'PUBLISHED' },
    data: { status: 'DISABLED', disabledReason: reason },
  });
}
