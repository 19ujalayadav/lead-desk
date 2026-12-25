// Who can see which leads.
//   admin   - every lead
//   manager - every lead in their team
//   member  - leads in their team that are assigned to them or unassigned
export function leadScope(user) {
  if (user.role === 'admin') return { where: '1 = 1', params: [] };
  if (user.role === 'manager') return { where: 'leads.team = ?', params: [user.team] };
  return {
    where: 'leads.team = ? AND (leads.owner_id = ? OR leads.owner_id IS NULL)',
    params: [user.team, user.id],
  };
}

export function canAccessLead(user, lead) {
  if (!user || !lead) return false;
  if (user.role === 'admin') return true;
  if (lead.team !== user.team) return false;
  if (user.role === 'manager') return true;
  return lead.owner_id == null || lead.owner_id === user.id;
}
