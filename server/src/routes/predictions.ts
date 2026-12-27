import { Router } from 'express';
import { HttpError } from '../errors.ts';
import { clientKey } from '../services/client-ip.ts';
import { requireAuth } from '../services/middleware.ts';
import type { RouteFactory } from '../types.ts';

const LEADERBOARD_READS_PER_MIN = 300;
const MINUTE = 60_000;

export const predictionsRoutes: RouteFactory = ({ auth, predictions, limiter }) => {
  const router = Router();

  router.post('/matches/:id/predictions', requireAuth(auth), async (req, res) => {
    res.status(201).json({ prediction: await predictions.create(String(req.params.id), req.user!.id, req.body) });
  });

  router.get('/matches/:id/predictions/me', requireAuth(auth), async (req, res) => {
    const id = String(req.params.id);
    const [mine, window] = await Promise.all([predictions.mine(id, req.user!.id), predictions.window(id)]);
    res.json({ predictions: mine, window });
  });

  router.get('/matches/:id/leaderboard', async (req, res) => {
    const rate = await limiter.hit(`lb:${clientKey(req)}`, LEADERBOARD_READS_PER_MIN, MINUTE);
    if (!rate.ok) {
      const seconds = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
      throw new HttpError(429, 'rate_limited', `Too many requests. Try again in ${seconds}s.`, { 'Retry-After': String(seconds) });
    }
    const limit = req.query.limit === undefined ? undefined : Number(req.query.limit);
    res.json({ leaderboard: await predictions.leaderboard(String(req.params.id), limit) });
  });

  return router;
};
