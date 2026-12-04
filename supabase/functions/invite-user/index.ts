// ============================================================================
// invite-user — owner/admin invites a staff member by e-mail.
// Supabase sends the invite e-mail; clicking it verifies the address and opens
// the app's "set your password" screen. The role is set here (server side),
// never by the person signing up.
// Deploy:  supabase functions deploy invite-user
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY are
//          provided automatically by Supabase.
// ============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const ROLES = ['owner', 'admin', 'procurement', 'warehouse_officer', 'sorting_supervisor', 'production_supervisor', 'logistics_officer', 'finance', 'auditor', 'viewer']
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    // 1. Who is asking? (their own token, so row security applies)
    const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: { user } } = await asCaller.auth.getUser()
    if (!user) return reply({ error: 'Please sign in again.' }, 401)
    const { data: me } = await asCaller.from('profiles').select('role,is_active').eq('id', user.id).single()
    if (!me?.is_active || !['owner', 'admin'].includes(me.role)) return reply({ error: 'Only the owner or admin can invite staff.' }, 403)

    // 2. Validate the request
    const { email, name, role, phone, redirectTo } = await req.json()
    const cleanEmail = String(email || '').trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return reply({ error: 'Enter a valid e-mail address.' }, 400)
    if (!name) return reply({ error: 'Enter the person\'s name.' }, 400)
    if (!ROLES.includes(role)) return reply({ error: 'Unknown role.' }, 400)
    if (['owner', 'admin'].includes(role) && me.role !== 'owner') return reply({ error: 'Only the owner can invite an owner or admin.' }, 403)

    // 3. Send the invite (service role — never exposed to the browser)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(cleanEmail, { data: { name, phone }, redirectTo })
    if (error) return reply({ error: /already/i.test(error.message) ? 'This e-mail already has an account. Activate it from the staff list instead.' : error.message }, 400)

    // 4. Give the profile its role and switch it on
    const { data: profile, error: pErr } = await admin.from('profiles')
      .upsert({ id: invited.user.id, email: cleanEmail, name, phone: phone || null, role, is_active: true }).select().single()
    if (pErr) return reply({ error: pErr.message }, 500)
    await admin.from('audit_logs').insert({ user_id: user.id, user_name: name, action: 'invite', entity_type: 'profiles', entity_id: invited.user.id, new_values: { email: cleanEmail, role } })
    return reply({ profile })
  } catch (e) {
    return reply({ error: (e as Error).message }, 500)
  }
})
