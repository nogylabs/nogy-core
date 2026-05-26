import { getOrCreateSystemPriorityScheme } from '../../../domains/priorities/priority-scheme.service.js';

export async function seedPriorityScheme() {
  console.log('🌱 Seeding priority scheme...');
  await getOrCreateSystemPriorityScheme();
  console.log('✅ Priority scheme ready');
}
