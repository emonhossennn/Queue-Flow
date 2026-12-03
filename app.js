import { SERVICE, GRACE_PERIOD, getServiceDuration, nextCustomer, forecast } from './logic.js';

const $ = (id) => document.getElementById(id);
const API_URL = '/api/queue';

let state = { counter: 0, q: [], version: 0 };
let isSyncing = false;

async function read() {
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && Array.isArray(data.q)) {
      state = {
        counter: Number.isFinite(data.counter) ? data.counter : 0,
        q: data.q,
        version: Number.isFinite(data.version) ? data.version : 0,
      };
    }
  } catch (err) {
    console.error('Failed to load queue:', err);
  }
  return state;
}

async function mutateQueue(action, payload = {}) {
  if (isSyncing) return;
  isSyncing = true;
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        expectedVersion: state.version,
        ...payload,
      }),
    });
    const data = await res.json();
    if (res.status === 409) {
      // Another device updated the queue first; refresh and let user retry if needed
      if (data && Array.isArray(data.q)) {
        state = {
          counter: Number.isFinite(data.counter) ? data.counter : state.counter,
          q: data.q,
          version: Number.isFinite(data.version) ? data.version : state.version,
        };
      } else {
        await read();
      }
      render();
      if ($('message')) {
        $('message').textContent = 'Queue was just updated on another device. Latest state loaded.';
      }
      return null;
    }
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    if (data && Array.isArray(data.q)) {
      state = {
        counter: Number.isFinite(data.counter) ? data.counter : state.counter,
        q: data.q,
        version: Number.isFinite(data.version) ? data.version : state.version,
      };
    } else {
      await read();
    }
    render();
    return data;
  } catch (err) {
    console.error(`Action "${action}" failed:`, err);
    if ($('message')) {
      $('message').textContent = 'Could not sync with server. Please try again.';
    }
    return null;
  } finally {
    isSyncing = false;
  }
}

const safe = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

const format = (t) =>
  new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

const typeLabel = (x) => (x.type === 'appointment' ? 'Appointment' : 'Walk-in');

function renderScheduledSection(q, now) {
  const wrap = $('scheduledWrap') || $('scheduled');
  if (!wrap) return;

  const scheduledItems = q.filter((x) => x.status === 'scheduled');
  if (!scheduledItems.length) {
    wrap.innerHTML = '<p class="muted">No scheduled appointments awaiting check-in.</p>';
    return;
  }

  wrap.innerHTML = scheduledItems
    .map((x) => {
      const graceExpired = typeof x.scheduled === 'number' && now - x.scheduled >= GRACE_PERIOD;
      return `
        <div class="scheduled-row" data-token="${safe(x.token)}">
          <div>
            <strong>${safe(x.token)} · ${safe(x.name)}</strong>
            <div><small>Scheduled: ${x.scheduled ? format(x.scheduled) : '—'}${graceExpired ? ' · Past 10-min grace period' : ''}</small></div>
          </div>
          <div class="actions">
            <button type="button" class="checkin-btn" data-checkin="${safe(x.token)}">Check in</button>
            ${graceExpired ? `<button type="button" class="skip-btn" data-skip="${safe(x.token)}">Skip</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-checkin]').forEach((btn) => {
    btn.onclick = async () => {
      const token = btn.getAttribute('data-checkin');
      const res = await mutateQueue('checkin', { token, arrival: Date.now() });
      if (res && $('message')) $('message').textContent = `Checked in ${token}.`;
    };
  });

  wrap.querySelectorAll('[data-skip]').forEach((btn) => {
    btn.onclick = async () => {
      const token = btn.getAttribute('data-skip');
      const res = await mutateQueue('skip', { token });
      if (res && $('message')) $('message').textContent = `Skipped ${token}.`;
    };
  });
}

function render() {
  const now = Date.now();
  const q = Array.isArray(state.q) ? state.q : [];
  const a = q.find((x) => x.status === 'serving');
  const f = forecast(q, now);
  const next = nextCustomer(q, now);
  const duration = getServiceDuration(q);

  if ($('clock')) $('clock').textContent = new Date(now).toLocaleString();

  if ($('metrics')) {
    $('metrics').innerHTML = [
      ['Waiting', f.length],
      ['In service', a ? 1 : 0],
      ['Completed', q.filter((x) => x.status === 'done').length],
    ]
      .map(([k, v]) => `<div class="metric"><span>${k}</span><strong>${v}</strong></div>`)
      .join('');
  }

  if ($('call')) $('call').disabled = !!a || !next;
  if ($('nextHint')) {
    $('nextHint').textContent = a
      ? 'Finish current service before calling next.'
      : next
        ? `Next eligible: ${next.token}`
        : 'No eligible customer yet.';
  }

  if ($('active')) {
    $('active').innerHTML = a
      ? `<div class="activebox">
          <div>
            <span class="eyebrow">IN SERVICE</span><br>
            <strong>${safe(a.token)} · ${safe(a.name)}</strong><br>
            <small>${
              now > a.started + duration
                ? 'Service exceeds estimate; waits may be longer.'
                : 'Service started ' + format(a.started)
            }</small>
          </div>
          <button id="complete" class="primary">Complete</button>
        </div>`
      : '';

    if (a && $('complete')) {
      $('complete').onclick = async () => {
        const res = await mutateQueue('complete', { token: a.token, completedAt: Date.now() });
        if (res && $('message')) $('message').textContent = `Completed ${a.token}.`;
      };
    }
  }

  renderScheduledSection(q, now);

  if ($('rows')) {
    $('rows').innerHTML =
      f
        .map(
          (x) =>
            `<tr><td>${safe(x.token)}</td><td>${safe(x.name)}</td><td><span class="tag">${typeLabel(x)}</span></td><td>${
              x.scheduled ? format(x.scheduled) : '—'
            }</td><td>${x.position}</td><td>${x.wait} min</td></tr>`
        )
        .join('') || '<tr><td colspan="6">No waiting customers</td></tr>';
  }

  if ($('done')) {
    $('done').textContent = `${q.filter((x) => x.status === 'done').length} completed today in this session.`;
  }

  if ($('serving')) $('serving').textContent = a ? a.token : '—';

  if ($('publicRows')) {
    $('publicRows').innerHTML =
      f
        .map(
          (x) =>
            `<tr><td>${safe(x.token)}</td><td>${x.position}</td><td>${x.wait} min</td></tr>`
        )
        .join('') || '<tr><td colspan="3">No waiting tokens</td></tr>';
  }

  if ($('lookup') && $('lookup').value.trim()) lookup();
}

function lookup() {
  const token = $('lookup').value.trim().toUpperCase();
  const q = Array.isArray(state.q) ? state.q : [];
  const x = q.find((item) => item.token === token);
  const f = forecast(q, Date.now()).find((item) => item.token === token);

  if (!token) {
    $('result').textContent = '';
    return;
  }
  if (!x) {
    $('result').textContent = 'Token not found.';
    return;
  }
  if (f) {
    $('result').textContent = `${f.token} · Position ${f.position} · Approx. ${f.wait} min`;
    return;
  }
  if (x.status === 'serving') {
    $('result').textContent = `${token} is now being served.`;
  } else if (x.status === 'done') {
    $('result').textContent = `${token} has completed service.`;
  } else if (x.status === 'scheduled') {
    $('result').textContent = `${token} is scheduled; please check in upon arrival.`;
  } else if (x.status === 'skipped') {
    $('result').textContent = `${token} was skipped. Please contact staff to reschedule or join walk-ins.`;
  } else {
    $('result').textContent = `${token} is currently inactive.`;
  }
}

if ($('find')) $('find').onclick = lookup;
if ($('lookup')) $('lookup').addEventListener('input', lookup);

if ($('type')) {
  $('type').onchange = () => {
    if ($('dateWrap')) $('dateWrap').hidden = $('type').value !== 'appointment';
    if ($('when')) $('when').required = $('type').value === 'appointment';
  };
}

if ($('add')) {
  $('add').onsubmit = async (e) => {
    e.preventDefault();
    const name = $('name').value.trim();
    const customerType = $('type').value;
    const scheduled = customerType === 'appointment' ? new Date($('when').value).getTime() : null;

    if (!name || (customerType === 'appointment' && !Number.isFinite(scheduled))) {
      if ($('message')) $('message').textContent = 'Enter a name and valid scheduled time.';
      return;
    }

   const now = Date.now();
const status = customerType === 'appointment' ? 'scheduled' : 'waiting';
    const res = await mutateQueue('add', {
      customer: {
        name,
        type: customerType,
        scheduled,
        arrival: customerType === 'walkin' ? now : null,
        status,
      },
    });

    if (res) {
      $('add').reset();
      if ($('type').onchange) $('type').onchange();
      if ($('message')) {
        $('message').textContent = `Added ${res.token || 'customer'}${status === 'scheduled' ? ' (scheduled — awaiting check-in)' : ''}.`;
      }
    }
  };
}

if ($('call')) {
  $('call').onclick = async () => {
    const res = await mutateQueue('call', { started: Date.now() });
    if (res && res.calledToken && $('message')) {
      $('message').textContent = `Calling ${res.calledToken}.`;
    }
  };
}

if ($('reset')) {
  $('reset').onclick = async () => {
    if (confirm('Replace the shared queue with fictional demo data?')) {
      const res = await mutateQueue('reset');
      if (res && $('message')) $('message').textContent = 'Queue reset.';
    }
  };
}

function switchView(publicView) {
  if ($('staff')) $('staff').hidden = publicView;
  if ($('public')) $('public').hidden = !publicView;
  if ($('staffTab')) $('staffTab').classList.toggle('active', !publicView);
  if ($('publicTab')) $('publicTab').classList.toggle('active', publicView);
  if ($('viewTitle')) {
    $('viewTitle').textContent = publicView ? 'Your place in line.' : 'Good service starts here.';
  }
  if ($('viewSub')) {
    $('viewSub').textContent = publicView
      ? 'Find your token and estimated waiting time.'
      : 'Manage walk-ins and scheduled appointments in one place.';
  }
  history.replaceState(null, '', publicView ? '#customer' : '#staff');
  render();
}

if ($('staffTab')) $('staffTab').onclick = () => switchView(false);
if ($('publicTab')) $('publicTab').onclick = () => switchView(true);

setInterval(async () => {
  await read();
  render();
}, 5000);

switchView(location.hash === '#customer');
read().then(render);