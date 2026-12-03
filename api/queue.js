import { Redis } from '@upstash/redis';
import { GRACE_PERIOD, nextCustomer } from '../logic.js';

const redis = Redis.fromEnv();
const QUEUE_KEY = 'queueflow:state:v1';

function createInitialState() {
  const now = Date.now();
  return {
    counter: 3,
    version: 1,
    q: [
      {
        token: 'Q001',
        name: 'Demo Guest 01',
        type: 'walkin',
        scheduled: null,
        arrival: now - 12 * 60000,
        status: 'waiting',
      },
      {
        token: 'Q002',
        name: 'Demo Guest 02',
        type: 'appointment',
        scheduled: now - 2 * 60000,
        arrival: now - 8 * 60000,
        status: 'waiting',
      },
      {
        token: 'Q003',
        name: 'Demo Guest 03',
        type: 'appointment',
        scheduled: now + 25 * 60000,
        arrival: null,
        status: 'scheduled',
      },
    ],
  };
}

async function loadState() {
  const stored = await redis.get(QUEUE_KEY);
  if (stored && Array.isArray(stored.q)) {
    return {
      counter: Number.isFinite(stored.counter) ? stored.counter : 0,
      version: Number.isFinite(stored.version) ? stored.version : 1,
      q: stored.q,
    };
  }
  const initial = createInitialState();
  await redis.set(QUEUE_KEY, initial);
  return initial;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  try {
    if (req.method === 'GET') {
      const state = await loadState();
      return res.status(200).json(state);
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const { action, expectedVersion } = body;

    const state = await loadState();

    // Optimistic concurrency check to prevent simultaneous overwrites
    if (
      action !== 'reset' &&
      Number.isFinite(expectedVersion) &&
      expectedVersion !== state.version
    ) {
      return res.status(409).json({
        error: 'Queue state changed on another device.',
        ...state,
      });
    }

    const now = Date.now();
    let extra = {};

    switch (action) {
      case 'add': {
        const c = body.customer || {};
        const name = String(c.name || '').trim().slice(0, 60);
        const type = c.type === 'appointment' ? 'appointment' : 'walkin';
        const scheduled = type === 'appointment' ? Number(c.scheduled) : null;

        if (!name || (type === 'appointment' && !Number.isFinite(scheduled))) {
          return res.status(400).json({ error: 'Valid name and scheduled time required.' });
        }

        const nextCounter = state.counter + 1;
        const token = 'Q' + String(nextCounter).padStart(3, '0');
        const status = type === 'appointment' ? 'scheduled' : 'waiting';

        state.counter = nextCounter;
        state.q.push({
          token,
          name,
          type,
          scheduled,
          arrival: type === 'walkin' ? now : null,
          status,
        });
        extra.token = token;
        break;
      }

      case 'checkin': {
        const token = String(body.token || '').trim().toUpperCase();
        const item = state.q.find((x) => x.token === token);
        if (!item || item.status !== 'scheduled') {
          return res.status(400).json({ error: 'Scheduled appointment not found.' });
        }
        item.status = 'waiting';
        item.arrival = Number.isFinite(body.arrival) ? body.arrival : now;
        break;
      }

      case 'call': {
        if (state.q.some((x) => x.status === 'serving')) {
          return res.status(400).json({ error: 'Finish current service before calling next.' });
        }
        const next = nextCustomer(state.q, now);
        if (!next) {
          return res.status(400).json({ error: 'No eligible customer waiting.' });
        }
        next.status = 'serving';
        next.started = Number.isFinite(body.started) ? body.started : now;
        extra.calledToken = next.token;
        break;
      }

      case 'complete': {
        const token = String(body.token || '').trim().toUpperCase();
        const active = token
          ? state.q.find((x) => x.token === token && x.status === 'serving')
          : state.q.find((x) => x.status === 'serving');

        if (!active) {
          return res.status(400).json({ error: 'No active customer in service.' });
        }
        active.status = 'done';
        active.completedAt = Number.isFinite(body.completedAt) ? body.completedAt : now;
        break;
      }

      case 'skip': {
        const token = String(body.token || '').trim().toUpperCase();
        const item = state.q.find((x) => x.token === token);
        if (!item || item.status !== 'scheduled') {
          return res.status(400).json({ error: 'Scheduled appointment not found.' });
        }
        if (Number.isFinite(item.scheduled) && now - item.scheduled < GRACE_PERIOD) {
          return res.status(400).json({ error: 'Cannot skip before 10-minute grace period expires.' });
        }
        item.status = 'skipped';
        item.skippedAt = now;
        break;
      }

      case 'reset': {
        const fresh = createInitialState();
        fresh.version = state.version + 1;
        await redis.set(QUEUE_KEY, fresh);
        return res.status(200).json(fresh);
      }

      default:
        return res.status(400).json({ error: 'Unknown action.' });
    }

    state.version += 1;
    await redis.set(QUEUE_KEY, state);

    return res.status(200).json({ ...state, ...extra });
  } catch (err) {
    console.error('API /api/queue error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}