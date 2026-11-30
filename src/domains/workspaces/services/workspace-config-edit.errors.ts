export class ConfigurationSaveConflictError extends Error {
  readonly statusCode = 409 as const;

  constructor(message = 'Configuration was updated elsewhere. Reload and try again.') {
    super(message);
    this.name = 'ConfigurationSaveConflictError';
  }
}

export class ProtectedConfigurationError extends Error {
  readonly statusCode = 403 as const;
  readonly code = 'PROTECTED_RESOURCE' as const;

  constructor(
    message = 'This configuration is a system-managed default and cannot be edited manually.',
  ) {
    super(message);
    this.name = 'ProtectedConfigurationError';
  }
}