/** NG-508 — Prisma pool query params (parity with Ansible nogira_database_url_args_*). */

export type PrismaPoolUrlArgs = {
  connection_limit: number;
  pool_timeout?: number;
  application_name: string;
};

export function formatPrismaPoolQueryString(args: PrismaPoolUrlArgs): string {
  const poolTimeout = args.pool_timeout ?? 20;
  return `connection_limit=${args.connection_limit}&pool_timeout=${poolTimeout}&application_name=${encodeURIComponent(args.application_name)}`;
}

export function appendPrismaPoolParams(baseUrl: string, args: PrismaPoolUrlArgs): string {
  const base = baseUrl.split('?')[0] ?? baseUrl;
  return `${base}?${formatPrismaPoolQueryString(args)}`;
}
