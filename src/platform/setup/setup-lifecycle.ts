export type SetupLifecycleState =
  | 'UNCONFIGURED'
  | 'DB_REQUIRED'
  | 'DB_INVALID'
  | 'BOOTSTRAPPING'
  | 'ADMIN_REQUIRED'
  | 'INITIALIZED'
  | 'UPGRADE_REQUIRED'
  | 'RECOVERY_MODE';

export type SetupBootstrapPhase =
  | 'building_system'
  | 'creating_default_values'
  | 'creating_templates'
  | 'creating_schemes'
  | 'creating_onboarding_tasks';

export const SETUP_BOOTSTRAP_PHASE_LABELS: Record<SetupBootstrapPhase, string> = {
  building_system: 'Building system',
  creating_default_values: 'Creating default values',
  creating_templates: 'Creating templates',
  creating_schemes: 'Creating schemes',
  creating_onboarding_tasks: 'Creating onboarding tasks',
};

export type SetupStatusPayload = {
  state: SetupLifecycleState;
  setupCompleted: boolean;
  databaseConfigured: boolean;
  bootstrapPhase: SetupBootstrapPhase | null;
  message: string | null;
  loginEnabled: boolean;
};
