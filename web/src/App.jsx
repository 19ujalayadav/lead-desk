import { useEffect, useState } from 'react';
import { api, getUser, setUser } from './api.js';
import Dashboard from './Dashboard.jsx';
import LeadList from './LeadList.jsx';
import LeadDetail from './LeadDetail.jsx';
import EnquiryForm from './EnquiryForm.jsx';

export default function App() {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState(getUser());
  const [page, setPage] = useState({ name: 'dashboard' });
  const currentUser = users.find((user) => user.id === userId);

  useEffect(() => {
    api('/users').then(setUsers).catch(() => setUsers([]));
  }, []);

  function switchUser(id) {
    setUser(id);
    setUserId(id);
    setPage((current) => (current.name === 'lead' ? { name: 'leads' } : current));
  }

  return (
    <div className="shell">
      <header>
        <div className="brand">
          <span className="brand-mark">LD</span>
          <strong>Lead Desk</strong>
        </div>
        <nav>
          <button className={page.name === 'dashboard' ? 'active' : ''} onClick={() => setPage({ name: 'dashboard' })}>
            Dashboard
          </button>
          <button
            className={page.name === 'leads' || page.name === 'lead' ? 'active' : ''}
            onClick={() => setPage({ name: 'leads' })}
          >
            Leads
          </button>
          <button className={page.name === 'form' ? 'active' : ''} onClick={() => setPage({ name: 'form' })}>
            Enquiry form
          </button>
        </nav>
        <label className="user-switch">
          Signed in as{' '}
          <select value={userId} onChange={(e) => switchUser(Number(e.target.value))}>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role}, {u.team})
              </option>
            ))}
          </select>
        </label>
      </header>
      <main>
        {page.name === 'dashboard' && (
          <Dashboard
            key={userId}
            user={currentUser}
            userId={userId}
            onOpenLead={(id) => setPage({ name: 'lead', id })}
            onOpenLeads={() => setPage({ name: 'leads' })}
          />
        )}
        {page.name === 'leads' && <LeadList key={userId} onOpen={(id) => setPage({ name: 'lead', id })} />}
        {page.name === 'lead' && (
          <LeadDetail key={`${userId}-${page.id}`} id={page.id} onBack={() => setPage({ name: 'leads' })} />
        )}
        {page.name === 'form' && <EnquiryForm />}
      </main>
    </div>
  );
}
