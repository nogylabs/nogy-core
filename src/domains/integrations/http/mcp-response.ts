export type McpErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'ATTACHMENT_REFERENCED'
  | 'INTERNAL_ERROR';

export type McpResponse<T> =
  | { success: true; data: T }
  | { success: false; error: { code: McpErrorCode; message: string; details?: unknown } };

export function mcpOk<T>(data: T): McpResponse<T> {
  return { success: true, data };
}

export function mcpErr(code: McpErrorCode, message: string, details?: unknown): McpResponse<never> {
  return { success: false, error: details === undefined ? { code, message } : { code, message, details } };
}

export function httpStatusToMcpCode(status: number): McpErrorCode {
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 422) return 'VALIDATION_ERROR';
  return 'INTERNAL_ERROR';
}

