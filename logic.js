export const SERVICE = 15 * 60 * 1000;
export const GRACE_PERIOD = 10 * 60 * 1000;
export const MAX_WALKIN_WAIT = 45 * 60 * 1000;

const waiting = (q) => q.filter((x) => x.status === 'waiting');
const byArrival = (a, b) => a.arrival - b.arrival || a.token.localeCompare(b.token);

export function getServiceDuration(q) {
  const completed = q.filter(
    (x) =>
      x.status === 'done' &&
      Number.isFinite(x.started) &&
      Number.isFinite(x.completedAt) &&
      x.completedAt > x.started
  );

  if (completed.length < 3) {
    return SERVICE;
  }

  const total = completed.reduce((sum, x) => sum + (x.completedAt - x.started), 0);
  return total / completed.length;
}

export function nextCustomer(q, now) {
  const w = waiting(q);

  const overdueWalkins = w
    .filter((x) => x.type === 'walkin' && now - x.arrival >= MAX_WALKIN_WAIT)
    .sort(byArrival);
  if (overdueWalkins.length) {
    return overdueWalkins[0];
  }

  const dueAppointments = w
    .filter((x) => x.type === 'appointment' && x.scheduled <= now)
    .sort((a, b) => a.scheduled - b.scheduled || byArrival(a, b));
  if (dueAppointments.length) {
    return dueAppointments[0];
  }

  return w.filter((x) => x.type === 'walkin').sort(byArrival)[0] || null;
}

export function forecast(q, now) {
  const duration = getServiceDuration(q);
  let t = now;
  const active = q.find((x) => x.status === 'serving');
  if (active) {
    t = Math.max(now, active.started + duration);
  }

  let pending = waiting(q).slice();
  const out = [];

  while (pending.length) {
    let next = nextCustomer(pending, t);
    if (!next) {
      const scheduledTimes = pending
        .map((x) => x.scheduled)
        .filter((s) => Number.isFinite(s));
      if (!scheduledTimes.length) break;
      t = Math.max(t, Math.min(...scheduledTimes));
      next = nextCustomer(pending, t);
    }
    if (!next) break;

    out.push({
      ...next,
      position: out.length + 1,
      wait: Math.max(0, Math.ceil((t - now) / 60000)),
    });
    t += duration;
    pending = pending.filter((x) => x.token !== next.token);
  }

  return out;
}