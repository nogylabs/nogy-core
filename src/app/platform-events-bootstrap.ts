import { registerPlatformEventSubscriber } from '../platform/events/platform-event.service.js';
import { onChallengePlatformEvent } from '../domains/challenge/consumers/challenge-platform-event.consumer.js';

let registered = false;

/** Wire NG-700 consumer without importing challenge into platform-event.service.ts */
export function bootstrapPlatformEventSubscribers(): void {
  if (registered) return;
  registered = true;
  registerPlatformEventSubscriber(onChallengePlatformEvent);
}
