import { useEffect, useState } from 'react';
import { api, formatIST } from './api.js';

export default function LeadList({ onOpen }) {
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/leads').then(setLeads).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!leads) return <p>Loading leads...</p>;

  return (
    <section className="page-card">
      <h1>Leads ({leads.length})</h1>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Team</th>
            <th>Owner</th>
            <th>Notes</th>
            <th>Received</th>
          </tr>
        </thead>
        <tbody>
          {leads.map((lead) => (
            <tr key={lead.id} onClick={() => onOpen(lead.id)}>
              <td>{lead.name}</td>
              <td>
                <span className={`pill ${lead.team}`}>{lead.team}</span>
              </td>
              <td>{lead.owner_name ?? <span className="pill warn">Unassigned</span>}</td>
              <td>{lead.notes_count}</td>
              <td>{formatIST(lead.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
