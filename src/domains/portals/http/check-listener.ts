import { deliverUpdates } from '../core/delivery.js';
import { wakeClocks } from '../core/service-clock.js';
import express from 'express';
import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { deliverSignIns } from '../core/identity.js';
import { complete, claim } from '../core/checks.js';
import { RegistryError } from '../core/validation.js';

// The socket directory is a private volume. Only core and its worker receive the mount.
export function startCheckListener() {
  const socket = process.env.PORTAL_CHECK_SOCKET;
  if (!socket) return;
  if (lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(socket);
  const app = express();
  app.use(express.json({ limit: '2kb' }));
  app.post('/internal/portal-mail', (_req,res,next)=>{
    Promise.all([deliverSignIns(),wakeClocks(),deliverUpdates()]).then(()=>res.sendStatus(204)).catch(next);
  });
  app.post('/internal/portal-checks/claim', (_req, res, next) => {
    claim().then(jobs => res.json({ jobs })).catch(next);
  });
  app.post('/internal/portal-checks/:id/result', (req, res, next) => {
    if (typeof req.body?.leaseToken !== 'string') { res.sendStatus(400); return; }
    complete(req.params.id, req.body.leaseToken, req.body.result).then(() => res.sendStatus(204)).catch(next);
  });
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(err instanceof RegistryError ? err.status : 503);
  });
  app.listen(socket, () => chmodSync(socket, 0o600));
}
