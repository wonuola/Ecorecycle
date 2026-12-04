// ============================================================================
// notify-alert — e-mails serious alerts to the right people.
// Trigger: Supabase Dashboard → Database → Webhooks → "alerts" table, INSERT,
//          → this function (HTTP POST). Add header  x-webhook-secret: <secret>.
// Secrets (supabase secrets set …):
//   RESEND_API_KEY   from resend.com (free tier is enough)
//   ALERT_FROM       e.g. "EcoRec Alerts <alerts@myecorec.com>"  (verified domain)
//   WEBHOOK_SECRET   any long random string, same as the webhook header
//   APP_URL          https://www.myecorec.com
// ============================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const RANK: Record<string, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 }

Deno.serve(async (req) => {
  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) return new Response('forbidden', { status: 403 })
  const { record: alert } = await req.json()
  if (!alert?.id) return new Response('no record', { status: 400 })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: s } = await db.from('settings').select('value').eq('key', 'alert_email_min_severity').maybeSingle()
  if ((RANK[alert.severity] ?? 0) < (RANK[s?.value ?? 'high'] ?? 3)) return new Response('below threshold')

  const roles: string[] = alert.target_roles?.length ? alert.target_roles : ['owner', 'admin']
  const { data: people } = await db.from('profiles').select('email,name,role').eq('is_active', true).in('role', Array.from(new Set([...roles, 'owner'])))
  const to = (people || []).map(p => p.email).filter(Boolean)
  if (!to.length) return new Response('nobody to notify')

  const app = Deno.env.get('APP_URL') ?? ''
  const colour = alert.severity === 'critical' ? '#B91C1C' : '#B45309'
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px">
    <div style="background:#0B7A34;color:#fff;padding:14px 18px;font-weight:bold">EcoRec Factory — ${alert.severity.toUpperCase()} alert</div>
    <div style="padding:18px;border:1px solid #e5e7eb;border-top:0">
      <h2 style="margin:0 0 8px;color:${colour}">${alert.title}</h2>
      <p style="margin:0 0 16px;color:#111827">${alert.message}</p>
      <a href="${app}/alerts" style="background:#0B7A34;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Open alerts</a>
      <p style="color:#6b7280;font-size:12px;margin-top:18px">${new Date(alert.created_at).toLocaleString('en-GB', { timeZone: 'Africa/Lagos' })} · You get this because of your role in the EcoRec app.</p>
    </div></div>`

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('ALERT_FROM'), to, subject: `[${alert.severity.toUpperCase()}] ${alert.title}`, html }),
  })
  if (!res.ok) return new Response(`email failed: ${await res.text()}`, { status: 502 })
  await db.from('alerts').update({ emailed_at: new Date().toISOString() }).eq('id', alert.id)
  return new Response('sent')
})
