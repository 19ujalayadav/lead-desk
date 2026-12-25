import { useEffect, useState } from 'react';
import { api, formatIST } from './api.js';

function greeting() {
  const hour = Number(
    new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', hour12: false }),
  );
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function todayLabel() {
  return new Date().toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}

function weekdayLabel(ymd) {
  return new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  });
}

export default function Dashboard({ user, userId, onOpenLead, onOpenLeads }) {
  const [stats, setStats] = useState(null);
  const [recent, setRecent] = useState(null);
  const [digest, setDigest] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const [nextStats, leads] = await Promise.all([api('/stats'), api('/leads')]);
        if (cancelled) return;
        setStats(nextStats);
        setRecent(leads.slice(0, 8));
        setError('');
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    };

    setStats(null);
    setRecent(null);
    load();
    const timer = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [userId]);

  async function sendDigest() {
    setError('');
    setSending(true);
    try {
      setDigest(await api('/internal/digest', { method: 'POST' }));
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }

  const weekMax = Math.max(1, ...(stats?.week ?? []).map((day) => day.count));
  const teamTotal = (stats?.byTeam.sales ?? 0) + (stats?.byTeam.accounts ?? 0);
  const salesShare = teamTotal ? Math.round((stats.byTeam.sales / teamTotal) * 100) : 0;

  return (
    <section className="dashboard">
      <div className="hero">
        <div>
          <p className="eyebrow">{todayLabel()}</p>
          <h1>
            {greeting()}
            {user ? `, ${user.name.split(' ')[0]}` : ''}
          </h1>
          <p className="hero-copy">
            {user
              ? `${user.role} on the ${user.team} team. These numbers follow the leads you can see.`
              : 'Lead activity for the signed-in user.'}
          </p>
        </div>
        <button className="primary" onClick={onOpenLeads}>
          View all leads
        </button>
      </div>

      <div className="stat-grid">
        <article className="stat-card teal">
          <span>Leads today</span>
          <strong>{stats ? stats.leadsToday : '...'}</strong>
          <small>Arrived since midnight IST</small>
        </article>
        <article className="stat-card amber">
          <span>Unassigned today</span>
          <strong>{stats ? stats.unassigned : '...'}</strong>
          <small>Need an owner</small>
        </article>
        <article className="stat-card violet">
          <span>Assigned today</span>
          <strong>{stats ? stats.assignedToday : '...'}</strong>
          <small>Already with a teammate</small>
        </article>
        <article className="stat-card rose">
          <span>Open pipeline</span>
          <strong>{stats ? stats.total : '...'}</strong>
          <small>{stats ? `${stats.unassignedTotal} still unassigned` : 'Visible leads'}</small>
        </article>
      </div>

      <div className="dash-grid">
        <article className="panel">
          <div className="panel-head">
            <h2>Last 7 days</h2>
            <span className="muted">IST</span>
          </div>
          <div className="bars" aria-label="Leads over the last 7 days">
            {(stats?.week ?? Array.from({ length: 7 }, () => ({ date: '', count: 0 }))).map((day, i) => (
              <div className="bar-col" key={day.date || i}>
                <span className="bar-count">{stats ? day.count : ''}</span>
                <div className="bar-track">
                  <div className="bar-fill" style={{ height: `${stats ? (day.count / weekMax) * 100 : 8}%` }} />
                </div>
                <span className="bar-label">{day.date ? weekdayLabel(day.date) : ''}</span>
              </div>
            ))}
          </div>
        </article>

        <article className="panel">
          <div className="panel-head">
            <h2>Team mix</h2>
            <span className="muted">Visible leads</span>
          </div>
          <div className="mix">
            <div className="mix-bar">
              <div className="mix-sales" style={{ width: `${salesShare}%` }} />
              <div className="mix-accounts" style={{ width: `${100 - salesShare}%` }} />
            </div>
            <div className="mix-legend">
              <div>
                <span className="dot sales" />
                Sales
                <strong>{stats ? stats.byTeam.sales : '...'}</strong>
              </div>
              <div>
                <span className="dot accounts" />
                Accounts
                <strong>{stats ? stats.byTeam.accounts : '...'}</strong>
              </div>
            </div>
          </div>
        </article>
      </div>

      <article className="panel digest-panel">
        <div>
          <h2>Yesterday's summary</h2>
          <p className="muted">Email the sales head a recap of the previous IST day.</p>
          {digest && (
            <p className="digest-result">
              Summary for {digest.date}: {digest.count} leads.
            </p>
          )}
        </div>
        <button className="primary" onClick={sendDigest} disabled={sending}>
          {sending ? 'Sending...' : "Send yesterday's summary now"}
        </button>
      </article>

      {error && <p className="error">{error}</p>}

      <article className="panel">
        <div className="panel-head">
          <h2>Recent leads</h2>
          <button className="linkish" onClick={onOpenLeads}>
            See all
          </button>
        </div>
        {!recent && !error && <p className="muted">Loading leads...</p>}
        {recent && recent.length === 0 && <p className="muted">No leads in your view yet.</p>}
        {recent && recent.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Team</th>
                <th>Owner</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((lead) => (
                <tr key={lead.id} onClick={() => onOpenLead(lead.id)}>
                  <td>
                    <strong>{lead.name}</strong>
                    <div className="muted small">{lead.email}</div>
                  </td>
                  <td>
                    <span className={`pill ${lead.team}`}>{lead.team}</span>
                  </td>
                  <td>{lead.owner_name ?? <span className="pill warn">Unassigned</span>}</td>
                  <td>{formatIST(lead.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </article>
    </section>
  );
}
