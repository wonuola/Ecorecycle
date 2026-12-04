// ============================================================================
// STAFF & ACCESS — invite by e-mail (verification built in), set role, switch off
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { ROLE_LABELS, type UserRole } from '@/types';
import { PageHeader, Card, Field, TextInput, Select, Button, Badge, Notice, Modal, useAsync, dtm } from '@/components/simple';
import { UserPlus } from 'lucide-react';

const ROLE_HELP: Record<string, string> = {
  procurement: 'Records purchases and supplier payments. Cannot weigh in their own lots.',
  warehouse_officer: 'Weighs trucks at the gate, records sorting and yard work.',
  sorting_supervisor: 'Records sorting entries and sorter wages.',
  production_supervisor: 'Runs the line: machine runs, bag labels, closing batches.',
  logistics_officer: 'Trips, offloading, dispatch.', finance: 'Pays approved bills, issues cash floats, records sales.',
  auditor: 'Reads everything including the audit trail. Cannot change anything.', viewer: 'Reads dashboards and batches only.',
  admin: 'Manager: approves bills, manages staff (except owner/admin).', owner: 'Everything, including owner controls.',
};

export function UserManagement() {
  const { user: me } = useAuth();
  const { data: users, reload } = useAsync(() => db.getUsers(), []);
  const [invite, setInvite] = useState(false);
  const [error, setError] = useState('');
  const isOwner = me?.role === 'owner';
  const change = async (u: any, upd: any) => { setError(''); try { await db.updateUser(u.id, upd); reload(); } catch (e: any) { setError(e.message); } };
  const roles = (Object.keys(ROLE_LABELS) as UserRole[]).filter(r => isOwner || !['owner', 'admin'].includes(r));

  return (
    <div className="space-y-5">
      <PageHeader title="Staff & access" subtitle="Invite staff by e-mail. They confirm their address and choose their own password."
        action={<Button onClick={() => setInvite(true)}><UserPlus className="w-4 h-4" />Invite staff</Button>} />
      {error && <Notice tone="bad">{error}</Notice>}
      <Card>
        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="w-full text-sm min-w-[720px]">
            <thead><tr className="text-left text-gray-500 border-b"><th className="py-2 px-2">Name</th><th className="px-2">Role</th><th className="px-2">Status</th><th className="px-2">Last sign-in</th><th></th></tr></thead>
            <tbody>{(users || []).map((u: any) => {
              const locked = u.id === me?.id || (!isOwner && ['owner', 'admin'].includes(u.role));
              return (
                <tr key={u.id} className="border-b last:border-0">
                  <td className="py-2.5 px-2"><div className="font-semibold">{u.name || '—'}{u.id === me?.id && <span className="text-gray-400 font-normal"> (you)</span>}</div><div className="text-xs text-gray-500">{u.email}{u.phone ? ` · ${u.phone}` : ''}</div></td>
                  <td className="px-2">{locked ? ROLE_LABELS[u.role as UserRole] : <Select className="h-10" value={u.role} onChange={e => change(u, { role: e.target.value })}>{roles.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>}</td>
                  <td className="px-2">{u.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="gray">{u.lastLogin ? 'Switched off' : 'Waiting'}</Badge>}</td>
                  <td className="px-2 text-gray-500">{u.lastLogin ? dtm(u.lastLogin) : 'Never'}</td>
                  <td className="px-2 text-right">{!locked && (u.isActive ? <Button variant="secondary" className="h-9" onClick={() => change(u, { isActive: false })}>Switch off</Button> : <Button className="h-9" onClick={() => change(u, { isActive: true })}>Activate</Button>)}</td>
                </tr>);
            })}</tbody>
          </table>
        </div>
        <p className="text-xs text-gray-500 mt-3">Switching someone off stops their access immediately; their records and history stay. People cannot change their own role.</p>
      </Card>
      {invite && <Invite roles={roles} onClose={() => setInvite(false)} onSaved={() => { setInvite(false); reload(); }} />}
    </div>
  );
}

function Invite({ roles, onClose, onSaved }: any) {
  const [f, setF] = useState<any>({ name: '', email: '', phone: '', role: 'warehouse_officer' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setError(''); try { await db.createUser(f); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title="Invite staff">
      <div className="space-y-4">
        <Field label="Full name" required><TextInput value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Work e-mail" required hint="They will get an e-mail to confirm the address and set a password."><TextInput type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><TextInput value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} inputMode="tel" /></Field>
        <Field label="Role" hint={ROLE_HELP[f.role]}><Select value={f.role} onChange={e => setF({ ...f, role: e.target.value })}>{roles.map((r: UserRole) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Send invite</Button></div>
      </div>
    </Modal>
  );
}
