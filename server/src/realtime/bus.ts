import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import type { ServerMessage } from '../../../shared/protocol.ts';
import type { Bus, Config } from '../types.ts';

type Listener = (matchId: string, msg: ServerMessage) => void;

/** `remote` is true when other instances share this bus, so messages can be lost on the way. */
export interface SharedBus extends Bus { readonly remote: boolean }

const CHANNEL = 'krikbuzz:live';

function createLocal() {
  const listeners: Listener[] = [];
  return {
    subscribe(fn: Listener) { listeners.push(fn); },
    deliver(matchId: string, msg: ServerMessage) {
      for (const fn of listeners) {
        try { fn(matchId, msg); } catch (err) { console.error('[bus] listener failed', err); }
      }
    },
  };
}

export async function createBus(config: Pick<Config, 'redisUrl'>): Promise<SharedBus> {
  const local = createLocal();
  if (!config.redisUrl) {
    return {
      remote: false,
      subscribe: local.subscribe,
      async publish(matchId, msg) { local.deliver(matchId, msg); },
      async close() {},
    };
  }

  // Own clients are served directly, never through Redis: that is faster, works while Redis is
  // down, and the sender id stops the echo from delivering the message a second time.
  const self = randomUUID();
  const options = {
    protocol: 2, maintNotifications: 'disabled', connectTimeout: 3000, socketTimeout: 5000,
    autoResubscribe: false, autoResendUnfulfilledCommands: false,
    retryStrategy: (times: number) => Math.min(100 * times, 2000),
  } as const;
  const pub = new Redis(config.redisUrl, { ...options, enableOfflineQueue: false });
  const sub = new Redis(config.redisUrl, { ...options });

  let closed = false;
  let pubDown = false;
  let subDown = false;
  let resubscribeTimer: NodeJS.Timeout | undefined;
  pub.on('error', (err: Error) => {
    if (!pubDown) console.error('[bus] redis pub unavailable, delivering locally:', err.message);
    pubDown = true;
  });
  sub.on('error', (err: Error) => {
    if (!subDown) console.error('[bus] redis sub unavailable, delivering locally:', err.message);
    subDown = true;
  });
  pub.on('ready', () => { if (pubDown) console.log('[bus] redis pub connected'); pubDown = false; });
  sub.on('message', (_channel: string, raw: string) => {
    let envelope: unknown;
    try { envelope = JSON.parse(raw); } catch { return; }
    if (!envelope || typeof envelope !== 'object') return;
    const { from, matchId, msg } = envelope as { from?: unknown; matchId?: unknown; msg?: unknown };
    if (typeof from !== 'string' || from === self || typeof matchId !== 'string' || !msg || typeof msg !== 'object') return;
    local.deliver(matchId, msg as ServerMessage);
  });
  const subscribed = new Promise<void>((resolve) => {
    const attemptSubscribe = (): void => {
      clearTimeout(resubscribeTimer);
      if (closed) return;
      sub.subscribe(CHANNEL).then(() => {
        if (subDown) console.log('[bus] redis sub connected');
        subDown = false;
        resolve();
      }, (err: Error) => {
        console.error('[bus] subscribe failed:', err.message);
        if (!closed && sub.status === 'ready') {
          resubscribeTimer = setTimeout(attemptSubscribe, 1000);
          resubscribeTimer.unref();
        }
      });
    };
    sub.on('ready', attemptSubscribe);
  });
  // The ping makes socketTimeout notice a connection that died silently.
  const ping = setInterval(() => {
    for (const client of [pub, sub]) if (client.status === 'ready') client.ping().catch(() => {});
  }, 10_000);
  ping.unref();

  // Boot goes on without Redis; both clients keep reconnecting in the background.
  let bootTimer: NodeJS.Timeout | undefined;
  await Promise.race([subscribed, new Promise<void>((resolve) => { bootTimer = setTimeout(resolve, 3000); })]);
  clearTimeout(bootTimer);

  return {
    remote: true,
    subscribe: local.subscribe,
    async publish(matchId, msg) {
      local.deliver(matchId, msg);
      if (pub.status !== 'ready') return;
      // Not awaited: a slow Redis must not hold up the ball loop.
      pub.publish(CHANNEL, JSON.stringify({ from: self, matchId, msg })).catch(() => {});
    },
    async close() {
      closed = true;
      clearInterval(ping);
      clearTimeout(resubscribeTimer);
      pub.disconnect();
      sub.disconnect();
    },
  };
}
