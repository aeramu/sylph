import type express from 'express';
import { pushService } from '../../platform/events/pushService.ts';

export function registerPushRoutes(router: express.Router) {
  router.get('/api/push/key', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ publicKey: pushService.publicKey() });
  });
  router.post('/api/push/subscription', (req, res) => {
    if (!req.is('application/json') || !pushService.subscribe(req.body)) return res.sendStatus(400);
    res.sendStatus(204);
  });
  router.delete('/api/push/subscription', (req, res) => {
    if (typeof req.body?.endpoint !== 'string') return res.sendStatus(400);
    pushService.remove(req.body.endpoint);
    res.sendStatus(204);
  });
}
