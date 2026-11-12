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
  | 'seeding_starter_catalogue'
  | 'creating_onboarding_tasks'
  | 'final_validation';

export const SETUP_BOOTSTRAP_PHASE_ORDER: SetupBootstrapPhase[] = [
  'building_system',
  'creating_default_values',
  'creating_templates',
  'creating_schemes',
  'seeding_starter_catalogue',
  'creating_onboarding_tasks',
  'final_validation',
];

export const SETUP_BOOTSTRAP_PHASE_LABELS: Record<SetupBootstrapPhase, string> = {
  building_system: 'Building system',
  creating_default_values: 'Creating default values',
  creating_templates: 'Creating templates',
  creating_schemes: 'Creating schemes',
  seeding_starter_catalogue: 'Seeding starter catalogue',
  creating_onboarding_tasks: 'Creating onboarding tasks',
  final_validation: 'Final validation',
};

export type SetupOperationStatus = 'pending' | 'running' | 'done' | 'failed';

export type SetupOperation = {
  id: SetupBootstrapPhase;
  label: string;
  status: SetupOperationStatus;
};

export type SetupStatusPayload = {
  state: SetupLifecycleState;
  setupCompleted: boolean;
  databaseConfigured: boolean;
  bootstrapPhase: SetupBootstrapPhase | null;
  message: string | null;
  loginEnabled: boolean;
  /** Public coarse flag — installation work in progress on Core. */
  setupInProgress?: boolean;
  /** True when instance finished first-run (DB row or durable on-disk marker). */
  instanceInitialized?: boolean;
  /** Standard availability error number for UI (e.g. "503"). */
  errorCode?: string | null;
  /** Authorised clients only — detailed progress rows. */
  operations?: SetupOperation[];
};

/** HTTP-style service unavailable code shown on branded outage screens. */
export const SETUP_UNAVAILABLE_ERROR_CODE = '503';
