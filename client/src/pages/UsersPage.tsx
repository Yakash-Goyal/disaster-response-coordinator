import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import type { ManagedUser, Resource, UserRole } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABELS } from '../lib/labels';
import './UsersPage.css';

const ROLES: UserRole[] = ['commander', 'responder', 'admin'];

/**
 * USER ACCOUNTS (SRS 2, admin only): add people, change their role, link a
 * field responder to the unit they crew, set a new password, and switch an
 * account off or on again. Accounts are never deleted, so the history keeps
 * every name.
 */
export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [units, setUnits] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // null = closed, 'new' = add form, a user = edit form
  const [editing, setEditing] = useState<ManagedUser | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, r] = await Promise.all([
        api.get<{ users: ManagedUser[] }>('/users'),
        api.get<{ resources: Resource[] }>('/resources'),
      ]);
      setUsers(u.users);
      setUnits(r.resources.filter((x) => x.type !== 'shelter'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleActive = async (u: ManagedUser) => {
    if (u.active && !window.confirm(`Switch off ${u.email}? This person can no longer log in.`)) return;
    try {
      await api.post(`/users/${u.id}/${u.active ? 'deactivate' : 'activate'}`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (loading) return <div className="page-message">Loading accounts...</div>;

  return (
    <div className="users-page">
      <div className="users-header">
        <div>
          <h1>User accounts</h1>
          <p className="muted">Commanders, field responders and administrators who can log in.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          Add account
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card users-table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Unit</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={u.active ? '' : 'is-retired'}>
                <td>
                  <strong>{u.name}</strong>
                  {u.id === me?.id && <span className="small muted"> (you)</span>}
                </td>
                <td>{u.email}</td>
                <td>{ROLE_LABELS[u.role]}</td>
                <td>{u.resourceCode ?? '-'}</td>
                <td>{u.active ? 'Active' : 'Switched off'}</td>
                <td className="table-actions">
                  <button className="btn btn-small" onClick={() => setEditing(u)}>
                    Edit
                  </button>
                  {u.id !== me?.id && (
                    <button className={`btn btn-small ${u.active ? 'btn-danger' : ''}`} onClick={() => toggleActive(u)}>
                      {u.active ? 'Switch off' : 'Switch on'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="drawer-backdrop">
          <div className="drawer" role="dialog" aria-modal="true">
            <UserForm
              key={editing === 'new' ? 'new' : editing.id}
              user={editing === 'new' ? null : editing}
              units={units}
              isMe={editing !== 'new' && editing.id === me?.id}
              onDone={() => {
                setEditing(null);
                void load();
              }}
              onCancel={() => setEditing(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function UserForm(props: {
  user: ManagedUser | null;
  units: Resource[];
  isMe: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { user, units, isMe } = props;
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [role, setRole] = useState<UserRole>(user?.role ?? 'responder');
  const [resourceId, setResourceId] = useState<number | ''>(user?.resourceId ?? '');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const unit = role === 'responder' && resourceId !== '' ? resourceId : null;
      if (user) {
        await api.put(`/users/${user.id}`, { name: name.trim(), role, resourceId: unit });
        if (password) await api.post(`/users/${user.id}/password`, { password });
      } else {
        await api.post('/users', { name: name.trim(), email: email.trim(), role, password, resourceId: unit });
      }
      props.onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h2 className="drawer-title">{user ? `Edit ${user.email}` : 'Add an account'}</h2>
      {error && <div className="alert alert-error drawer-error">{error}</div>}

      <div className="field">
        <label htmlFor="uf-name">Name</label>
        <input id="uf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>

      {!user && (
        <div className="field">
          <label htmlFor="uf-email">Email (used to log in)</label>
          <input id="uf-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      )}

      <div className="field">
        <label htmlFor="uf-role">Role</label>
        <select id="uf-role" className="select" value={role} disabled={isMe} onChange={(e) => setRole(e.target.value as UserRole)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        {isMe && <span className="hint">You cannot change your own role.</span>}
      </div>

      {role === 'responder' && (
        <div className="field">
          <label htmlFor="uf-unit">Unit this person crews</label>
          <select id="uf-unit" className="select" value={resourceId} onChange={(e) => setResourceId(e.target.value ? Number(e.target.value) : '')}>
            <option value="">Not linked yet</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} {u.name}
              </option>
            ))}
          </select>
          <span className="hint">The responder sees this unit's tasks on their phone.</span>
        </div>
      )}

      <div className="field">
        <label htmlFor="uf-password">{user ? 'New password (leave empty to keep the current one)' : 'Password'}</label>
        <input id="uf-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <span className="hint">At least 8 characters. Tell the person their password in person, not by message.</span>
      </div>

      <div className="action-row">
        <button className="btn btn-primary" type="submit" disabled={saving}>
          {saving ? 'Saving...' : user ? 'Save changes' : 'Add account'}
        </button>
        <button className="btn" type="button" onClick={props.onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </form>
  );
}
