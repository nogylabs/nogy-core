/** Thrown when assertCan denies access (NG-044 Critical 2). */
export class WorkspaceAuthzError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 403 | 404 = 403
  ) {
    super(message);
    this.name = 'WorkspaceAuthzError';
  }
}
