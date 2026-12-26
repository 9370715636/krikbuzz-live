import { Router } from 'express';
import { HttpError } from '../errors.ts';
import { requireAuth } from '../services/middleware.ts';
import type { RouteFactory } from '../types.ts';

const PUSH_LIMIT = 20;
const PUSH_WINDOW_MS = 60_000;

export const pushRoutes: RouteFactory = ({ auth, push, limiter }) => {
  const router = Router();
  const limit = async (userId: string): Promise<void> => {
    const rate = await limiter.hit(`push:${userId}`, PUSH_LIMIT, PUSH_WINDOW_MS);
    if (rate.ok) return;
    const seconds = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
    throw new HttpError(429, 'rate_limited', `Too many alert changes. Try again in ${seconds}s.`, { 'Retry-After': String(seconds) });
  };

  router.get('/push/key', (_req, res) => {
    res.json({ publicKey: push.publicKey });
  });

  router.post('/matches/:id/push', requireAuth(auth), async (req, res) => {
    await limit(req.user!.id);
    await push.subscribe(String(req.params.id), req.user!.id, req.body?.subscription);
    res.status(201).json({ ok: true });
  });

  router.delete('/matches/:id/push', requireAuth(auth), async (req, res) => {
    await limit(req.user!.id);
    await push.unsubscribe(req.body?.endpoint, { userId: req.user!.id, matchId: String(req.params.id) });
    res.json({ ok: true });
  });

  return router;
};
