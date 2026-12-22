import { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  RefreshCw,
  RotateCw,
  Unplug,
  Ban,
  CheckCircle2,
  Trash2,
} from 'lucide-react';
import type { AdminOverview, UserRole } from '../shared/types';

interface AdminPanelViewProps {
  sessionToken: string;
  currentUserId: string;
}

export function AdminPanelView({ sessionToken, currentUserId }: AdminPanelViewProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [creating, setCreating] = useState(false);

  const loadOverview = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/admin/overview', {
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not load admin overview.');
        return;
      }
      setOverview(data as AdminOverview);
    } catch {
      setError('Network error loading Master Admin panel.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleToggleRegistration = async () => {
    if (!overview) return;
    setError('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({ allowSelfRegistration: !overview.allowSelfRegistration }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to update registration setting.');
        return;
      }
      setOverview((prev) =>
        prev ? { ...prev, allowSelfRegistration: data.allowSelfRegistration } : prev
      );
    } catch {
      setError('Network error updating setting.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setCreating(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify({
          name: newName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          role: newRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not create user.');
        return;
      }
      setOverview(data as AdminOverview);
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setNewRole('user');
      setShowCreateForm(false);
    } catch {
      setError('Network error creating user.');
    } finally {
      setCreating(false);
    }
  };

  const handlePatchUser = async (
    userId: string,
    body: Record<string, unknown>
  ) => {
    setError('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Action failed.');
        return;
      }
      setOverview(data as AdminOverview);
    } catch {
      setError('Network error updating user.');
    }
  };

  const handleDeleteUser = async (userId: string) => {
    setError('');
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'X-Requested-With': 'DialBridge',
        },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not delete user.');
        return;
      }
      setOverview(data as AdminOverview);
    } catch {
      setError('Network error deleting user.');
    }
  };

  if (loading && !overview) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
        Loading Master Admin overview...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
        >
          {error}
        </div>
      )}

      {/* Platform KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Total accounts</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {overview?.totalUsers ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Active users</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {overview?.activeUsers ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Online phones</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {overview?.onlinePhones ?? 0}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Calls logged</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {overview?.totalCalls ?? 0}
          </p>
        </div>
      </section>

      {/* Controls Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4">
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(overview?.allowSelfRegistration)}
              onChange={handleToggleRegistration}
              className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <span>Allow public sign-ups</span>
          </label>
          <span className="text-xs text-slate-500">
            Turn off to allow only Master Admin-created logins.
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>{showCreateForm ? 'Close Form' : 'Add User'}</span>
          </button>
        </div>
      </section>

      {/* Add User Form */}
      {showCreateForm && (
        <section className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Create isolated user login
          </h3>
          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          >
            <label className="block">
              <span className="text-xs text-slate-600">Name</span>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Priya Singh"
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600">Email</span>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="priya@company.com"
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600">Password (min 8 chars)</span>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Temporary password"
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600">Role</span>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="user">User (Own phones only)</option>
                <option value="admin">Master Admin</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={creating}
              className="py-2 px-4 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {creating ? 'Creating...' : 'Create Login'}
            </button>
          </form>
        </section>
      )}

      {/* Users & Paired Phones Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Accounts &amp; isolated phone workspaces
          </h3>
          <span className="text-xs text-slate-500">
            Standard users can only see and control their own paired phone
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 px-6">User</th>
                <th className="py-3 px-4">Role / Status</th>
                <th className="py-3 px-4">Paired Phone</th>
                <th className="py-3 px-4">Room / Code</th>
                <th className="py-3 px-4 text-right">Calls</th>
                <th className="py-3 px-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {overview?.users.map((row) => {
                const isSelf = row.id === currentUserId;
                return (
                  <tr key={row.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3.5 px-6">
                      <p className="font-medium text-slate-900">
                        {row.name}
                        {isSelf && (
                          <span className="ml-1.5 text-xs font-normal text-slate-500">
                            (You)
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500">{row.email}</p>
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      <span className="font-medium text-slate-800">
                        {row.role === 'admin' ? 'Master Admin' : 'User'}
                      </span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span
                        className={
                          row.status === 'active'
                            ? 'text-emerald-700 font-medium'
                            : 'text-red-600 font-medium'
                        }
                      >
                        {row.status === 'active' ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      {row.deviceName ? (
                        <div>
                          <div className="flex items-center gap-1.5 font-medium text-slate-900">
                            <span
                              className={`inline-block h-1.5 w-1.5 rounded-full ${
                                row.deviceConnected ? 'bg-emerald-600' : 'bg-slate-300'
                              }`}
                              aria-hidden="true"
                            />
                            <span>{row.deviceName}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {row.deviceConnected ? 'Online' : 'Offline'}
                            {row.activeCallState && row.activeCallState !== 'IDLE'
                              ? ` · ${row.activeCallState}`
                              : ''}
                            {row.deviceBattery !== null ? ` · ${row.deviceBattery}%` : ''}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">No phone paired</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {row.roomId} · {row.pairingCode}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700">
                      {row.totalCalls}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void handlePatchUser(row.id, { rotatePairingCode: true })
                          }
                          title="Rotate pairing code"
                          aria-label={`Rotate pairing code for ${row.name}`}
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                        </button>
                        {row.deviceConnected && (
                          <button
                            type="button"
                            onClick={() =>
                              void handlePatchUser(row.id, { disconnectPhone: true })
                            }
                            title="Disconnect paired phone"
                            aria-label={`Disconnect phone for ${row.name}`}
                            className="p-1.5 text-amber-700 hover:bg-amber-50 rounded-md transition-colors"
                          >
                            <Unplug className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {!isSelf && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void handlePatchUser(row.id, {
                                  status: row.status === 'active' ? 'suspended' : 'active',
                                })
                              }
                              title={row.status === 'active' ? 'Suspend user' : 'Reactivate user'}
                              aria-label={
                                row.status === 'active'
                                  ? `Suspend ${row.name}`
                                  : `Reactivate ${row.name}`
                              }
                              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors"
                            >
                              {row.status === 'active' ? (
                                <Ban className="h-3.5 w-3.5" />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteUser(row.id)}
                              title="Delete user"
                              aria-label={`Delete ${row.name}`}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
