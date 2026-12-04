// @ts-nocheck
// ============================================================================
// ECORECYCLE DATABASE SERVICE — Commercial Grade
// Live Supabase with resilient in-memory fallback. Never crashes the UI.
// ============================================================================

import { supabase, isSupabaseConfigured, LIVE, DEMO, failLive, reportReadError, friendlyError } from './supabase'
export { supabase, isSupabaseConfigured }
const isPreviewMode = DEMO

// ----------------------------------------------------------------------------
// SAFE QUERY WRAPPER — on any Supabase error, run fallback so UI never breaks
// ----------------------------------------------------------------------------
async function safe(liveFn, fallbackFn, label = 'query') {
  if (LIVE) {
    try {
      const result = await liveFn()
      if (result && result.error) { reportReadError(label, result.error); return [] }
      return result && 'data' in (result || {}) ? (result.data ?? []) : result
    } catch (e) {
      reportReadError(label, e)
      return []
    }
  }
  // Demo mode — sample data held in memory
  await demoReady
  if (fallbackFn) return fallbackFn()
  return null
}

function nextId(prefix = '') { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }
let _fakeNow = null   // demo seeding only
function now() { return _fakeNow || new Date().toISOString() }
function today() { return now().split('T')[0] }

// ============================================================================
// IN-MEMORY STORES — start empty for live deploy; demo data seeded only in
// preview mode (when Supabase is NOT configured).
// ============================================================================

let _settings = {
  price_floor_per_kg: '150', price_ceiling_per_kg: '300', moisture_monitoring_enabled: 'true',
  batch_target_kg: '5000', weight_tolerance_pct: '2', moisture_allowance_pct: '5', moisture_max_pct: '15',
  contamination_max_pct: '10', yield_good_pct: '80', yield_min_pct: '70', bag_tolerance_kg: '2',
  one_batch_at_a_time: 'true', alert_email_min_severity: 'high',
}

const DEFAULT_USERS = [
  { id: '1', email: 'owner@ecorecycle.com', password: 'owner123', name: 'Business Owner', role: 'owner', is_active: true },
  { id: '2', email: 'admin@ecorecycle.com', password: 'admin123', name: 'System Administrator', role: 'admin', is_active: true },
  { id: '3', email: 'procurement@ecorecycle.com', password: 'procure123', name: 'Tunde Adeyemi', role: 'procurement', is_active: true },
  { id: '4', email: 'warehouse@ecorecycle.com', password: 'warehouse123', name: 'Bose Gate Officer', role: 'warehouse_officer', is_active: true },
  { id: '5', email: 'sorting@ecorecycle.com', password: 'sorting123', name: 'Sorting Supervisor', role: 'sorting_supervisor', is_active: true },
  { id: '6', email: 'production@ecorecycle.com', password: 'production123', name: 'Production Supervisor', role: 'production_supervisor', is_active: true },
  { id: '7', email: 'logistics@ecorecycle.com', password: 'logistics123', name: 'Logistics Officer', role: 'logistics_officer', is_active: true },
  { id: '8', email: 'finance@ecorecycle.com', password: 'finance123', name: 'Finance Officer', role: 'finance', is_active: true },
  { id: '9', email: 'auditor@ecorecycle.com', password: 'auditor123', name: 'System Auditor', role: 'auditor', is_active: true },
]
let _users = DEFAULT_USERS.map(u => ({ ...u, phone: '', created_at: now(), last_login: null }))

// All transaction stores start EMPTY — demo data is injected only in preview mode
let _vendors = []
let _lots = []
let _batches = []
let _tolls = []
let _trips = []
let _handling = []
let _workers = []
let _sortingEntries = []
let _wageEntries = []
let _productionStages = []
let _bags = []
let _expenses = []
let _dispatches = []
let _tickets = []
let _ticketComments = []
let _auditLogs = []
let _grns = []
let _offlineQueue = []
let _alerts = []
let _floats = []

// ============================================================================
// DEMO DATA — seeded ONLY when running without Supabase (preview / local)
// ============================================================================

// Seed demo data ONLY in preview mode (file:// without Supabase credentials)


// ============================================================================
// AUDIT HELPER — logs every mutation
// ============================================================================
// ============================================================================
// SETTINGS (owner controls)
// ============================================================================
export async function getSettings(): Promise<Record<string, string>> {
  const rows: any[] = await safe(
    () => supabase.from('settings').select('*'),
    () => Object.entries(_settings).map(([key, value]) => ({ key, value })),
    'getSettings'
  )
  const map: Record<string, string> = {}
  ;(rows || []).forEach(r => { map[r.key] = r.value })
  // merge defaults for anything missing
  Object.entries(_settings).forEach(([k, v]) => { if (!(k in map)) map[k] = v })
  return map
}

export async function updateSetting(key, value, userId = null) {
  if (LIVE) {
    const { error } = await supabase.from('settings').upsert({ key, value: String(value), updated_at: now() })
    if (error) failLive('setting')
    return true
  }
  if (demoMe().role !== 'owner') throw new Error('Only the owner can change owner controls')
  _settings[key] = String(value)
  await logAudit('update', 'settings', key, null, { value })
  return true
}

export async function getSetting(key, fallback = '') {
  const s = await getSettings()
  return s[key] !== undefined ? s[key] : fallback
}

// ============================================================================
// AUTH — bcrypt via app_login RPC, falls back to local plaintext compare
// ============================================================================
// ============================================================================
// USERS (staff registration & management)
// ============================================================================
function mapUser(d) { return { id: d.id, email: d.email, name: d.name, role: d.role, phone: d.phone || '', isActive: d.is_active, lastLogin: d.last_login, createdAt: d.created_at } }

// ============================================================================
// VENDORS / BUYERS (vendors, collectors, institutions)
// ============================================================================
function mapVendor(v) {
  return {
    id: v.id, name: v.name, type: v.type, category: v.category || 'vendor',
    phone: v.phone || '', email: v.email || '', address: v.address || '',
    contactPerson: v.contact_person || '', location: v.location || '',
    bankName: v.bank_name || '', accountNumber: v.account_number || v.bank_account || '', accountName: v.account_name || '',
    notes: v.notes || '', materialTypes: v.material_types || ['PET'],
    rating: v.rating || 0, reliabilityScore: v.reliability_score || 80,
    isActive: v.is_active, createdAt: v.created_at, updatedAt: v.updated_at,
  }
}

function vendorStats(v) {
  const lots = _lots.filter(l => l.vendor_id === v.id)
  const disp = _dispatches.filter(d => d.buyer_id === v.id)
  const totalKg = lots.reduce((s, l) => s + (l.actual_kg || l.expected_kg || 0), 0)
  const totalKgSold = disp.reduce((s, d) => s + (d.quantity_kg || 0), 0)
  return { totalTransactions: v.type === 'buyer' ? disp.length : lots.length, totalKgPurchased: totalKg, totalKgSold: totalKgSold }
}

export async function getVendors() {
  const rows = await safe(
    () => supabase.from('vendors').select('*').eq('type', 'vendor').eq('is_active', true).order('name'),
    () => _vendors.filter(v => v.type === 'vendor' && v.is_active),
    'getVendors'
  )
  return (rows || []).map(v => ({ ...mapVendor(v), ...vendorStats(v) }))
}

export async function getBuyers() {
  const rows = await safe(
    () => supabase.from('vendors').select('*').eq('type', 'buyer').eq('is_active', true).order('name'),
    () => _vendors.filter(v => v.type === 'buyer' && v.is_active),
    'getBuyers'
  )
  return (rows || []).map(v => ({ ...mapVendor(v), ...vendorStats(v) }))
}

export async function createVendor(vendor) {
  const row = {
    name: vendor.name, type: 'vendor', category: vendor.category || 'vendor',
    phone: vendor.phone || '', email: vendor.email || '', address: vendor.address || '',
    contact_person: vendor.contactPerson || '', location: vendor.location || '',
    bank_name: vendor.bankName || '', account_number: vendor.accountNumber || '', account_name: vendor.accountName || '',
    notes: vendor.notes || '', material_types: vendor.materialTypes || ['PET'],
    reliability_score: vendor.reliabilityScore || 80, is_active: true,
  }
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.from('vendors').insert(row).select().single()
      if (!error) { await logAudit('create', 'vendor', data.id, null, { name: data.name }); return { ...mapVendor(data), totalTransactions: 0, totalKgPurchased: 0 } }
    } catch (e) { console.warn('[db] createVendor', e) }
  }
  if (LIVE) failLive('createVendor')
  const nv = { id: nextId('v'), ...row, created_at: now(), updated_at: now() }
  _vendors.push(nv)
  await logAudit('create', 'vendor', nv.id, null, { name: nv.name })
  return { ...mapVendor(nv), totalTransactions: 0, totalKgPurchased: 0 }
}

export async function createBuyer(buyer) {
  const row = {
    name: buyer.name, type: 'buyer', category: 'vendor',
    phone: buyer.phone || '', email: buyer.email || '', address: buyer.address || '',
    contact_person: buyer.contactPerson || '', location: buyer.location || '',
    bank_name: buyer.bankName || '', account_number: buyer.accountNumber || '', account_name: buyer.accountName || '',
    notes: buyer.notes || '', material_types: buyer.materialTypes || ['PET'],
    reliability_score: 80, is_active: true,
  }
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.from('vendors').insert(row).select().single()
      if (!error) { await logAudit('create', 'buyer', data.id, null, { name: data.name }); return { ...mapVendor(data), totalTransactions: 0, totalKgSold: 0 } }
    } catch (e) { console.warn('[db] createBuyer', e) }
  }
  if (LIVE) failLive('createBuyer')
  const nb = { id: nextId('b'), ...row, created_at: now(), updated_at: now() }
  _vendors.push(nb)
  await logAudit('create', 'buyer', nb.id, null, { name: nb.name })
  return { ...mapVendor(nb), totalTransactions: 0, totalKgSold: 0 }
}

export async function updateVendor(id, updates) {
  const mapped = {}
  if (updates.name !== undefined) mapped.name = updates.name
  if (updates.phone !== undefined) mapped.phone = updates.phone
  if (updates.email !== undefined) mapped.email = updates.email
  if (updates.address !== undefined) mapped.address = updates.address
  if (updates.contactPerson !== undefined) mapped.contact_person = updates.contactPerson
  if (updates.location !== undefined) mapped.location = updates.location
  if (updates.bankName !== undefined) mapped.bank_name = updates.bankName
  if (updates.accountNumber !== undefined) mapped.account_number = updates.accountNumber
  if (updates.accountName !== undefined) mapped.account_name = updates.accountName
  if (updates.notes !== undefined) mapped.notes = updates.notes
  if (updates.category !== undefined) mapped.category = updates.category
  if (updates.materialTypes !== undefined) mapped.material_types = updates.materialTypes
  if (updates.isActive !== undefined) mapped.is_active = updates.isActive
  mapped.updated_at = now()
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.from('vendors').update(mapped).eq('id', id).select().single()
      if (!error) { await logAudit('update', 'vendor', id, null, mapped); return mapVendor(data) }
    } catch (e) { console.warn('[db] updateVendor', e) }
  }
  if (LIVE) failLive('updateVendor')
  const v = _vendors.find(x => x.id === id)
  if (v) { Object.assign(v, mapped); await logAudit('update', 'vendor', id, null, mapped); return mapVendor(v) }
  return null
}

export async function deleteVendor(id) { // owner only — soft delete
  if (isSupabaseConfigured && supabase) {
    try { await supabase.from('vendors').update({ is_active: false }).eq('id', id); await logAudit('delete', 'vendor', id); return } catch {}
  }
  if (LIVE) failLive('deleteVendor')
  const v = _vendors.find(x => x.id === id)
  if (v) v.is_active = false
  await logAudit('delete', 'vendor', id)
}
export async function deleteBuyer(id) { return deleteVendor(id) }
export async function updateBuyer(id, updates) { return updateVendor(id, updates) }

// ============================================================================
// LOTS — New Purchase: validates price floor/ceiling, auto-creates batch + tolls
// ============================================================================
// ============================================================================
// BATCHES
// ============================================================================
// ============================================================================
// TOLLS (75% threshold rule)
// ============================================================================
// ============================================================================
// GRNs — Goods Receipt Notes, linked to lots, auto moisture calculation
// ============================================================================
// ============================================================================
// TRIPS — inward (pickup from vendor) & outward (delivery to buyer)
// ============================================================================
function mapTrip(t) {
  return {
    id: t.id, tripNumber: t.trip_number, lotId: t.lot_id, dispatchId: t.dispatch_id || null,
    direction: t.direction || (t.type === 'delivery' ? 'outward' : 'inward'),
    type: t.type || 'pickup', driverName: t.driver_name, driverPhone: t.driver_phone || '',
    vehicleNumber: t.vehicle_number || '', pickupLocation: t.pickup_location || '', deliveryLocation: t.delivery_location || '',
    origin: t.pickup_location || t.origin || '', destination: t.delivery_location || t.destination || '',
    cost: t.logistics_cost || 0, totalCost: t.logistics_cost || t.total_cost || 0,
    fuelCost: t.fuel_cost || 0, driverWage: t.driver_wage || 0, otherCosts: t.other_costs || 0,
    status: t.status, scheduledDate: t.scheduled_date, completedDate: t.completed_date,
    departureTime: t.departure_time || '', arrivalTime: t.arrival_time || '',
    accountNumber: t.account_number || '', accountName: t.account_name || '', bankName: t.bank_name || '',
    paymentTiming: t.payment_timing || 'pending', paymentStatus: t.payment_status || 'unpaid', amountPaid: t.amount_paid || 0,
    notes: t.notes || '', vehicleType: t.vehicle_type || 'Truck', createdAt: t.created_at,
  }
}

export async function getTrips() {
  const rows = await safe(() => supabase.from('trips').select('*').order('scheduled_date', { ascending: false }), () => _trips, 'getTrips')
  return (rows || []).map(mapTrip)
}

export async function createTrip(trip) {
  const row = {
    trip_number: trip.tripNumber || `TRIP-${new Date().getFullYear()}-${String(_trips.length + 1).padStart(3, '0')}`,
    lot_id: trip.lotId || null, dispatch_id: trip.dispatchId || null,
    direction: trip.direction || (trip.type === 'delivery' ? 'outward' : 'inward'),
    type: trip.type || 'pickup', driver_name: trip.driverName, driver_phone: trip.driverPhone || '',
    vehicle_number: trip.vehicleNumber || '', pickup_location: trip.pickupLocation || trip.origin || '', delivery_location: trip.deliveryLocation || trip.destination || '',
    logistics_cost: trip.cost || trip.totalCost || 0, fuel_cost: trip.fuelCost || 0, driver_wage: trip.driverWage || 0, other_costs: trip.otherCosts || 0,
    status: trip.status || 'scheduled', scheduled_date: trip.scheduledDate || today(), completed_date: trip.completedDate || null,
    account_number: trip.accountNumber || '', account_name: trip.accountName || '', bank_name: trip.bankName || '',
    payment_timing: trip.paymentTiming || 'pending', payment_status: trip.paymentStatus || 'unpaid', amount_paid: trip.amountPaid || 0,
    notes: trip.notes || '',
  }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('trips').insert(row).select().single(); if (!error) { await logAudit('create', 'trip', data.id, null, { tripNumber: data.trip_number }); return mapTrip(data) } } catch (e) { console.warn('[db] createTrip', e) }
  }
  if (LIVE) failLive('createTrip')
  const nt = { id: nextId('t'), ...row, departure_time: null, arrival_time: null, created_at: now() }
  _trips.push(nt)
  await logAudit('create', 'trip', nt.id, null, { tripNumber: nt.trip_number })
  return mapTrip(nt)
}

export async function updateTripStatus(id, newStatus) {
  const updates = { status: newStatus }
  if (newStatus === 'completed') updates.completed_date = today()
  if (isSupabaseConfigured && supabase) { try { const { data, error } = await supabase.from('trips').update(updates).eq('id', id).select().single(); if (!error) { await logAudit('update', 'trip', id, null, updates); return mapTrip(data) } } catch {} }
  if (LIVE) failLive('updateTripStatus')
  const t = _trips.find(x => x.id === id)
  if (t) { Object.assign(t, updates); await logAudit('update', 'trip', id, null, updates); return mapTrip(t) }
  return null
}

export async function deleteTrip(id) {
  if (isSupabaseConfigured && supabase) { try { { const { data: delRows, error: delErr } = await supabase.from('trips').delete().eq('id', id).select('id'); if (delErr) failLive('delete'); if (!delRows?.length) throw new Error('Only the owner can delete records.') } await logAudit('delete', 'trip', id); return } catch {} }
  if (LIVE) failLive('deleteTrip')
  const i = _trips.findIndex(x => x.id === id); if (i >= 0) _trips.splice(i, 1)
  await logAudit('delete', 'trip', id)
}

// ============================================================================
// HANDLING — pickup & offloading events
// ============================================================================
function mapHandling(h) {
  const lot = _lots.find(l => l.id === h.lot_id)
  return {
    id: h.id, lotId: h.lot_id, lotNumber: lot?.lot_number || h.lot_id,
    batchId: h.batch_id || null, eventType: h.event_type || 'offloading',
    offloaderName: h.offloader_name || '', handlingCost: h.handling_cost || 0,
    cost: h.handling_cost || 0, amount: h.handling_cost || 0,
    paidTo: h.offloader_name || '', isPaid: h.payment_status === 'paid',
    date: h.offloading_date || h.created_at, notes: h.notes || '',
    accountNumber: h.account_number || '', accountName: h.account_name || '', bankName: h.bank_name || '',
    paymentTiming: h.payment_timing || 'pending', paymentStatus: h.payment_status || 'unpaid', amountPaid: h.amount_paid || 0,
    handlingType: { name: h.event_type === 'pickup' ? 'Pickup Handling' : 'Offloading' },
    typeName: h.event_type === 'pickup' ? 'Pickup Handling' : 'Offloading',
    direction: h.event_type === 'pickup' ? 'outbound' : 'inbound', linkedType: '', quantity: 0, unit: 'kg', rate: 0,
    createdAt: h.created_at,
  }
}

export async function getHandlingEvents() {
  const rows = await safe(() => supabase.from('handling').select('*').order('offloading_date', { ascending: false }), () => _handling, 'getHandlingEvents')
  return (rows || []).map(mapHandling)
}

export function getHandlingTypes() {
  return [
    { id: 'pickup', name: 'Pickup Handling', category: 'receiving', unitCost: 40 },
    { id: 'offloading', name: 'Offloading', category: 'receiving', unitCost: 50 },
    { id: 'loading', name: 'Loading', category: 'dispatch', unitCost: 45 },
    { id: 'transfer', name: 'Internal Transfer', category: 'warehouse', unitCost: 20 },
  ]
}

export async function createHandlingEvent(event) {
  const row = {
    lot_id: event.lotId || null, batch_id: event.batchId || null, event_type: event.eventType || 'offloading',
    offloader_name: event.offloaderName, handling_cost: event.handlingCost || 0,
    offloading_date: event.date || today(), notes: event.notes || '',
    account_number: event.accountNumber || '', account_name: event.accountName || '', bank_name: event.bankName || '',
    payment_timing: event.paymentTiming || 'pending', payment_status: event.paymentStatus || 'unpaid', amount_paid: event.amountPaid || 0,
  }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('handling').insert(row).select().single(); if (!error) { await logAudit('create', 'handling', data.id, null, { offloader: data.offloader_name, cost: data.handling_cost }); return mapHandling(data) } } catch (e) { console.warn('[db] createHandlingEvent', e) }
  }
  if (LIVE) failLive('createHandlingEvent')
  const nh = { id: nextId('h'), ...row, created_at: now() }
  _handling.push(nh)
  await logAudit('create', 'handling', nh.id, null, { offloader: nh.offloader_name, cost: nh.handling_cost })
  return mapHandling(nh)
}

export async function deleteHandlingEvent(id) {
  if (isSupabaseConfigured && supabase) { try { { const { data: delRows, error: delErr } = await supabase.from('handling').delete().eq('id', id).select('id'); if (delErr) failLive('delete'); if (!delRows?.length) throw new Error('Only the owner can delete records.') } await logAudit('delete', 'handling', id); return } catch {} }
  if (LIVE) failLive('deleteHandlingEvent')
  const i = _handling.findIndex(x => x.id === id); if (i >= 0) _handling.splice(i, 1)
  await logAudit('delete', 'handling', id)
}

// ============================================================================
// WORKERS — with bank details saved once and recalled
// ============================================================================
function mapWorker(w) {
  return { id: w.id, name: w.name, role: w.role || 'sorter', phone: w.phone || '', bankName: w.bank_name || '', accountNumber: w.account_number || '', accountName: w.account_name || '', isActive: w.is_active, totalKgSorted: w.total_kg_sorted || 0, totalWagesEarned: w.total_wages_earned || 0, createdAt: w.created_at }
}

export async function getWorkers() {
  const rows = await safe(() => supabase.from('workers').select('*').eq('is_active', true).order('name'), () => _workers.filter(w => w.is_active), 'getWorkers')
  return (rows || []).map(mapWorker)
}

export async function createWorker(worker) {
  const row = { name: worker.name, role: worker.role || 'sorter', phone: worker.phone || '', bank_name: worker.bankName || '', account_number: worker.accountNumber || '', account_name: worker.accountName || '', is_active: true }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('workers').insert(row).select().single(); if (!error) { await logAudit('create', 'worker', data.id, null, { name: data.name }); return mapWorker(data) } } catch (e) { console.warn('[db] createWorker', e) }
  }
  if (LIVE) failLive('createWorker')
  const nw = { id: nextId('w'), ...row, total_kg_sorted: 0, total_wages_earned: 0, created_at: now() }
  _workers.push(nw)
  await logAudit('create', 'worker', nw.id, null, { name: nw.name })
  return mapWorker(nw)
}

export async function updateWorker(id, updates) {
  const mapped = {}
  if (updates.name !== undefined) mapped.name = updates.name
  if (updates.role !== undefined) mapped.role = updates.role
  if (updates.phone !== undefined) mapped.phone = updates.phone
  if (updates.bankName !== undefined) mapped.bank_name = updates.bankName
  if (updates.accountNumber !== undefined) mapped.account_number = updates.accountNumber
  if (updates.accountName !== undefined) mapped.account_name = updates.accountName
  if (updates.isActive !== undefined) mapped.is_active = updates.isActive
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('workers').update(mapped).eq('id', id).select().single(); if (!error) { await logAudit('update', 'worker', id, null, mapped); return mapWorker(data) } } catch {}
  }
  if (LIVE) failLive('updateWorker')
  const w = _workers.find(x => x.id === id)
  if (w) { Object.assign(w, mapped); await logAudit('update', 'worker', id, null, mapped); return mapWorker(w) }
  return null
}

export async function deleteWorker(id) {
  if (isSupabaseConfigured && supabase) { try { await supabase.from('workers').update({ is_active: false }).eq('id', id); await logAudit('delete', 'worker', id); return } catch {} }
  if (LIVE) failLive('deleteWorker')
  const w = _workers.find(x => x.id === id); if (w) w.is_active = false
  await logAudit('delete', 'worker', id)
}

// ============================================================================
// SORTING ENTRIES — auto-recall worker bank details
// ============================================================================
// ============================================================================
// WAGE ENTRIES
// ============================================================================
export async function getWageEntries() {
  const rows = await safe(() => supabase.from('wage_entries').select('*, workers(name)').order('date', { ascending: false }), () => _wageEntries, 'getWageEntries')
  return (rows || []).map(w => { const worker = _workers.find(x => x.id === w.worker_id); return { id: w.id, workerId: w.worker_id, workerName: w.workers?.name || worker?.name || 'Unknown', amount: w.amount, date: w.date, notes: w.notes || '', createdAt: w.created_at } })
}

export async function createWageEntry(entry) {
  const row = { worker_id: entry.workerId, amount: entry.amount, date: entry.date || today(), notes: entry.notes || '', created_by: entry.createdBy || null }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('wage_entries').insert(row).select().single(); if (!error) { await logAudit('create', 'wage_entry', data.id, null, { amount: data.amount }); return data } } catch {}
  }
  if (LIVE) failLive('createWageEntry')
  const nw = { id: nextId('we'), ...row, created_at: now() }
  _wageEntries.push(nw)
  await logAudit('create', 'wage_entry', nw.id, null, { amount: nw.amount })
  return nw
}

// ============================================================================
// PRODUCTION STAGES — linked to batches, updates batch weights + moisture
// ============================================================================
// ============================================================================
// BAGS — labeling with QR/barcode, part of production
// ============================================================================
// ============================================================================
// EXPENSES
// ============================================================================
// ============================================================================
// DISPATCHES
// ============================================================================
function mapDispatch(d) {
  const buyer = d.vendors || _vendors.find(v => v.id === d.buyer_id)
  const batch = d.batches || _batches.find(b => b.id === d.batch_id)
  const batchCost = batch ? (batch.material_cost + batch.labour_cost + batch.logistics_cost + batch.handling_cost + batch.other_cost) : 0
  const batchOutput = batch ? (Number(batch.bagged_kg) || Number(batch.final_dry_flakes_weight) || Number(batch.initial_weight) || 1) : 1
  const costPerKg = batchOutput > 0 ? batchCost / batchOutput : 0
  const costOfSold = costPerKg * d.quantity_kg
  const profit = d.total_amount - costOfSold - (d.handling_cost || 0) - (d.delivery_cost || 0)
  return {
    id: d.id, dispatchNumber: d.dispatch_number, batchId: d.batch_id, batchIds: d.batch_id ? [d.batch_id] : [],
    batchNumber: batch?.batch_number || d.batches?.batch_number || '', batchNumbers: batch ? [batch.batch_number] : [],
    batches: batch ? [batch.batch_number] : [],
    buyerId: d.buyer_id, buyerName: d.vendors?.name || buyer?.name || 'Unknown',
    quantityKg: d.quantity_kg, totalWeight: d.quantity_kg, pricePerKg: d.price_per_kg,
    totalAmount: d.total_amount, totalValue: d.total_amount,
    handlingCost: d.handling_cost || 0, deliveryCost: d.delivery_cost || 0,
    profit: Math.round(profit * 100) / 100, profitMargin: d.total_amount > 0 ? Math.round((profit / d.total_amount) * 10000) / 100 : 0,
    costPerKg: Math.round(costPerKg * 100) / 100,
    dispatchDate: d.dispatch_date, deliveryStatus: d.delivery_status || 'preparing',
    status: d.delivery_status === 'delivered' || d.delivery_status === 'confirmed' ? 'delivered' : d.delivery_status === 'preparing' ? 'pending' : d.delivery_status,
    paymentStatus: d.payment_status || 'pending', amountPaid: d.amount_paid || 0,
    amountOutstanding: (d.total_amount || 0) - (d.amount_paid || 0),
    paymentDate: d.payment_date, paymentReceivedDate: d.payment_received_date, receivedIntoAccount: d.received_into_account || '',
    notes: d.notes || '', createdAt: d.created_at,
  }
}

export async function getDispatches() {
  const rows = await safe(() => supabase.from('dispatches').select('*, vendors(name), batches(*)').order('dispatch_date', { ascending: false }), () => _dispatches, 'getDispatches')
  return (rows || []).map(mapDispatch)
}

export async function createDispatch(dispatch) {
  if (!LIVE) {
    const b = _batches.find(x => x.id === dispatch.batchId)
    if (!b) throw new Error('Choose the batch the goods come from')
    const sold = _dispatches.filter(d => d.batch_id === b.id).reduce((s, d) => s + Number(d.quantity_kg || 0), 0)
    if (sold + Number(dispatch.quantityKg || 0) > Number(b.bagged_kg || 0) + sNum('bag_tolerance_kg', 2)) throw new Error(`Batch ${b.batch_number} has ${b.bagged_kg} kg bagged and ${sold} kg already sold — cannot sell ${dispatch.quantityKg} kg more`)
  }
  const row = {
    dispatch_number: dispatch.dispatchNumber || `DSP-${new Date().getFullYear()}-${String(_dispatches.length + 1).padStart(3, '0')}`,
    batch_id: dispatch.batchId || null, buyer_id: dispatch.buyerId || null,
    quantity_kg: dispatch.quantityKg, price_per_kg: dispatch.pricePerKg, total_amount: dispatch.totalAmount || (dispatch.quantityKg * dispatch.pricePerKg),
    handling_cost: dispatch.handlingCost || 0, delivery_cost: dispatch.deliveryCost || 0,
    dispatch_date: dispatch.dispatchDate || today(), delivery_status: dispatch.deliveryStatus || 'preparing',
    payment_status: dispatch.paymentStatus || 'pending', amount_paid: dispatch.amountPaid || 0,
    payment_date: dispatch.paymentDate || null, payment_received_date: dispatch.paymentReceivedDate || null,
    received_into_account: dispatch.receivedIntoAccount || '', notes: dispatch.notes || '',
  }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('dispatches').insert(row).select().single(); if (!error) { await logAudit('create', 'dispatch', data.id, null, { dispatchNumber: data.dispatch_number, totalAmount: data.total_amount }); return mapDispatch(data) } } catch (e) { console.warn('[db] createDispatch', e) }
  }
  if (LIVE) failLive('createDispatch')
  const nd = { id: nextId('d'), ...row, created_at: now() }
  _dispatches.push(nd)
  // mark batch dispatched if fully sold
  const batch = _batches.find(b => b.id === dispatch.batchId)
  if (batch) {
    const sold = _dispatches.filter(d => d.batch_id === batch.id).reduce((s, d) => s + (d.quantity_kg || 0), 0)
    const available = batch.final_dry_flakes_weight || batch.initial_weight
    if (sold >= available) batch.status = 'dispatched'
  }
  await logAudit('create', 'dispatch', nd.id, null, { dispatchNumber: nd.dispatch_number, totalAmount: nd.total_amount })
  return mapDispatch(nd)
}

export async function updateDispatch(id, updates) {
  const mapped = {}
  const fieldMap = { deliveryStatus: 'delivery_status', paymentStatus: 'payment_status', amountPaid: 'amount_paid', paymentDate: 'payment_date', paymentReceivedDate: 'payment_received_date', receivedIntoAccount: 'received_into_account', notes: 'notes' }
  Object.entries(updates).forEach(([k, v]) => { if (fieldMap[k]) mapped[fieldMap[k]] = v })
  if (isSupabaseConfigured && supabase) { try { const { data, error } = await supabase.from('dispatches').update(mapped).eq('id', id).select().single(); if (!error) { await logAudit('update', 'dispatch', id, null, mapped); return mapDispatch(data) } } catch {} }
  if (LIVE) failLive('updateDispatch')
  const d = _dispatches.find(x => x.id === id); if (d) { Object.assign(d, mapped); return mapDispatch(d) }
  await logAudit('update', 'dispatch', id, null, mapped)
  return null
}

// ============================================================================
// GENERIC PAYMENT RECORDING — clears pending when paid
// ============================================================================
export async function recordPayment(entityType, entityId, payment) {
  // payment: { amountPaid, accountNumber, accountName, bankName, paymentMethod, paidIntoAccount, date }
  const amt = payment.amountPaid || 0
  if (entityType === 'lot') {
    const lot = _lots.find(l => l.id === entityId); const total = lot?.total_cost || amt
    return updateLot(entityId, { amountPaid: amt, paymentStatus: amt >= total ? 'paid' : amt > 0 ? 'partial' : 'pending' })
  }
  if (entityType === 'grn') {
    const g = _grns.find(x => x.id === entityId); const total = g?.total_cost || amt
    return updateGRN(entityId, { amountPaid: amt, paymentStatus: amt >= total ? 'paid' : amt > 0 ? 'partial' : 'pending', paymentDate: payment.date, paymentMethod: payment.paymentMethod, paidIntoAccount: payment.paidIntoAccount, accountName: payment.accountName })
  }
  if (entityType === 'trip') {
    if (isSupabaseConfigured && supabase) { const { error } = await supabase.from('trips').update({ payment_status: 'paid', amount_paid: amt, account_number: payment.accountNumber || '', account_name: payment.accountName || '', bank_name: payment.bankName || '' }).eq('id', entityId); if (error) failLive('recordPayment'); return true }
    const t = _trips.find(x => x.id === entityId); if (t) { t.payment_status = 'paid'; t.amount_paid = amt; t.account_number = payment.accountNumber || ''; t.account_name = payment.accountName || ''; t.bank_name = payment.bankName || '' }
    await logAudit('payment', 'trip', entityId, null, { amountPaid: amt })
    return true
  }
  if (entityType === 'handling') {
    if (isSupabaseConfigured && supabase) { const { error } = await supabase.from('handling').update({ payment_status: 'paid', amount_paid: amt, account_number: payment.accountNumber || '', account_name: payment.accountName || '', bank_name: payment.bankName || '' }).eq('id', entityId); if (error) failLive('recordPayment'); return true }
    const h = _handling.find(x => x.id === entityId); if (h) { h.payment_status = 'paid'; h.amount_paid = amt; h.account_number = payment.accountNumber || ''; h.account_name = payment.accountName || ''; h.bank_name = payment.bankName || '' }
    await logAudit('payment', 'handling', entityId, null, { amountPaid: amt })
    return true
  }
  if (entityType === 'sorting') {
    if (isSupabaseConfigured && supabase) { const { error } = await supabase.from('sorting_entries').update({ payment_status: 'paid', amount_paid: amt }).eq('id', entityId); if (error) failLive('recordPayment'); return true }
    const s = _sortingEntries.find(x => x.id === entityId); if (s) { s.payment_status = 'paid'; s.amount_paid = amt }
    await logAudit('payment', 'sorting_entry', entityId, null, { amountPaid: amt })
    return true
  }
  if (entityType === 'expense') {
    return updateExpense(entityId, { paymentStatus: 'paid', amountPaid: amt, isPaid: true, paymentMethod: payment.paymentMethod })
  }
  if (entityType === 'dispatch') {
    const d = _dispatches.find(x => x.id === entityId); const total = d?.total_amount || amt
    return updateDispatch(entityId, { paymentStatus: amt >= total ? 'paid' : amt > 0 ? 'partial' : 'pending', amountPaid: amt, paymentReceivedDate: payment.date, receivedIntoAccount: payment.paidIntoAccount })
  }
  return null
}

// ============================================================================
// TICKETS
// ============================================================================
function mapTicket(t) {
  const creator = _users.find(u => u.id === t.created_by)
  const assignee = _users.find(u => u.id === t.assigned_to)
  const batch = _batches.find(b => b.id === t.batch_id)
  const comments = _ticketComments.filter(c => c.ticket_id === t.id).map(mapComment)
  return {
    id: t.id, ticketNumber: t.ticket_number, title: t.title, description: t.description || '',
    category: t.category, priority: t.priority, status: t.status,
    batchId: t.batch_id || null, linkedBatchId: t.batch_id || null, linkedBatchNumber: batch?.batch_number || '',
    createdBy: t.created_by, createdByUser: creator ? { name: creator.name } : undefined,
    assignedTo: t.assigned_to || null, assignedToUser: assignee ? { name: assignee.name } : undefined,
    resolution: t.resolution || '', createdAt: t.created_at, updatedAt: t.updated_at, resolvedAt: t.resolved_at, comments,
  }
}
function mapComment(c) { return { id: c.id, ticketId: c.ticket_id, userId: c.user_id, userName: c.user_name || 'Unknown', comment: c.comment, text: c.comment, timestamp: c.created_at, createdAt: c.created_at } }

export async function getTickets() {
  const rows = await safe(() => supabase.from('tickets').select('*').order('created_at', { ascending: false }), () => _tickets, 'getTickets')
  const tickets = (rows || []).map(mapTicket)
  // attach comments
  for (const t of tickets) { t.comments = await getTicketComments(t.id) }
  return tickets
}

export async function getTicketById(id) { const all = await getTickets(); return all.find(t => t.id === id) }

export async function createTicket(ticket) {
  const row = { ticket_number: ticket.ticketNumber || `TKT-${new Date().getFullYear()}-${String(_tickets.length + 1).padStart(3, '0')}`, title: ticket.title, description: ticket.description || '', category: ticket.category, priority: ticket.priority || 'medium', status: 'open', batch_id: ticket.batchId || null, created_by: ticket.createdBy || null, assigned_to: ticket.assignedTo || null }
  if (isSupabaseConfigured && supabase) {
    try { const { data, error } = await supabase.from('tickets').insert(row).select().single(); if (!error) { await logAudit('create', 'ticket', data.id, null, { ticketNumber: data.ticket_number }); return { ...mapTicket(data), comments: [] } } } catch (e) { console.warn('[db] createTicket', e) }
  }
  if (LIVE) failLive('createTicket')
  const nt = { id: nextId('tk'), ...row, resolution: null, created_at: now(), updated_at: now(), resolved_at: null }
  _tickets.push(nt)
  await logAudit('create', 'ticket', nt.id, null, { ticketNumber: nt.ticket_number })
  return { ...mapTicket(nt), comments: [] }
}

export async function updateTicket(id, updates) {
  const mapped = {}
  if (updates.status !== undefined) mapped.status = updates.status
  if (updates.assignedTo !== undefined) mapped.assigned_to = updates.assignedTo
  if (updates.resolution !== undefined) mapped.resolution = updates.resolution
  if (updates.priority !== undefined) mapped.priority = updates.priority
  mapped.updated_at = now()
  if (updates.status === 'resolved' || updates.status === 'closed') mapped.resolved_at = now()
  if (isSupabaseConfigured && supabase) { try { const { data, error } = await supabase.from('tickets').update(mapped).eq('id', id).select().single(); if (!error) { await logAudit('update', 'ticket', id, null, mapped); return mapTicket(data) } } catch {} }
  if (LIVE) failLive('updateTicket')
  const t = _tickets.find(x => x.id === id); if (t) { Object.assign(t, mapped); await logAudit('update', 'ticket', id, null, mapped); return mapTicket(t) }
  return null
}

export async function updateTicketStatus(id, status, resolution) { return updateTicket(id, { status, resolution }) }

export async function deleteTicket(id) {
  if (isSupabaseConfigured && supabase) { try { { const { data: delRows, error: delErr } = await supabase.from('tickets').delete().eq('id', id).select('id'); if (delErr) failLive('delete'); if (!delRows?.length) throw new Error('Only the owner can delete records.') } await logAudit('delete', 'ticket', id); return } catch {} }
  if (LIVE) failLive('deleteTicket')
  const i = _tickets.findIndex(x => x.id === id); if (i >= 0) _tickets.splice(i, 1)
  await logAudit('delete', 'ticket', id)
}

export async function getTicketComments(ticketId) {
  const rows = await safe(() => supabase.from('ticket_comments').select('*').eq('ticket_id', ticketId).order('created_at'), () => _ticketComments.filter(c => c.ticket_id === ticketId), 'getTicketComments')
  return (rows || []).map(mapComment)
}

export async function createTicketComment(comment) {
  const current = getCurrentUser()
  const row = { ticket_id: comment.ticketId, user_id: comment.userId || current?.id || null, user_name: comment.userName || current?.name || 'Unknown', comment: comment.comment || comment.text || '' }
  if (isSupabaseConfigured && supabase) { try { const { data, error } = await supabase.from('ticket_comments').insert(row).select().single(); if (!error) return mapComment(data) } catch {} }
  if (LIVE) failLive('createTicketComment')
  const nc = { id: nextId('tc'), ...row, created_at: now() }
  _ticketComments.push(nc)
  return mapComment(nc)
}

export async function addTicketComment(ticketId, comment) {
  return createTicketComment({ ticketId, userId: comment.userId, userName: comment.userName, comment: comment.text || comment.comment || '' })
}

// ============================================================================
// AUDIT LOGS
// ============================================================================
const AUDIT_SKIP = new Set(['id', 'created_at', 'updated_at', 'created_by', 'label_json', 'password_hash'])
function auditText(v, fields) {
  if (v == null) return ''
  if (typeof v !== 'object') return String(v)
  const keys = (fields && fields.length ? fields : Object.keys(v)).filter(k => !AUDIT_SKIP.has(k) && v[k] != null && v[k] !== '')
  return keys.slice(0, 8).map(k => `${k.replace(/_/g, ' ')}: ${typeof v[k] === 'object' ? JSON.stringify(v[k]) : v[k]}`).join(' · ')
}
function mapAudit(l) {
  const user = _users.find(u => u.id === l.user_id)
  const name = l.user_name || l.users?.name || user?.name || 'System'
  return {
    id: l.id, userId: l.user_id, userName: name, performedBy: name, performedByUser: { name }, performedAt: l.created_at,
    action: l.action, entityType: l.entity_type, entityId: l.entity_id,
    oldValues: l.old_values, newValues: l.new_values,
    details: { oldValue: l.old_values, newValue: l.new_values, reason: l.reason },
    fieldName: (l.changed_fields || []).join(', ') || l.field_name || '', oldValue: auditText(l.old_values, l.changed_fields), newValue: auditText(l.new_values, l.changed_fields), reason: l.reason || '',
    ipAddress: l.ip_address || '', createdAt: l.created_at,
  }
}

export async function getAuditLogs(limit = 200) {
  const rows = await safe(() => supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit), () => [..._auditLogs].reverse().slice(0, limit), 'getAuditLogs')
  return (rows || []).map(mapAudit)
}

export async function createAuditLog(log) {
  await logAudit(log.action, log.entityType, log.entityId, log.oldValues, log.newValues, log.fieldName, log.reason)
}

// ============================================================================
// DASHBOARD & REPORTS
// ============================================================================
export async function getDashboardStats() {
  const batches = await getBatches()
  const dispatches = await getDispatches()
  const active = batches.filter(b => ['filling', 'ready', 'in_production'].includes(b.status))
  const totalDispatchedKg = dispatches.reduce((s, d) => s + (d.quantityKg || 0), 0)
  const withYield = batches.filter(b => b.status === 'completed' && b.yieldPct != null)
  return {
    totalBatches: batches.length,
    activeBatches: active.length,
    totalDispatchedKg,
    averageYieldPercent: withYield.length ? withYield.reduce((s, b) => s + b.totalYieldPercent, 0) / withYield.length : 0,
  }
}

export async function getDashboardKPIs() {
  const [stats, expenses, dispatches, workers, vendors, buyers, tickets, batches] = await Promise.all([getDashboardStats(), getExpenses(), getDispatches(), getWorkers(), getVendors(), getBuyers(), getTickets(), getBatches()])
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0)
  const totalRevenue = dispatches.reduce((s, d) => s + d.totalAmount, 0)
  const closed = batches.filter(b => b.status === 'completed' || b.status === 'dispatched')
  const totalInputKg = closed.reduce((s, b) => s + (b.productionInputKg || 0), 0)
  const totalOutputKg = closed.reduce((s, b) => s + (b.baggedKg || 0), 0)
  const stockOnHand = batches.filter(b => b.status !== 'completed' && b.status !== 'dispatched').reduce((s, b) => s + (b.inputKg || 0), 0)
  const wageEntries = await getWageEntries()
  const todayWages = wageEntries.filter(w => w.date === today()).reduce((s, w) => s + (w.amount || 0), 0)
  return {
    totalBatches: stats.totalBatches, activeBatches: stats.activeBatches,
    totalDispatchedKg: stats.totalDispatchedKg, averageYieldPercent: stats.averageYieldPercent,
    totalExpenses, totalRevenue, netProfit: totalRevenue - totalExpenses,
    totalWorkers: workers.length, totalVendors: vendors.length, totalBuyers: buyers.length,
    pendingTickets: tickets.filter(t => t.status === 'open').length,
    overdueDispatches: dispatches.filter(d => d.status === 'pending' || d.status === 'dispatched').length,
    totalInputKg, totalOutputKg,
    overallYield: totalInputKg > 0 ? (totalOutputKg / totalInputKg) * 100 : 0,
    revenue: totalRevenue, totalCosts: totalExpenses, grossProfit: totalRevenue - totalExpenses,
    avgCostPerKg: totalOutputKg > 0 ? totalExpenses / totalOutputKg : 0,
    stockOnHand, activeWorkers: workers.filter(w => w.isActive).length,
    totalWagesToday: todayWages, avgProductivity: 0, alerts: [],
  }
}

export async function getMonthlyDispatchData() {
  const dispatches = await getDispatches()
  const months = {}
  dispatches.forEach(d => { const m = (d.dispatchDate || '').slice(0, 7); if (m) { months[m] = months[m] || { month: m, kg: 0, revenue: 0 }; months[m].kg += d.quantityKg; months[m].revenue += d.totalAmount } })
  return Object.values(months)
}

export async function getMonthlyExpenseData() {
  const expenses = await getExpenses()
  const months = {}
  expenses.forEach(e => { const m = (e.date || '').slice(0, 7); if (m) { months[m] = months[m] || { month: m, amount: 0 }; months[m].amount += e.amount } })
  return Object.values(months)
}

export async function getBatchStatesOverview() {
  const batches = await getBatches()
  const states = {}
  batches.forEach(b => { states[b.currentState] = states[b.currentState] || { state: b.currentState, count: 0, kg: 0 }; states[b.currentState].count++; states[b.currentState].kg += b.currentWeight })
  return Object.values(states)
}

export async function getBatchPerformanceReport() {
  const batches = await getBatches()
  const allBags = await getBags()
  return batches.map(b => {
    const bags = allBags.filter(g => g.batchId === b.id)
    const baggedKg = bags.reduce((s, g) => s + (g.weightKg || 0), 0)
    return { batchNumber: b.batchNumber, lotNumber: b.lotNumber, inputKg: b.inputKg, outputKg: b.baggedKg, bagCount: b.bagCount, baggedKg: b.baggedKg, yieldPercent: b.yieldPct ?? 0, rating: b.rating, totalCost: b.costs.total, costPerKg: b.costPerKg, status: b.status }
  })
}

export async function getFinancialSummaryReport() {
  const [dispatches, expenses, lots] = await Promise.all([getDispatches(), getExpenses(), getLots()])
  const totalRevenue = dispatches.reduce((s, d) => s + d.totalAmount, 0)
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0)
  const totalPurchases = lots.reduce((s, l) => s + l.totalCost, 0)
  const receivables = dispatches.reduce((s, d) => s + (d.amountOutstanding || 0), 0)
  const payables = lots.reduce((s, l) => s + (l.totalCost - l.amountPaid), 0)
  return { totalRevenue, totalExpenses, totalPurchases, grossProfit: totalRevenue - totalExpenses - totalPurchases, receivables, payables }
}

export async function getProductionEfficiencyReport() {
  const stages = await getProductionStages()
  const byStage = {}
  stages.forEach(s => { byStage[s.stage] = byStage[s.stage] || { stage: s.stage, totalIn: 0, totalOut: 0, totalLoss: 0 }; byStage[s.stage].totalIn += s.weightIn || 0; byStage[s.stage].totalOut += s.weightOut || 0; byStage[s.stage].totalLoss += s.lossKg || 0 })
  return Object.values(byStage).map(s => ({ ...s, yieldPercent: s.totalIn > 0 ? (s.totalOut / s.totalIn) * 100 : 0 }))
}

export async function getVendorPerformanceReport() {
  const vendors = await getVendors()
  const lots = await getLots()
  return vendors.map(v => {
    const vLots = lots.filter(l => l.vendorId === v.id)
    const totalKg = vLots.reduce((s, l) => s + (l.actualKg || l.expectedKg || 0), 0)
    const totalCost = vLots.reduce((s, l) => s + l.totalCost, 0)
    return { vendorName: v.name, category: v.category, totalLots: vLots.length, totalKg, totalCost, avgPricePerKg: totalKg > 0 ? totalCost / totalKg : 0, reliabilityScore: v.reliabilityScore, avgDeliveryTime: 2.5 }
  })
}

export async function getProductionReport(_start, _end) {
  const [batches, stages] = await Promise.all([getBatches(), getProductionStages()])
  const closed = batches.filter(b => b.status === 'completed' || b.status === 'dispatched')
  const totalInput = closed.reduce((s, b) => s + (b.productionInputKg || 0), 0)
  const totalOutput = closed.reduce((s, b) => s + (b.baggedKg || 0), 0)
  const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0)
  const ratio = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null)
  const grind = stages.filter(s => s.stage === 'grinding' && closed.some(b => b.id === s.batchId))
  // Wet stages (washing) gain water, so only dry-to-dry ratios are meaningful
  const yieldByStage = {
    sorting: ratio(sum(closed, b => b.sortingOutputKg), sum(closed, b => b.unsortedLotsKg)),
    grinding: ratio(sum(grind, s => s.weightOut ?? s.weightIn), sum(grind, s => s.weightIn)),
    washing: null,
    drying: ratio(totalOutput, sum(grind, s => s.weightOut ?? s.weightIn)),
    bagging: ratio(totalOutput, sum(closed.filter(b => b.dryerOutputKg != null), b => b.dryerOutputKg)),
  }
  const reportBatches = batches.map(b => ({
    id: b.id, batchNumber: b.batchNumber, lotNumber: b.lotNumber, status: b.status, rating: b.rating,
    bagCount: b.bagCount, baggedKg: b.baggedKg,
    weights: { initialWeight: b.inputKg, finalDryFlakesWeight: b.baggedKg, groundFlakesWeight: b.weights.groundFlakes || 0, totalYieldPercent: b.yieldPct ?? 0 },
    costs: { costPerKg: b.costPerKg, total: b.costs.total },
  }))
  return { totalInput, totalOutput, yieldByStage, batches: reportBatches }
}
export async function getFinancialReport(_start, _end) { return getFinancialSummaryReport() }

// ============================================================================
// OFFLINE QUEUE
// ============================================================================
export function getOfflineQueue() { return _offlineQueue }
export function addToOfflineQueue(item) { _offlineQueue.push({ id: nextId('q'), ...item, createdAt: now() }) }
export function clearOfflineQueue() { _offlineQueue = [] }
export function getPendingQueueCount() { return _offlineQueue.length }
export async function syncOfflineQueue() { _offlineQueue = []; return { synced: 0, failed: 0 } }

// ============================================================================
// AUTH — Supabase Auth (e-mail + password, e-mail verification, invites)
// Demo mode: sample accounts held in memory.
// ============================================================================
function toUser(p, email = '') {
  return { id: p.id, email: p.email || email, name: p.name || email, role: p.role, phone: p.phone || '', isActive: !!p.is_active, lastLogin: p.last_login, createdAt: p.created_at }
}

export async function login(credentials) {
  if (LIVE) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: String(credentials.email).trim(), password: credentials.password })
    if (error) {
      if (/confirm/i.test(error.message)) throw new Error('Please open the verification e-mail we sent you, then sign in.')
      throw new Error('Wrong e-mail or password.')
    }
    const user = await getSessionUser()
    if (!user) { await supabase.auth.signOut(); throw new Error('Your account is waiting for the owner to activate it.') }
    supabase.rpc('touch_last_login').then(() => {})
    await logAudit('login', 'user', user.id)
    return user
  }
  const u = _users.find(x => x.email.toLowerCase() === String(credentials.email).toLowerCase().trim() && x.password === credentials.password)
  if (!u) throw new Error('Wrong e-mail or password.')
  if (!u.is_active) throw new Error('Your account is waiting for the owner to activate it.')
  u.last_login = now()
  const user = toUser(u)
  try { localStorage.setItem('ecorec_demo_user', JSON.stringify(user)) } catch {}
  await logAudit('login', 'user', u.id)
  return user
}

export async function getSessionUser() {
  if (LIVE) {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return null
    const { data: p } = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
    if (!p || !p.is_active) return null
    return toUser(p, session.user.email)
  }
  return getCurrentUser()
}

export async function logout() {
  if (LIVE) { await supabase.auth.signOut(); return }
  try { localStorage.removeItem('ecorec_demo_user') } catch {}
}

let _actAs = null   // demo seeding only
export function getCurrentUser() {
  if (_actAs) return _actAs
  if (LIVE) return _sessionUserCache
  try { const raw = localStorage.getItem('ecorec_demo_user'); return raw ? JSON.parse(raw) : null } catch { return null }
}
let _sessionUserCache = null
export function setSessionUserCache(u) { _sessionUserCache = u }

export async function sendPasswordReset(email) {
  if (LIVE) {
    const { error } = await supabase.auth.resetPasswordForEmail(String(email).trim(), { redirectTo: window.location.origin + '/login?reset=1' })
    if (error) throw new Error(friendlyError(error.message))
    return true
  }
  return true
}

export async function setNewPassword(password) {
  if (!password || password.length < 8) throw new Error('Use at least 8 characters.')
  if (LIVE) {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw new Error(friendlyError(error.message))
    await logAudit('change_password', 'user', getCurrentUser()?.id)
    return true
  }
  const me = getCurrentUser(); const u = _users.find(x => x.id === me?.id); if (u) u.password = password
  return true
}

export async function changePassword(_userId, oldPassword, newPassword) {
  const me = getCurrentUser()
  if (LIVE) {
    const { error } = await supabase.auth.signInWithPassword({ email: me.email, password: oldPassword })
    if (error) throw new Error('Your current password is wrong.')
    return setNewPassword(newPassword)
  }
  const u = _users.find(x => x.id === me?.id && x.password === oldPassword)
  if (!u) throw new Error('Your current password is wrong.')
  return setNewPassword(newPassword)
}

// ============================================================================
// USERS — the owner invites staff by e-mail; they verify and set a password
// ============================================================================
export async function getUsers() {
  const rows = await safe(() => supabase.from('profiles').select('*').order('created_at'), () => _users, 'users')
  return (rows || []).map(p => toUser(p))
}

export async function createUser(userData) {
  const payload = { email: String(userData.email).trim().toLowerCase(), name: userData.name, role: userData.role, phone: userData.phone || '' }
  if (!payload.email || !payload.name || !payload.role) throw new Error('Name, e-mail and role are required.')
  if (LIVE) {
    const { data, error } = await supabase.functions.invoke('invite-user', { body: { ...payload, redirectTo: window.location.origin + '/login?invite=1' } })
    if (error) {
      let msg = error.message
      try { const j = await error.context?.json?.(); msg = j?.error || msg } catch {}
      throw new Error(friendlyError(msg))
    }
    if (data?.error) throw new Error(data.error)
    return toUser(data.profile)
  }
  if (_users.some(u => u.email === payload.email)) throw new Error('A user with this e-mail already exists.')
  const nu = { id: nextId('u'), ...payload, password: 'welcome123', is_active: true, created_at: now(), last_login: null }
  _users.push(nu)
  await logAudit('invite', 'user', nu.id, null, payload)
  return toUser(nu)
}

export async function updateUser(id, updates) {
  const mapped = {}
  if (updates.name !== undefined) mapped.name = updates.name
  if (updates.role !== undefined) mapped.role = updates.role
  if (updates.phone !== undefined) mapped.phone = updates.phone
  if (updates.isActive !== undefined) mapped.is_active = updates.isActive
  if (LIVE) {
    const { data, error } = await supabase.from('profiles').update(mapped).eq('id', id).select().single()
    if (error) failLive('user')
    return toUser(data)
  }
  const me = getCurrentUser(); const u = _users.find(x => x.id === id)
  if (!u) return null
  if (id === me?.id && (mapped.role || mapped.is_active === false)) throw new Error('You cannot change your own role or status')
  if ((mapped.role === 'owner' || mapped.role === 'admin' || u.role === 'owner' || u.role === 'admin') && mapped.role && me?.role !== 'owner') throw new Error('Only the owner can grant or remove owner/admin access')
  Object.assign(u, mapped)
  await logAudit('update', 'user', id, null, mapped)
  return toUser(u)
}

export async function deleteUser(id) { return updateUser(id, { isActive: false }) }

// ============================================================================
// DEMO RULE ENGINE — mirrors the database rules so the preview behaves the
// same as the live system. LIVE mode never uses this.
// ============================================================================
function demoMe() { return getCurrentUser() || { id: 'system', name: 'System', role: 'owner' } }
function demoRequire(...roles) {
  const me = demoMe()
  if (!roles.includes(me.role)) throw new Error(`Not allowed: your role (${me.role}) cannot do this`)
  return me
}
function sNum(key, def) { const v = parseFloat(_settings[key]); return isNaN(v) ? def : v }
function r2(n) { return Math.round((Number(n) || 0) * 100) / 100 }
function nextDocNumber(list, field, prefix) {
  const base = `${prefix}-${new Date(now()).getFullYear()}-`
  const max = list.reduce((m, x) => { const s = String(x[field] || ''); return s.startsWith(base) ? Math.max(m, parseInt(s.slice(base.length)) || 0) : m }, 0)
  return base + String(max + 1).padStart(3, '0')
}
function demoAlert(type, severity, title, message, entityType = null, entityId = null, roles = ['owner', 'admin']) {
  _alerts.unshift({ id: nextId('alert'), created_at: now(), type, severity, title, message, entity_type: entityType, entity_id: entityId, target_roles: roles, read_by: [], resolved: false })
}
function floatBalanceDemo(buyerId) {
  const issued = _floats.filter(f => f.buyer_id === buyerId).reduce((s, f) => s + (f.kind === 'return' ? -Math.abs(f.amount) : f.amount), 0)
  const spent = _lots.filter(l => l.buyer_id === buyerId && l.payment_channel === 'cash_float' && l.status !== 'cancelled').reduce((s, l) => s + (l.amount_paid || 0), 0)
  return r2(issued - spent)
}

// ============================================================================
// PURCHASES (LOTS) — bought in the field; sorted or unsorted
// ============================================================================
function vendorName(id) { return _vendors.find(v => v.id === id)?.name }
function mapLot(l) {
  const vname = l.vendors?.name || vendorName(l.vendor_id) || 'Unknown'
  const bnum = l.batches?.batch_number || _batches.find(b => b.id === l.batch_id)?.batch_number || ''
  const field = Number(l.field_weight_kg ?? l.expected_kg) || 0
  return {
    id: l.id, lotNumber: l.lot_number, vendorId: l.vendor_id, vendorName: vname, vendor: { name: vname },
    purchaseDate: l.purchase_date, sortStatus: l.sort_status || 'unsorted', materialType: l.material_type || 'PET', grade: l.grade || '',
    buyerId: l.buyer_id, buyerName: l.buyer_name || '', fieldWeightKg: field, expectedKg: field,
    fieldLocation: l.field_location || '', scalePhotoUrl: l.scale_photo_url || '',
    pricePerKg: Number(l.price_per_kg) || 0, totalCost: Number(l.total_cost) || 0,
    paymentChannel: l.payment_channel || 'bank_transfer', amountPaid: Number(l.amount_paid) || 0, paymentStatus: l.payment_status || 'unpaid',
    balanceOwed: r2((Number(l.total_cost) || 0) - (Number(l.amount_paid) || 0)),
    paymentAccountNumber: l.payment_account_number || '', paymentAccountName: l.payment_account_name || '', paymentBankName: l.payment_bank_name || '',
    status: l.status, receivedKg: l.received_kg != null ? Number(l.received_kg) : null, actualKg: l.received_kg != null ? Number(l.received_kg) : (l.actual_kg ?? null),
    netWeight: l.received_kg != null ? Number(l.received_kg) : null, grossWeight: l.gross_weight, tareWeight: l.tare_weight,
    moisturePct: l.moisture_pct != null ? Number(l.moisture_pct) : null, contaminationPct: l.contamination_pct != null ? Number(l.contamination_pct) : null,
    payableKg: l.payable_kg != null ? Number(l.payable_kg) : null, varianceKg: l.variance_kg != null ? Number(l.variance_kg) : null, variancePct: l.variance_pct != null ? Number(l.variance_pct) : null,
    qcStatus: l.qc_status || 'pending', qcNotes: l.qc_notes || '', receivedAt: l.received_at, receivedByName: l.received_by_name || '',
    batchId: l.batch_id || null, batchNumber: bnum, notes: l.notes || '', createdBy: l.created_by, createdAt: l.created_at,
  }
}

export async function getLots() {
  const rows = await safe(() => supabase.from('lots').select('*, vendors(name), batches(batch_number)').order('created_at', { ascending: false }), () => _lots.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))), 'purchases')
  return (rows || []).map(mapLot)
}

export async function createLot(lot) {
  const row = {
    lot_number: '', vendor_id: lot.vendorId || null, purchase_date: lot.purchaseDate || today(),
    expected_kg: Number(lot.fieldWeightKg ?? lot.expectedKg) || 0, field_weight_kg: Number(lot.fieldWeightKg ?? lot.expectedKg) || 0,
    price_per_kg: Number(lot.pricePerKg) || 0, total_cost: 0, material_type: lot.materialType || 'PET', grade: lot.grade || '',
    sort_status: lot.sortStatus || 'unsorted', payment_channel: lot.paymentChannel || 'bank_transfer', amount_paid: Number(lot.amountPaid) || 0,
    payment_account_number: lot.paymentAccountNumber || '', payment_account_name: lot.paymentAccountName || '', payment_bank_name: lot.paymentBankName || '',
    field_location: lot.fieldLocation || '', field_gps: lot.fieldGps || '', scale_photo_url: lot.scalePhotoUrl || '', notes: lot.notes || '',
  }
  if (LIVE) {
    const { data, error } = await supabase.from('lots').insert(row).select('*, vendors(name)').single()
    if (error) failLive('purchase')
    return mapLot(data)
  }
  // demo — same rules as lots_before_insert()
  const me = demoRequire('owner', 'admin', 'procurement')
  if (!row.vendor_id) throw new Error('Choose the supplier (vendor) for this purchase')
  if (row.field_weight_kg <= 0) throw new Error('Enter the weight bought (kg)')
  const floor = sNum('price_floor_per_kg', 0), ceil = sNum('price_ceiling_per_kg', 0)
  if (floor > 0 && row.price_per_kg < floor) throw new Error(`Price ₦${row.price_per_kg}/kg is below the owner floor of ₦${floor}/kg`)
  if (ceil > 0 && row.price_per_kg > ceil) throw new Error(`Price ₦${row.price_per_kg}/kg is above the owner ceiling of ₦${ceil}/kg`)
  row.total_cost = r2(row.field_weight_kg * row.price_per_kg)
  if (row.amount_paid > row.total_cost) throw new Error(`Amount paid (₦${row.amount_paid}) is more than the purchase value (₦${row.total_cost})`)
  const buyerId = (lot.buyerId && ['owner', 'admin'].includes(me.role)) ? lot.buyerId : me.id
  if (row.payment_channel === 'cash_float' && row.amount_paid > 0) {
    const bal = floatBalanceDemo(buyerId)
    if (row.amount_paid > bal) throw new Error(`Cash float balance is ₦${bal.toLocaleString()} — cannot pay ₦${row.amount_paid.toLocaleString()} from float`)
  }
  const saved = { id: nextId('l'), ...row, lot_number: nextDocNumber(_lots, 'lot_number', 'LOT'), buyer_id: buyerId,
    buyer_name: _users.find(u => u.id === buyerId)?.name || me.name, status: 'in_transit', qc_status: 'pending', batch_id: null, received_kg: null,
    payment_status: row.amount_paid <= 0 ? 'unpaid' : row.amount_paid >= row.total_cost ? 'paid' : 'partial', created_by: me.id, created_at: now() }
  _lots.push(saved)
  await logAudit('insert', 'lots', saved.id, null, { lot_number: saved.lot_number, field_weight_kg: saved.field_weight_kg, price_per_kg: saved.price_per_kg })
  return mapLot(saved)
}

export async function updateLot(id, updates) {
  const mapped = {}
  if (updates.amountPaid !== undefined) mapped.amount_paid = Number(updates.amountPaid) || 0
  if (updates.paymentChannel !== undefined) mapped.payment_channel = updates.paymentChannel
  if (updates.paymentAccountNumber !== undefined) mapped.payment_account_number = updates.paymentAccountNumber
  if (updates.paymentAccountName !== undefined) mapped.payment_account_name = updates.paymentAccountName
  if (updates.paymentBankName !== undefined) mapped.payment_bank_name = updates.paymentBankName
  if (updates.notes !== undefined) mapped.notes = updates.notes
  if (updates.status === 'cancelled') mapped.status = 'cancelled'
  if (LIVE) {
    const { data, error } = await supabase.from('lots').update(mapped).eq('id', id).select('*, vendors(name), batches(batch_number)').single()
    if (error) failLive('purchase')
    return mapLot(data)
  }
  const me = demoRequire('owner', 'admin', 'procurement', 'finance')
  const l = _lots.find(x => x.id === id); if (!l) return null
  if (l.status === 'received' && mapped.status === 'cancelled' && me.role !== 'owner') throw new Error('This purchase has been received at the factory and is locked. Ask the owner to correct it.')
  if ((mapped.amount_paid ?? l.amount_paid) > l.total_cost) throw new Error('Amount paid is more than the purchase value')
  Object.assign(l, mapped)
  l.payment_status = l.amount_paid <= 0 ? 'unpaid' : l.amount_paid >= l.total_cost ? 'paid' : 'partial'
  await logAudit('update', 'lots', id, null, mapped)
  return mapLot(l)
}
export async function updateLotPayment(id, amountPaid) { return updateLot(id, { amountPaid }) }
export async function deleteLot(id) { return updateLot(id, { status: 'cancelled' }) }
export async function getUndeliveredLots() { return (await getLots()).filter(l => l.status === 'in_transit' || l.status === 'pending') }

// ============================================================================
// GATE RECEIPT — weigh, sample, compare, drop into batch (one transaction)
// ============================================================================
export async function receiveLot(r) {
  const args = {
    p_lot_id: r.lotId, p_gross_kg: Number(r.grossKg), p_tare_kg: Number(r.tareKg),
    p_sample_wet_kg: r.sampleWetKg ? Number(r.sampleWetKg) : null, p_sample_dry_kg: r.sampleDryKg ? Number(r.sampleDryKg) : null,
    p_contamination_pct: Number(r.contaminationPct) || 0, p_vehicle: r.vehicleNumber || null, p_driver: r.driverName || null,
    p_driver_phone: r.driverPhone || null, p_storage: r.storageLocation || null, p_notes: r.notes || null,
  }
  if (LIVE) {
    const { data, error } = await supabase.rpc('receive_lot', args)
    if (error) failLive('goods receipt')
    return data
  }
  const me = demoRequire('owner', 'admin', 'warehouse_officer', 'procurement')
  const l = _lots.find(x => x.id === args.p_lot_id)
  if (!l) throw new Error('Purchase not found')
  if (l.status === 'received') throw new Error(`Purchase ${l.lot_number} was already received`)
  if (l.status === 'cancelled') throw new Error(`Purchase ${l.lot_number} was cancelled`)
  if (l.buyer_id === me.id && me.role !== 'owner') throw new Error('You bought this lot, so someone else must weigh it in at the gate')
  const net = r2(args.p_gross_kg - args.p_tare_kg)
  if (!(net > 0)) throw new Error('Net weight must be more than zero (loaded − empty)')
  let moist = 0
  if (args.p_sample_wet_kg > 0 && args.p_sample_dry_kg > 0) {
    if (args.p_sample_dry_kg > args.p_sample_wet_kg) throw new Error('Dry sample cannot weigh more than the wet sample')
    moist = r2(100 * (args.p_sample_wet_kg - args.p_sample_dry_kg) / args.p_sample_wet_kg)
  }
  const tol = sNum('weight_tolerance_pct', 2), allow = sNum('moisture_allowance_pct', 5)
  const payable = r2(net * (1 - Math.max(0, moist - allow) / 100) * (1 - args.p_contamination_pct / 100))
  const field = Number(l.field_weight_kg ?? l.expected_kg)
  const varKg = r2(field - net), varPct = r2(100 * varKg / field)
  const flags = []
  if (varPct > tol) flags.push(`Short by ${varKg} kg (${varPct}%) against weight paid for in the field`)
  if (moist > sNum('moisture_max_pct', 15)) flags.push(`Moisture ${moist}% is above the limit`)
  if (args.p_contamination_pct > sNum('contamination_max_pct', 10)) flags.push(`Contamination ${args.p_contamination_pct}% is above the limit`)
  const grn = { id: nextId('grn'), grn_number: nextDocNumber(_grns, 'grn_number', 'GRN'), lot_id: l.id, vendor_id: l.vendor_id, grn_date: today(),
    material_type: l.material_type, grade: l.grade, gross_weight: args.p_gross_kg, tare_weight: args.p_tare_kg, net_weight: net,
    sample_wet_weight: args.p_sample_wet_kg, sample_dry_weight: args.p_sample_dry_kg, moisture_content: moist, foreign_particles: args.p_contamination_pct,
    price_per_kg: l.price_per_kg, total_cost: l.total_cost, payment_status: l.payment_status, amount_paid: l.amount_paid,
    vehicle_number: args.p_vehicle, driver_name: args.p_driver, driver_phone: args.p_driver_phone,
    notes: [args.p_storage, args.p_notes].filter(Boolean).join(' · '), created_by: me.id, created_at: now() }
  _grns.push(grn)
  Object.assign(l, { status: 'received', received_kg: net, actual_kg: net, gross_weight: args.p_gross_kg, tare_weight: args.p_tare_kg, moisture_pct: moist,
    contamination_pct: args.p_contamination_pct, payable_kg: payable, variance_kg: varKg, variance_pct: varPct, received_at: now(), received_by: me.id,
    received_by_name: me.name, qc_status: flags.length ? 'flagged' : 'ok', qc_notes: flags.join('; ') })
  if (flags.length) demoAlert('lot_qc', varPct > tol * 2 ? 'critical' : 'high', `Delivery ${l.lot_number} flagged`,
    `${l.lot_number} — bought by ${l.buyer_name || '?'} from ${vendorName(l.vendor_id) || '?'}. ${flags.join('; ')}`, 'lot', l.id, ['owner', 'admin', 'procurement'])
  const b = demoAssignLotToBatch(l)
  await logAudit('receive', 'lots', l.id, null, { grn: grn.grn_number, net_kg: net, batch: b.batch_number })
  return { lot_number: l.lot_number, grn_number: grn.grn_number, net_kg: net, moisture_pct: moist, payable_kg: payable, variance_kg: varKg, variance_pct: varPct,
    flags, batch_id: b.id, batch_number: b.batch_number, batch_input_kg: b.input_kg, batch_target_kg: b.target_kg, batch_complete: b.status === 'ready' }
}

function demoAssignLotToBatch(l) {
  const mat = l.material_type || 'PET'
  let b = _batches.filter(x => x.status === 'filling' && (x.material_type || 'PET') === mat).sort((a, c) => String(a.opened_at).localeCompare(String(c.opened_at)))[0]
  if (!b) {
    b = { id: nextId('batch'), batch_number: nextDocNumber(_batches, 'batch_number', 'B'), material_type: mat, target_kg: sNum('batch_target_kg', 5000), status: 'filling',
      current_state: 'unsorted_pet', input_kg: 0, initial_weight: 0, lot_count: 0, sorted_lots_kg: 0, unsorted_lots_kg: 0, sorting_output_kg: 0, sorting_waste_kg: 0,
      production_input_kg: 0, dryer_output_kg: null, bagged_kg: 0, bag_count: 0, ground_flakes_weight: 0, washed_flakes_weight: 0, final_dry_flakes_weight: 0,
      material_cost: 0, labour_cost: 0, logistics_cost: 0, handling_cost: 0, other_cost: 0, opened_at: now(), created_at: now(), updated_at: now() }
    _batches.push(b)
  }
  _tolls.push({ id: nextId('toll'), toll_number: nextDocNumber(_tolls, 'toll_number', 'TOLL'), lot_id: l.id, batch_id: b.id, kg: l.received_kg,
    fill_percent: r2(100 * l.received_kg / b.target_kg), status: 'assigned', created_at: now() })
  l.batch_id = b.id
  b.input_kg = r2(b.input_kg + l.received_kg); b.initial_weight = b.input_kg; b.lot_count += 1; b.lot_id = b.lot_id || l.id
  if (l.sort_status === 'sorted') { b.sorted_lots_kg = r2(b.sorted_lots_kg + l.received_kg); b.production_input_kg = r2(b.production_input_kg + l.received_kg) }
  else b.unsorted_lots_kg = r2(b.unsorted_lots_kg + l.received_kg)
  b.material_cost = r2((b.material_cost || 0) + (l.total_cost || 0)); b.updated_at = now()
  if (b.input_kg >= b.target_kg) {
    b.status = 'ready'; b.filled_at = now()
    demoAlert('batch_ready', 'info', 'Batch complete', `Batch ${b.batch_number} is complete at ${b.input_kg} kg from ${b.lot_count} lots and is ready for production.`, 'batch', b.id, ['owner', 'admin', 'production_supervisor', 'sorting_supervisor'])
  }
  return b
}

// Legacy name used by older screens
export async function createGRN(grn) {
  return receiveLot({ lotId: grn.lotId, grossKg: grn.grossWeight, tareKg: grn.tareWeight, sampleWetKg: grn.sampleWetWeight, sampleDryKg: grn.sampleDryWeight,
    contaminationPct: grn.foreignParticles, vehicleNumber: grn.vehicleNumber, driverName: grn.driverName, driverPhone: grn.driverPhone, notes: grn.notes })
}

function mapGrn(g) {
  const lot = g.lots || _lots.find(l => l.id === g.lot_id) || {}
  const vname = g.vendors?.name || vendorName(g.vendor_id) || 'Unknown'
  return {
    id: g.id, grnNumber: g.grn_number, lotId: g.lot_id, lotNumber: lot.lot_number || '', vendorId: g.vendor_id, vendorName: vname,
    receiptDate: g.grn_date, grnDate: g.grn_date, materialType: g.material_type || '', grade: g.grade || '',
    grossWeight: Number(g.gross_weight) || 0, tareWeight: Number(g.tare_weight) || 0, netWeight: Number(g.net_weight) || 0, totalKg: Number(g.net_weight) || 0,
    sampleWetWeight: g.sample_wet_weight, sampleDryWeight: g.sample_dry_weight, moistureContent: Number(g.moisture_content) || 0, foreignParticles: Number(g.foreign_particles) || 0,
    pricePerKg: Number(g.price_per_kg) || 0, totalAmount: Number(g.total_cost) || 0, totalCost: Number(g.total_cost) || 0,
    paymentStatus: g.payment_status || 'unpaid', amountPaid: Number(g.amount_paid) || 0, paymentDate: g.paid_date, paymentMethod: g.payment_method || '',
    paidIntoAccount: g.paid_into_account || '', accountName: g.account_name || '', vehicleNumber: g.vehicle_number || '', driverName: g.driver_name || '', driverPhone: g.driver_phone || '',
    fieldWeightKg: lot.field_weight_kg != null ? Number(lot.field_weight_kg) : null, variancePct: lot.variance_pct != null ? Number(lot.variance_pct) : null,
    qcStatus: lot.qc_status || '', batchNumber: lot.batches?.batch_number || _batches.find(b => b.id === lot.batch_id)?.batch_number || '',
    notes: g.notes || '', createdBy: g.created_by, createdAt: g.created_at,
  }
}
export async function getGRNs() {
  const rows = await safe(() => supabase.from('grns').select('*, vendors(name), lots(lot_number, field_weight_kg, variance_pct, qc_status, batch_id, batches(batch_number))').order('created_at', { ascending: false }),
    () => _grns.slice().reverse(), 'goods receipts')
  return (rows || []).map(mapGrn)
}
export async function updateGRN(id, updates) {
  const g = (await getGRNs()).find(x => x.id === id)
  if (g?.lotId && updates.amountPaid !== undefined) await updateLot(g.lotId, { amountPaid: updates.amountPaid })
  return g
}
export async function deleteGRN() { throw new Error('Goods receipts cannot be deleted. Ask the owner to correct the purchase.') }

// ============================================================================
// BATCHES — filled automatically; lots never split
// ============================================================================
function mapBatch(b) {
  const lots = _lots.filter(l => l.batch_id === b.id)
  const yieldPct = b.yield_pct != null ? Number(b.yield_pct) : null
  const st = b.status === 'active' ? 'in_production' : b.status
  return {
    id: b.id, batchNumber: b.batch_number, status: st, rating: b.rating || null, materialType: b.material_type || 'PET',
    targetKg: Number(b.target_kg) || sNum('batch_target_kg', 5000), inputKg: Number(b.input_kg ?? b.initial_weight) || 0, lotCount: Number(b.lot_count) || lots.length,
    fillPct: Math.min(100, r2(100 * (Number(b.input_kg ?? b.initial_weight) || 0) / (Number(b.target_kg) || sNum('batch_target_kg', 5000)))),
    sortedLotsKg: Number(b.sorted_lots_kg) || 0, unsortedLotsKg: Number(b.unsorted_lots_kg) || 0,
    sortingOutputKg: Number(b.sorting_output_kg) || 0, sortingWasteKg: Number(b.sorting_waste_kg) || 0, productionInputKg: Number(b.production_input_kg) || 0,
    dryerOutputKg: b.dryer_output_kg != null ? Number(b.dryer_output_kg) : null, baggedKg: Number(b.bagged_kg) || 0, bagCount: Number(b.bag_count) || 0,
    driedKg: Number(b.dryer_output_kg) || 0, remainingKg: Math.max(0, r2((Number(b.production_input_kg) || 0) - (Number(b.dryer_output_kg) || 0))),
    toBagKg: Math.max(0, r2((Number(b.dryer_output_kg) || 0) - (Number(b.bagged_kg) || 0))),
    yieldPct, unaccountedKg: b.unaccounted_kg != null ? Number(b.unaccounted_kg) : null,
    openedAt: b.opened_at || b.created_at, filledAt: b.filled_at, productionStartedAt: b.production_started_at, closedAt: b.closed_at, closedByName: b.closed_by_name || '',
    notes: b.notes || '',
    // fields older screens read
    lotId: b.lot_id, lotNumber: lots[0]?.lot_number || '', initialWeight: Number(b.input_kg ?? b.initial_weight) || 0,
    currentWeight: Number(b.bagged_kg) || Number(b.production_input_kg) || Number(b.input_kg) || 0, currentState: b.current_state,
    weights: { unsortedPet: Number(b.unsorted_lots_kg) || 0, sortedPet: Number(b.sorting_output_kg) + Number(b.sorted_lots_kg) || 0, caps: 0, labels: 0,
      groundFlakes: Number(b.ground_flakes_weight) || 0, washedFlakes: Number(b.washed_flakes_weight) || 0, finalDryFlakes: Number(b.bagged_kg) || 0, rejects: Number(b.sorting_waste_kg) || 0 },
    totalYield: yieldPct || 0, totalYieldPercent: yieldPct || 0,
    costs: { materials: Number(b.material_cost) || 0, labour: Number(b.labour_cost) || 0, logistics: Number(b.logistics_cost) || 0, handling: Number(b.handling_cost) || 0, utilities: 0, other: Number(b.other_cost) || 0,
      total: (Number(b.material_cost) || 0) + (Number(b.labour_cost) || 0) + (Number(b.logistics_cost) || 0) + (Number(b.handling_cost) || 0) + (Number(b.other_cost) || 0) },
    costPerKg: Number(b.bagged_kg) > 0 ? r2((Number(b.material_cost) || 0) / Number(b.bagged_kg)) : 0, moistureContent: Number(b.moisture_content) || 0,
    createdAt: b.created_at, updatedAt: b.updated_at,
  }
}
export async function getBatches() {
  const rows = await safe(() => supabase.from('batches').select('*').order('created_at', { ascending: false }), () => _batches.slice().reverse(), 'batches')
  return (rows || []).map(mapBatch)
}
export async function getBatchDetail(id) {
  if (LIVE) {
    const [b, lots, sorting, stages, bags] = await Promise.all([
      supabase.from('batches').select('*').eq('id', id).single(),
      supabase.from('lots').select('*, vendors(name)').eq('batch_id', id).order('received_at'),
      supabase.from('sorting_entries').select('*, workers(name)').eq('batch_id', id).order('created_at'),
      supabase.from('production_stages').select('*').eq('batch_id', id).order('created_at'),
      supabase.from('bags').select('*').eq('batch_id', id).order('seq'),
    ])
    for (const r of [b, lots, sorting, stages, bags]) if (r.error) reportReadError('batch detail', r.error)
    return { batch: b.data ? mapBatch(b.data) : null, lots: (lots.data || []).map(mapLot), sorting: (sorting.data || []).map(mapSorting), stages: (stages.data || []).map(mapStage), bags: (bags.data || []).map(mapBag) }
  }
  const b = _batches.find(x => x.id === id)
  return { batch: b ? mapBatch(b) : null, lots: _lots.filter(l => l.batch_id === id).map(mapLot), sorting: _sortingEntries.filter(s => s.batch_id === id).map(mapSorting),
    stages: _productionStages.filter(s => s.batch_id === id).map(mapStage), bags: _bags.filter(g => g.batch_id === id).sort((a, c) => (a.seq || 0) - (c.seq || 0)).map(mapBag) }
}
export async function createBatch() { throw new Error('Batches are created automatically when goods are received at the gate.') }
export async function updateBatch(id, updates) {
  const mapped = {}
  ;['notes'].forEach(k => { if (updates[k] !== undefined) mapped[k] = updates[k] })
  const costMap = { labourCost: 'labour_cost', logisticsCost: 'logistics_cost', handlingCost: 'handling_cost', otherCost: 'other_cost' }
  Object.entries(costMap).forEach(([k, c]) => { if (updates[k] !== undefined) mapped[c] = updates[k] })
  if (!Object.keys(mapped).length) return null
  if (LIVE) { const { data, error } = await supabase.from('batches').update(mapped).eq('id', id).select().single(); if (error) failLive('batch'); return mapBatch(data) }
  const b = _batches.find(x => x.id === id); if (b) Object.assign(b, mapped); return b ? mapBatch(b) : null
}
export async function deleteBatch() { throw new Error('Batches cannot be deleted — they are the record of where material went.') }
export async function closeBatchFilling(batchId, reason) {
  if (LIVE) { const { error } = await supabase.rpc('close_batch_filling', { p_batch_id: batchId, p_reason: reason }); if (error) failLive('batch'); return true }
  demoRequire('owner')
  if (!reason) throw new Error('Give a reason for closing the batch early')
  const b = _batches.find(x => x.id === batchId)
  if (!b || b.status !== 'filling') throw new Error('Only a filling batch can be closed early')
  b.status = 'ready'; b.filled_at = now(); b.notes = [b.notes, 'Closed early: ' + reason].filter(Boolean).join(' | ')
  return true
}

function mapToll(t) {
  const lot = t.lots || _lots.find(l => l.id === t.lot_id) || {}
  const b = t.batches || _batches.find(x => x.id === t.batch_id) || {}
  return { id: t.id, tollNumber: t.toll_number, lotId: t.lot_id, lotNumber: lot.lot_number || '', batchId: t.batch_id, batchNumber: b.batch_number || '', kg: Number(t.kg) || 0, weightKg: Number(t.kg) || 0, fillPercent: Number(t.fill_percent) || 0, status: t.status, createdAt: t.created_at }
}
export async function getTolls() {
  const rows = await safe(() => supabase.from('tolls').select('*, lots(lot_number), batches(batch_number)').order('created_at', { ascending: false }), () => _tolls.slice().reverse(), 'tolls')
  return (rows || []).map(mapToll)
}
export async function createToll() { throw new Error('Tolls are created automatically when goods are received.') }
export async function assignTollToBatch() { throw new Error('Lots are assigned to batches automatically when received.') }

// ============================================================================
// SORTING (yard) — rolls up into the batch
// ============================================================================
function mapSorting(s) {
  const w = s.workers || _workers.find(x => x.id === s.worker_id) || {}
  const b = _batches.find(x => x.id === s.batch_id)
  return { id: s.id, batchId: s.batch_id, batchNumber: b?.batch_number || '', workerId: s.worker_id, workerName: w.name || 'Unknown', kgSorted: Number(s.kg_sorted) || 0,
    wasteKg: Number(s.waste_kg) || 0, wageAmount: Number(s.wage_amount) || 0, date: s.date, notes: s.notes || '', accountNumber: s.account_number || '',
    paymentTiming: s.payment_timing || 'pending', paymentStatus: s.payment_status || 'unpaid', amountPaid: Number(s.amount_paid) || 0, createdAt: s.created_at }
}
export async function getSortingEntries() {
  const rows = await safe(() => supabase.from('sorting_entries').select('*, workers(name)').order('created_at', { ascending: false }), () => _sortingEntries.slice().reverse(), 'sorting entries')
  return (rows || []).map(mapSorting)
}
export async function createSortingEntry(entry) {
  const row = { batch_id: entry.batchId, worker_id: entry.workerId, kg_sorted: Number(entry.kgSorted) || 0, waste_kg: Number(entry.wasteKg) || 0,
    wage_amount: Number(entry.wageAmount) || 0, date: entry.date || today(), notes: entry.notes || '', account_number: entry.accountNumber || '',
    payment_timing: entry.paymentTiming || 'pending', payment_status: entry.paymentStatus || 'unpaid', amount_paid: entry.paymentStatus === 'paid' ? (Number(entry.wageAmount) || 0) : 0 }
  if (!row.batch_id) throw new Error('Choose the batch being sorted')
  if (!(row.kg_sorted > 0)) throw new Error('Enter the kg sorted')
  if (LIVE) {
    const { data, error } = await supabase.from('sorting_entries').insert(row).select('*, workers(name)').single()
    if (error) failLive('sorting entry')
    return mapSorting(data)
  }
  demoRequire('owner', 'admin', 'sorting_supervisor', 'warehouse_officer')
  const b = _batches.find(x => x.id === row.batch_id)
  if (!b || !['filling', 'ready', 'in_production'].includes(b.status)) throw new Error('Sorting can only be recorded on a batch that is filling, ready or in production')
  const saved = { id: nextId('s'), ...row, created_at: now() }
  _sortingEntries.push(saved)
  const all = _sortingEntries.filter(s => s.batch_id === b.id)
  b.sorting_output_kg = r2(all.reduce((s, x) => s + x.kg_sorted, 0)); b.sorting_waste_kg = r2(all.reduce((s, x) => s + (x.waste_kg || 0), 0))
  b.production_input_kg = r2(b.sorted_lots_kg + b.sorting_output_kg); b.labour_cost = r2((b.labour_cost || 0) + row.wage_amount)
  const w = _workers.find(x => x.id === row.worker_id); if (w) { w.total_kg_sorted = r2((w.total_kg_sorted || 0) + row.kg_sorted); w.total_wages_earned = r2((w.total_wages_earned || 0) + row.wage_amount) }
  await logAudit('insert', 'sorting_entries', saved.id, null, { batch: b.batch_number, kg_sorted: row.kg_sorted })
  return mapSorting(saved)
}

// ============================================================================
// PRODUCTION — batch by batch; stages in order; dryer-line bag labels
// ============================================================================
function mapStage(s) {
  const b = _batches.find(x => x.id === s.batch_id)
  return { id: s.id, batchId: s.batch_id, batchNumber: b?.batch_number || '', stage: s.stage, weightIn: Number(s.weight_in) || 0, weightOut: s.weight_out != null ? Number(s.weight_out) : null,
    moistureIn: s.moisture_in, moistureOut: s.moisture_out, lossKg: Number(s.loss_kg) || 0, lossPercent: Number(s.loss_percent) || 0,
    yieldPercent: s.weight_in > 0 && s.weight_out != null ? r2(100 * s.weight_out / s.weight_in) : null, operatorName: s.operator_name || '', machineId: s.machine_id || '',
    startTime: s.start_time, endTime: s.end_time, done: true, qualityCheck: s.quality_check || 'pending', notes: s.notes || '', recordedByName: s.recorded_by_name || '', createdAt: s.created_at }
}
export async function getProductionStages(batchId = null) {
  const rows = await safe(() => batchId ? supabase.from('production_stages').select('*').eq('batch_id', batchId).order('created_at') : supabase.from('production_stages').select('*').order('created_at', { ascending: false }),
    () => batchId ? _productionStages.filter(s => s.batch_id === batchId) : _productionStages.slice().reverse(), 'production stages')
  return (rows || []).map(mapStage)
}
const STAGE_RANK = { grinding: 1, washing: 2, drying: 3 }
export async function recordStage(st) {
  const args = { p_batch_id: st.batchId, p_stage: st.stage, p_weight_in: Number(st.weightIn) || 0, p_weight_out: st.weightOut !== '' && st.weightOut != null ? Number(st.weightOut) : null,
    p_moisture_in: st.moistureIn !== '' && st.moistureIn != null ? Number(st.moistureIn) : null, p_moisture_out: st.moistureOut !== '' && st.moistureOut != null ? Number(st.moistureOut) : null,
    p_operator: st.operatorName || null, p_machine: st.machineId || null, p_qc: st.qualityCheck || 'pending', p_notes: st.notes || null }
  if (LIVE) { const { data, error } = await supabase.rpc('record_stage', args); if (error) failLive('production stage'); return data }
  const me = demoRequire('owner', 'admin', 'production_supervisor')
  if (!STAGE_RANK[args.p_stage]) throw new Error('Stage must be grinding, washing or drying (bags are recorded on the dryer line)')
  const b = _batches.find(x => x.id === args.p_batch_id); if (!b) throw new Error('Batch not found')
  if (!['ready', 'in_production'].includes(b.status)) throw new Error(`Batch ${b.batch_number} is ${b.status}. Only a complete (ready) batch can go into production.`)
  if (_settings.one_batch_at_a_time !== 'false') {
    const busy = _batches.find(x => x.status === 'in_production' && x.id !== b.id)
    if (busy) throw new Error(`Batch ${busy.batch_number} is still on the line. Close it before starting ${b.batch_number}.`)
  }
  if (b.unsorted_lots_kg > 0 && !(b.sorting_output_kg > 0)) throw new Error(`Batch ${b.batch_number} has ${b.unsorted_lots_kg} kg of unsorted material. Record sorting before production.`)
  const last = Math.max(0, ..._productionStages.filter(s => s.batch_id === b.id).map(s => STAGE_RANK[s.stage] || 0))
  if (STAGE_RANK[args.p_stage] > last + 1) throw new Error(`Record ${['grinding', 'washing', 'drying'][last]} before ${args.p_stage}`)
  if (args.p_stage === 'drying') {
    if (!(args.p_weight_out > 0)) throw new Error('Enter the dry weight that came out of this drying cycle')
    if ((b.dryer_output_kg || 0) + args.p_weight_out > b.production_input_kg) throw new Error(`Dried total (${r2((b.dryer_output_kg || 0) + args.p_weight_out)} kg) would be more than the sorted PET in batch ${b.batch_number} (${b.production_input_kg} kg). Check the scale.`)
  } else if (!(args.p_weight_in > 0)) throw new Error('Enter the weight going into the machine')
  if (args.p_stage === 'grinding') {
    const ground = _productionStages.filter(s => s.batch_id === b.id && s.stage === 'grinding').reduce((s, x) => s + x.weight_in, 0)
    if (ground + args.p_weight_in > b.production_input_kg * 1.01) throw new Error(`Grinder input (${ground + args.p_weight_in} kg in total) is more than the sorted material in this batch (${b.production_input_kg} kg)`)
  }
  const out = args.p_weight_out
  const loss = args.p_weight_in > 0 ? Math.max(0, args.p_weight_in - (out ?? args.p_weight_in)) : 0
  const saved = { id: nextId('ps'), batch_id: b.id, stage: args.p_stage, weight_in: args.p_weight_in > 0 ? args.p_weight_in : null, weight_out: out, moisture_in: args.p_moisture_in, moisture_out: args.p_moisture_out,
    loss_kg: r2(loss), loss_percent: args.p_weight_in > 0 ? r2(100 * loss / args.p_weight_in) : 0, operator_name: args.p_operator, machine_id: args.p_machine, start_time: now(), end_time: now(),
    quality_check: args.p_qc, notes: args.p_notes, recorded_by: me.id, recorded_by_name: me.name, created_at: now() }
  _productionStages.push(saved)
  b.status = 'in_production'; b.production_started_at = b.production_started_at || now()
  if (args.p_stage === 'grinding') { b.ground_flakes_weight = r2((b.ground_flakes_weight || 0) + (out ?? args.p_weight_in)); b.current_state = 'ground_flakes' }
  if (args.p_stage === 'washing') { b.washed_flakes_weight = r2((b.washed_flakes_weight || 0) + (out || 0)); b.current_state = 'washed_flakes' }
  if (args.p_stage === 'drying') { if (out != null) b.dryer_output_kg = r2((b.dryer_output_kg || 0) + out); b.current_state = 'final_dry_flakes' }
  if (args.p_moisture_out != null) b.moisture_content = args.p_moisture_out
  if (args.p_qc === 'fail') demoAlert('stage_qc_fail', 'high', `QC fail on ${b.batch_number}`, `${args.p_stage} stage failed QC on batch ${b.batch_number}. Operator: ${args.p_operator || '?'}. ${args.p_notes || ''}`, 'batch', b.id, ['owner', 'admin', 'production_supervisor'])
  await logAudit('insert', 'production_stages', saved.id, null, { batch: b.batch_number, stage: args.p_stage, weight_in: args.p_weight_in, weight_out: out })
  return saved.id
}
export async function createProductionStage(stage) { return recordStage(stage) }
export async function updateProductionStage() { throw new Error('Production records cannot be edited. Record a correction run or raise a ticket for the owner.') }

function mapBag(g) {
  const b = _batches.find(x => x.id === g.batch_id)
  return { id: g.id, bagNumber: g.bag_number, seq: g.seq, batchId: g.batch_id, batchNumber: g.label_json?.batch_number || b?.batch_number || '', weightKg: Number(g.weight_kg) || 0,
    moisturePct: g.moisture_pct, operatorName: g.operator_name || '', label: g.label_json || null, qrCode: g.qr_code || g.bag_number, barcode: g.barcode || g.bag_number,
    printed: !!g.printed, reprintCount: g.reprint_count || 0, voided: !!g.voided, voidReason: g.void_reason || '', dispatched: !!g.dispatched, dispatchId: g.dispatch_id || null, createdAt: g.created_at }
}
export async function getBags(batchId = null) {
  const rows = await safe(() => batchId ? supabase.from('bags').select('*').eq('batch_id', batchId).order('seq') : supabase.from('bags').select('*').order('created_at', { ascending: false }),
    () => batchId ? _bags.filter(g => g.batch_id === batchId) : _bags.slice().reverse(), 'bags')
  return (rows || []).map(mapBag)
}
export async function createBagLabel(batchId, weightKg, operatorName, moisturePct) {
  const args = { p_batch_id: batchId, p_weight_kg: Number(weightKg), p_operator: operatorName || null, p_moisture_pct: moisturePct !== '' && moisturePct != null ? Number(moisturePct) : null }
  if (LIVE) { const { data, error } = await supabase.rpc('create_bag', args); if (error) failLive('bag'); return data }
  const me = demoRequire('owner', 'admin', 'production_supervisor')
  if (!(args.p_weight_kg > 0) || args.p_weight_kg > 100) throw new Error('Bag weight must be between 0 and 100 kg')
  const b = _batches.find(x => x.id === batchId)
  if (!b || b.status !== 'in_production') throw new Error(`Batch ${b?.batch_number || ''} is not on the production line`)
  if (!_productionStages.some(s => s.batch_id === b.id && s.stage === 'drying')) throw new Error(`Record a drying cycle on ${b.batch_number} before bagging`)
  if (b.bagged_kg + args.p_weight_kg > (b.dryer_output_kg || 0) + sNum('bag_tolerance_kg', 2)) throw new Error(`Bags (${r2(b.bagged_kg + args.p_weight_kg)} kg) would be more than the dried output recorded (${b.dryer_output_kg || 0} kg). Record the drying cycle first.`)
  const n = (b.bag_count || 0) + 1, bagNo = `${b.batch_number}-${String(n).padStart(3, '0')}`
  const d = new Date(now())
  const label = { bag_number: bagNo, batch_number: b.batch_number, seq: n, weight_kg: args.p_weight_kg, material: `${b.material_type || 'PET'} flakes (washed, dried)`, moisture_pct: args.p_moisture_pct,
    date: d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }), operator: args.p_operator || me.name,
    lots: _lots.filter(l => l.batch_id === b.id).map(l => ({ lot: l.lot_number, vendor: vendorName(l.vendor_id), date: l.purchase_date })), qr: `ECOREC|${bagNo}|${args.p_weight_kg}kg` }
  _bags.push({ id: nextId('bag'), bag_number: bagNo, batch_id: b.id, weight_kg: args.p_weight_kg, qr_code: label.qr, barcode: bagNo, printed: true, seq: n, operator_name: label.operator,
    moisture_pct: args.p_moisture_pct, label_json: label, reprint_count: 0, voided: false, dispatched: false, created_by: me.id, created_at: now() })
  b.bag_count = n; b.bagged_kg = r2(b.bagged_kg + args.p_weight_kg); b.final_dry_flakes_weight = b.bagged_kg
  return label
}
export async function createBag(bag) { return createBagLabel(bag.batchId, bag.weightKg, bag.operatorName, bag.moisturePct) }
export async function reprintBag(bagNumber) {
  if (LIVE) { const { data, error } = await supabase.rpc('reprint_bag', { p_bag_number: bagNumber }); if (error) failLive('bag'); return data }
  demoRequire('owner', 'admin', 'production_supervisor')
  const g = _bags.find(x => x.bag_number === bagNumber && !x.voided); if (!g) throw new Error(`Bag ${bagNumber} not found`)
  g.reprint_count = (g.reprint_count || 0) + 1
  await logAudit('reprint', 'bags', g.id, null, { bag_number: bagNumber, reprint_count: g.reprint_count })
  return { ...g.label_json, reprint: true }
}
export async function voidBag(bagNumber, reason) {
  if (LIVE) { const { error } = await supabase.rpc('void_bag', { p_bag_number: bagNumber, p_reason: reason }); if (error) failLive('bag'); return true }
  demoRequire('owner', 'admin')
  if (!reason) throw new Error('Give a reason')
  const g = _bags.find(x => x.bag_number === bagNumber && !x.voided && !x.dispatched); if (!g) throw new Error(`Bag ${bagNumber} not found, already voided or already dispatched`)
  g.voided = true; g.void_reason = reason
  const b = _batches.find(x => x.id === g.batch_id); if (b) { b.bagged_kg = r2(b.bagged_kg - g.weight_kg); b.final_dry_flakes_weight = b.bagged_kg }
  return true
}
export async function updateBag(id, updates) {
  const mapped = {}
  if (updates.dispatched !== undefined) mapped.dispatched = updates.dispatched
  if (updates.dispatchId !== undefined) mapped.dispatch_id = updates.dispatchId
  if (updates.printed !== undefined) mapped.printed = updates.printed
  if (LIVE) { const { data, error } = await supabase.from('bags').update(mapped).eq('id', id).select().single(); if (error) failLive('bag'); return mapBag(data) }
  const g = _bags.find(x => x.id === id); if (g) Object.assign(g, mapped); return g ? mapBag(g) : null
}
export async function deleteBag() { throw new Error('Bags cannot be deleted. The owner can void a bag with a reason.') }

export async function closeBatch(batchId, notes = '') {
  if (LIVE) { const { data, error } = await supabase.rpc('close_batch', { p_batch_id: batchId, p_notes: notes || null }); if (error) failLive('batch'); return data }
  const me = demoRequire('owner', 'admin', 'production_supervisor')
  const b = _batches.find(x => x.id === batchId)
  if (!b || b.status !== 'in_production') throw new Error(`Batch ${b?.batch_number || ''} is not in production`)
  if (!b.bag_count) throw new Error('No bags recorded yet — bagging on the dryer line is the closing step')
  const y = r2(100 * b.bagged_kg / b.production_input_kg)
  const unacc = r2(b.unsorted_lots_kg - b.sorting_output_kg - b.sorting_waste_kg)
  const flagged = _lots.filter(l => l.batch_id === b.id && l.qc_status === 'flagged').length
  const good = sNum('yield_good_pct', 80), minp = sNum('yield_min_pct', 70), tol = sNum('bag_tolerance_kg', 2)
  const rating = y >= good && !flagged ? 'A' : y >= minp ? 'B' : y >= minp - 10 ? 'C' : 'D'
  Object.assign(b, { status: 'completed', current_state: 'bagged', yield_pct: y, total_yield_percent: y, unaccounted_kg: unacc, rating, closed_at: now(), closed_by_name: me.name,
    notes: [b.notes, notes].filter(Boolean).join(' | '), updated_at: now() })
  if (rating === 'C' || rating === 'D') demoAlert('batch_low_yield', rating === 'D' ? 'critical' : 'high', `Batch ${b.batch_number} rated ${rating}`, `Yield ${y}% (${b.bagged_kg} kg bagged from ${b.production_input_kg} kg into production). Investigate lots, sorting and line losses.`, 'batch', b.id, ['owner', 'admin', 'production_supervisor'])
  if (b.dryer_output_kg != null && Math.abs(b.dryer_output_kg - b.bagged_kg) > tol) demoAlert('bag_gap', 'high', `Bagging gap on ${b.batch_number}`, `Dryer recorded ${b.dryer_output_kg} kg but bags total ${b.bagged_kg} kg (gap ${r2(b.dryer_output_kg - b.bagged_kg)} kg).`, 'batch', b.id, ['owner', 'admin', 'production_supervisor'])
  if (unacc > Math.max(tol, b.unsorted_lots_kg * sNum('weight_tolerance_pct', 2) / 100)) demoAlert('sorting_gap', 'high', `Sorting gap on ${b.batch_number}`, `${unacc} kg of unsorted material is not accounted for by sorted output plus waste.`, 'batch', b.id, ['owner', 'admin', 'sorting_supervisor'])
  await logAudit('close', 'batches', b.id, null, { rating, yield_pct: y })
  return { batch_number: b.batch_number, input_kg: b.input_kg, production_input_kg: b.production_input_kg, bagged_kg: b.bagged_kg, bag_count: b.bag_count, yield_pct: y, rating, unaccounted_sorting_kg: unacc, flagged_lots: flagged }
}
export async function closeBatchProduction(batchId) { return closeBatch(batchId) }

// ============================================================================
// ALERTS — stored in the database; the e-mail hook sends the serious ones
// ============================================================================
function mapAlert(a) {
  const me = getCurrentUser()
  return { id: a.id, type: a.type, severity: a.severity === 'info' ? 'low' : a.severity, rawSeverity: a.severity, title: a.title, message: a.message,
    entityType: a.entity_type, entityId: a.entity_id, read: !!(me && (a.read_by || []).includes(me.id)), resolved: !!a.resolved, resolvedNote: a.resolved_note || '', createdAt: a.created_at }
}
export async function getAlerts() {
  const me = getCurrentUser()
  const rows = await safe(() => supabase.from('alerts').select('*').order('created_at', { ascending: false }).limit(200),
    () => _alerts.filter(a => !me || me.role === 'owner' || me.role === 'auditor' || (a.target_roles || []).includes(me.role)), 'alerts')
  return (rows || []).map(mapAlert)
}
export async function markAlertRead(id) {
  if (LIVE) { await supabase.rpc('mark_alert_read', { p_id: id }); return }
  const me = getCurrentUser(); const a = _alerts.find(x => x.id === id); if (a && me && !a.read_by.includes(me.id)) a.read_by.push(me.id)
}
export async function resolveAlert(id, note) {
  if (LIVE) { const { error } = await supabase.rpc('resolve_alert', { p_id: id, p_note: note || '' }); if (error) failLive('alert'); return }
  demoRequire('owner', 'admin'); const a = _alerts.find(x => x.id === id); if (a) { a.resolved = true; a.resolved_note = note }
}

// ============================================================================
// CASH FLOAT (imprest) for field buyers
// ============================================================================
export async function getFloatBalances() {
  if (LIVE) { const rows = await safe(() => supabase.from('float_balances').select('*'), null, 'cash floats'); return (rows || []).map(r => ({ buyerId: r.buyer_id, buyerName: r.buyer_name, balance: Number(r.balance) || 0 })) }
  return _users.filter(u => ['procurement', 'owner', 'admin'].includes(u.role) && u.is_active).map(u => ({ buyerId: u.id, buyerName: u.name, balance: floatBalanceDemo(u.id) }))
}
export async function getFloatLedger() {
  const rows = await safe(() => supabase.from('cash_floats').select('*').order('created_at', { ascending: false }), () => _floats.slice().reverse(), 'cash float ledger')
  return (rows || []).map(f => ({ id: f.id, buyerId: f.buyer_id, buyerName: f.buyer_name, kind: f.kind, amount: Number(f.amount), note: f.note || '', createdByName: f.created_by_name || '', createdAt: f.created_at }))
}
export async function issueFloat(buyerId, buyerName, kind, amount, note) {
  const row = { buyer_id: buyerId, buyer_name: buyerName, kind, amount: Number(amount), note: note || '', created_by_name: getCurrentUser()?.name || '' }
  if (!(row.amount > 0)) throw new Error('Enter an amount')
  if (LIVE) { const { error } = await supabase.from('cash_floats').insert(row); if (error) failLive('cash float'); return true }
  demoRequire('owner', 'finance')
  _floats.push({ id: nextId('fl'), ...row, created_at: now() })
  return true
}

// ============================================================================
// BILLS — request → approve → pay
// ============================================================================
function mapExpense(e) {
  return { id: e.id, category: e.category, amount: Number(e.amount) || 0, description: e.description || '', date: e.date, expenseDate: e.date, dueDate: e.due_date || null,
    payee: e.payee || e.account_name || '', batchId: e.batch_id || null, allocatedTo: e.allocated_to || '', accountName: e.account_name || '', accountNumber: e.account_number || '', bankName: e.bank_name || '',
    paymentMethod: e.payment_method || '', paymentReference: e.payment_reference || '', approvalStatus: e.approval_status || (e.is_paid ? 'paid' : 'requested'),
    paymentStatus: e.payment_status || 'unpaid', amountPaid: Number(e.amount_paid) || 0, isPaid: !!e.is_paid || e.approval_status === 'paid',
    requestedByName: e.requested_by_name || '', approvedByName: e.approved_by_name || '', approvedAt: e.approved_at, paidByName: e.paid_by_name || '', paidAt: e.paid_at,
    rejectReason: e.reject_reason || '', createdBy: e.created_by, createdAt: e.created_at }
}
export async function getExpenses() {
  const rows = await safe(() => supabase.from('expenses').select('*').order('created_at', { ascending: false }), () => _expenses.slice().reverse(), 'bills and expenses')
  return (rows || []).map(mapExpense)
}
export async function createExpense(x) {
  const row = { category: x.category || 'other', amount: Number(x.amount) || 0, description: x.description || '', date: x.date || x.expenseDate || today(), due_date: x.dueDate || null,
    payee: x.payee || x.accountName || '', batch_id: x.batchId || null, allocated_to: x.allocatedTo || '', account_name: x.accountName || '', account_number: x.accountNumber || '',
    bank_name: x.bankName || '', payment_method: x.paymentMethod || '' }
  if (!(row.amount > 0)) throw new Error('Enter the amount')
  if (LIVE) { const { data, error } = await supabase.from('expenses').insert(row).select().single(); if (error) failLive('bill'); return mapExpense(data) }
  const me = demoMe()
  const saved = { id: nextId('e'), ...row, approval_status: 'requested', payment_status: 'unpaid', amount_paid: 0, is_paid: false, created_by: me.id, requested_by_name: me.name, created_at: now() }
  _expenses.push(saved)
  await logAudit('insert', 'expenses', saved.id, null, { amount: row.amount, payee: row.payee })
  return mapExpense(saved)
}
async function billTransition(id, patch) {
  if (LIVE) { const { data, error } = await supabase.from('expenses').update(patch).eq('id', id).select().single(); if (error) failLive('bill'); return mapExpense(data) }
  const me = demoMe(); const e = _expenses.find(x => x.id === id); if (!e) throw new Error('Bill not found')
  const to = patch.approval_status
  if (to === 'approved' || to === 'rejected') {
    demoRequire('owner', 'admin')
    if (e.created_by === me.id && me.role !== 'owner') throw new Error('You cannot approve your own bill')
    if (to === 'rejected' && !patch.reject_reason) throw new Error('Give a reason for rejecting')
    Object.assign(e, patch, { approved_by: me.id, approved_by_name: me.name, approved_at: now() })
  } else if (to === 'paid') {
    demoRequire('owner', 'finance')
    if (e.approval_status !== 'approved') throw new Error('A bill must be approved before it is paid')
    if (!patch.payment_reference && patch.payment_method !== 'cash') throw new Error('Enter the transfer reference')
    Object.assign(e, patch, { paid_by_name: me.name, paid_at: now(), is_paid: true, payment_status: 'paid', amount_paid: e.amount })
  }
  await logAudit('update', 'expenses', id, null, patch)
  return mapExpense(e)
}
export async function approveBill(id) { return billTransition(id, { approval_status: 'approved' }) }
export async function rejectBill(id, reason) { return billTransition(id, { approval_status: 'rejected', reject_reason: reason }) }
export async function payBill(id, method, reference) { return billTransition(id, { approval_status: 'paid', payment_method: method, payment_reference: reference || '' }) }
export async function updateExpense(id, updates) {
  if (updates.isPaid || updates.paymentStatus === 'paid') return payBill(id, updates.paymentMethod || 'transfer', updates.paymentReference || 'legacy')
  return null
}
export async function deleteExpense() { throw new Error('Bills cannot be deleted. Reject it with a reason instead.') }

// ============================================================================
// SCORECARDS & REPORTS
// ============================================================================
export async function getBuyerScorecard() {
  if (LIVE) { const rows = await safe(() => supabase.from('buyer_scorecard').select('*'), null, 'buyer scorecard'); return rows || [] }
  const g = {}
  _lots.filter(l => l.status === 'received').forEach(l => {
    const k = l.buyer_id || '?'; const x = g[k] || (g[k] = { buyer_id: k, buyer_name: l.buyer_name || 'Unknown', lots: 0, kg_paid_for: 0, kg_received: 0, spend: 0, flagged_lots: 0, price_sum: 0, moist_sum: 0 })
    x.lots++; x.kg_paid_for += Number(l.field_weight_kg); x.kg_received += Number(l.received_kg); x.spend += Number(l.total_cost); x.price_sum += Number(l.price_per_kg); x.moist_sum += Number(l.moisture_pct || 0)
    if (l.qc_status === 'flagged') x.flagged_lots++
  })
  return Object.values(g).map(x => ({ ...x, kg_short: r2(x.kg_paid_for - x.kg_received), short_pct: r2(100 * (x.kg_paid_for - x.kg_received) / x.kg_paid_for),
    cost_per_received_kg: r2(x.spend / x.kg_received), avg_price: r2(x.price_sum / x.lots), avg_moisture: r2(x.moist_sum / x.lots) }))
}
export async function getVendorScorecard() {
  if (LIVE) { const rows = await safe(() => supabase.from('vendor_scorecard').select('*'), null, 'supplier scorecard'); return rows || [] }
  const g = {}
  _lots.filter(l => l.status === 'received').forEach(l => {
    const k = l.vendor_id; const x = g[k] || (g[k] = { vendor_id: k, vendor_name: vendorName(k) || '?', lots: 0, kg_received: 0, field: 0, moist: 0, cont: 0, price: 0, flagged_lots: 0, yields: [] })
    x.lots++; x.kg_received += Number(l.received_kg); x.field += Number(l.field_weight_kg); x.moist += Number(l.moisture_pct || 0); x.cont += Number(l.contamination_pct || 0); x.price += Number(l.price_per_kg)
    if (l.qc_status === 'flagged') x.flagged_lots++
    const b = _batches.find(b => b.id === l.batch_id && b.status === 'completed'); if (b) x.yields.push(b.yield_pct)
  })
  return Object.values(g).map(x => ({ vendor_id: x.vendor_id, vendor_name: x.vendor_name, lots: x.lots, kg_received: r2(x.kg_received), short_pct: r2(100 * (x.field - x.kg_received) / x.field),
    avg_moisture: r2(x.moist / x.lots), avg_contamination: r2(x.cont / x.lots), avg_price: r2(x.price / x.lots), flagged_lots: x.flagged_lots,
    avg_batch_yield: x.yields.length ? r2(x.yields.reduce((a, b) => a + b, 0) / x.yields.length) : null }))
}

// ============================================================================
// AUDIT — the database records every change itself (triggers). The app only
// adds events the database cannot see: sign-in, exports, label reprints.
// ============================================================================
async function logAudit(action, entityType, entityId, oldValues = null, newValues = null, fieldName = '', reason = '') {
  const me = getCurrentUser()
  const entry = { user_id: me?.id || null, user_name: me?.name || 'System', action, entity_type: entityType, entity_id: String(entityId || ''),
    old_values: oldValues, new_values: newValues, field_name: fieldName, reason, ip_address: '', created_at: now() }
  if (LIVE) {
    if (!['login', 'logout', 'export', 'print', 'change_password'].includes(action) || !me) return
    await supabase.from('audit_logs').insert(entry)
    return
  }
  _auditLogs.push({ id: nextId('al'), ...entry })
}


// ============================================================================
// EVIDENCE PHOTOS (scale reading in the field, receipts) — private bucket
// ============================================================================
export async function uploadPhoto(file, folder = 'scale') {
  if (!file) return ''
  if (file.size > 8 * 1024 * 1024) throw new Error('Photo is too large (max 8 MB)')
  if (LIVE) {
    const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase()
    const path = `${folder}/${new Date().toISOString().slice(0, 10)}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`
    const { error } = await supabase.storage.from('evidence').upload(path, file, { upsert: false, contentType: file.type })
    if (error) failLive('photo')
    return path
  }
  return await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(file) })
}
export async function photoUrl(path) {
  if (!path) return ''
  if (!LIVE || path.startsWith('data:')) return path
  const { data } = await supabase.storage.from('evidence').createSignedUrl(path, 3600)
  return data?.signedUrl || ''
}

// ============================================================================
// DEMO SEED — builds sample history by running the real rules above, so every
// number ties out (purchases → gate → batches → sorting → production → bags).
// ============================================================================
async function seedDemo() {
  const U = id => _users.find(u => u.id === id)
  const as = id => { const u = U(id); _actAs = { id: u.id, name: u.name, role: u.role, email: u.email } }
  const at = (d, h = 9) => { _fakeNow = new Date(Date.UTC(2026, 9, d, h - 1, 0, 0)).toISOString() }   // October 2026 (d may exceed 31 → November)
  _vendors = [
    { id: 'v1', name: 'Mama Kemi Collections', type: 'vendor', category: 'collector', contact_person: 'Kemi Adebisi', location: 'Oja Oba, Osogbo', phone: '+2348023456789', bank_name: 'Access Bank', account_number: '0987654321', account_name: 'Kemi Adebisi', material_types: ['PET'], reliability_score: 82, is_active: true, created_at: '2026-06-01T00:00:00Z' },
    { id: 'v2', name: 'Ilesa Road Scrap Dealers', type: 'vendor', category: 'collector', contact_person: 'Alhaji Musa', location: 'Ilesa Road, Osogbo', phone: '+2348012345678', bank_name: 'GTBank', account_number: '0123456789', account_name: 'Musa Abdullahi', material_types: ['PET', 'HDPE'], reliability_score: 74, is_active: true, created_at: '2026-06-01T00:00:00Z' },
    { id: 'v3', name: 'Osun Waste Management Agency', type: 'vendor', category: 'institution', contact_person: 'Mr. Fatai', location: 'Osogbo', phone: '+2348034567890', bank_name: 'First Bank', account_number: '1122334455', account_name: 'OSWMA', material_types: ['Mixed'], reliability_score: 90, is_active: true, created_at: '2026-06-01T00:00:00Z' },
    { id: 'v4', name: 'Ede Bottle Pickers', type: 'vendor', category: 'collector', contact_person: 'Iya Bola', location: 'Ede', phone: '+2348077777777', bank_name: 'GTBank', account_number: '0123456789', account_name: 'Bola Ajao', material_types: ['PET'], reliability_score: 70, is_active: true, created_at: '2026-10-20T00:00:00Z' },
    { id: 'b1', name: 'Plastics Nigeria Ltd', type: 'buyer', category: 'vendor', contact_person: 'Mr. Okafor', location: 'Lagos', phone: '+2348045678901', bank_name: 'Zenith Bank', account_number: '2233445566', account_name: 'Plastics Nigeria Ltd', material_types: ['PET'], reliability_score: 88, is_active: true, created_at: '2026-06-01T00:00:00Z' },
    { id: 'b2', name: 'RecycleHub Africa', type: 'buyer', category: 'vendor', contact_person: 'Ms. Ngozi', location: 'Abuja', phone: '+2348056789012', bank_name: 'UBA', account_number: '3344556677', account_name: 'RecycleHub Africa', material_types: ['PET'], reliability_score: 81, is_active: true, created_at: '2026-06-01T00:00:00Z' },
  ]
  _workers = [
    { id: 'w1', name: 'Adebayo Oluwaseun', role: 'sorter', phone: '+2348061111111', bank_name: 'GTBank', account_number: '0111222333', account_name: 'Adebayo Oluwaseun', is_active: true, total_kg_sorted: 0, total_wages_earned: 0, created_at: '2026-06-01T00:00:00Z' },
    { id: 'w2', name: 'Funke Ojo', role: 'sorter', phone: '+2348062222222', bank_name: 'Access Bank', account_number: '0222333444', account_name: 'Funke Ojo', is_active: true, total_kg_sorted: 0, total_wages_earned: 0, created_at: '2026-06-01T00:00:00Z' },
    { id: 'w3', name: 'Ibrahim Musa', role: 'sorter', phone: '+2348063333333', bank_name: 'First Bank', account_number: '0333444555', account_name: 'Ibrahim Musa', is_active: true, total_kg_sorted: 0, total_wages_earned: 0, created_at: '2026-06-01T00:00:00Z' },
    { id: 'w4', name: 'Fatima Abubakar', role: 'sorter', phone: '+2348064444444', bank_name: '', account_number: '', account_name: '', is_active: true, total_kg_sorted: 0, total_wages_earned: 0, created_at: '2026-06-01T00:00:00Z' },
  ]
  // cash float for the field buyer
  as('8'); at(19); await issueFloat('3', 'Tunde Adeyemi', 'issue', 1500000, 'October buying float')
  // purchases: [day, vendor, kg, price, sorted?, channel, paid, gate net, wet, dry, contamination]
  const P = [
    [20, 'v2', 1800, 260, 'sorted', 'bank_transfer', 468000, 1795, null, null, 1],
    [21, 'v1', 1950, 200, 'unsorted', 'cash_float', 390000, 1950, 2.0, 1.88, 3],
    [22, 'v3', 1520, 190, 'unsorted', 'bank_transfer', 0, 1510, 2.0, 1.9, 4],
    [24, 'v4', 2100, 210, 'unsorted', 'cash_float', 441000, 2020, 2.0, 1.84, 5],
    [25, 'v2', 1650, 255, 'sorted', 'bank_transfer', 420750, 1648, null, null, 1],
    [27, 'v1', 1400, 205, 'unsorted', 'cash_float', 287000, 1385, 2.0, 1.86, 3],
    [33, 'v3', 900, 190, 'unsorted', 'bank_transfer', 0, 890, null, null, 5],
    [35, 'v1', 1300, 205, 'unsorted', 'cash_float', 266500, 1290, 2.0, 1.87, 2],
    [36, 'v2', 960, 260, 'sorted', 'pay_on_delivery', 0, 955, null, null, 1],
    [38, 'v4', 2000, 210, 'unsorted', 'cash_float', 0, null, null, null, 0],
  ]
  for (const [d, v, kg, price, sort, ch, paid, net, wet, dry, cont] of P) {
    as('3'); at(d, 10)
    const lot = await createLot({ vendorId: v, fieldWeightKg: kg, pricePerKg: price, sortStatus: sort, paymentChannel: ch, amountPaid: paid, fieldLocation: _vendors.find(x => x.id === v)?.location })
    if (net) { as('4'); at(d, 15); await receiveLot({ lotId: lot.id, grossKg: net + 7400, tareKg: 7400, sampleWetKg: wet, sampleDryKg: dry, contaminationPct: cont, vehicleNumber: 'OSG-' + (300 + d) + '-KJ', driverName: 'Jide Ogunleye', storageLocation: 'Yard bay ' + 'ABC'[d % 3] }) }
  }
  const [B1, B2, B3] = _batches
  // sorting
  const sortRun = async (b, d, rows) => { as('5'); at(d, 17); for (const [w, kg, waste] of rows) await createSortingEntry({ batchId: b.id, workerId: w, kgSorted: kg, wasteKg: waste, wageAmount: kg * 15, date: today(), paymentTiming: 'after', paymentStatus: d < 30 ? 'paid' : 'unpaid' }) }
  await sortRun(B1, 23, [['w1', 1150, 40], ['w2', 1100, 45], ['w3', 1050, 40]])
  await sortRun(B2, 29, [['w1', 1100, 50], ['w2', 1050, 50], ['w4', 1080, 55]])
  // production: batch 1 complete
  as('6'); at(26, 8)
  await recordStage({ batchId: B1.id, stage: 'grinding', weightIn: 5085, weightOut: 5070, operatorName: 'Jide Akin', machineId: 'GRD-01', qualityCheck: 'pass' })
  at(26, 13); await recordStage({ batchId: B1.id, stage: 'washing', weightIn: 5070, weightOut: 6390, moistureOut: 21, operatorName: 'Jide Akin', machineId: 'WSH-01', qualityCheck: 'pass' })
  at(27, 9); await recordStage({ batchId: B1.id, stage: 'drying', weightOut: 2090, moistureOut: 1.4, operatorName: 'Ade Bello', machineId: 'DRY-01', qualityCheck: 'pass' })
  at(27, 13); await recordStage({ batchId: B1.id, stage: 'drying', weightOut: 2086, moistureOut: 1.5, operatorName: 'Ade Bello', machineId: 'DRY-02', qualityCheck: 'pass' })
  for (let i = 0; i < 167; i++) { at(27, 10 + Math.floor(i / 25)); await createBagLabel(B1.id, 25, 'Ade Bello', 1.4) }
  at(28, 9); await closeBatch(B1.id, 'Good clean run')
  // batch 2 on the line now
  as('6'); at(37, 8)
  await recordStage({ batchId: B2.id, stage: 'grinding', weightIn: 4870, weightOut: 4855, operatorName: 'Jide Akin', machineId: 'GRD-01', qualityCheck: 'pass' })
  at(37, 13); await recordStage({ batchId: B2.id, stage: 'washing', weightIn: 4855, weightOut: 6120, moistureOut: 22, operatorName: 'Jide Akin', machineId: 'WSH-02', qualityCheck: 'pass' })
  at(38, 8); await recordStage({ batchId: B2.id, stage: 'drying', weightOut: 1660, moistureOut: 1.6, operatorName: 'Ade Bello', machineId: 'DRY-01', qualityCheck: 'pass', notes: 'Cycle 1' })
  for (let i = 0; i < 64; i++) { at(38, 9 + Math.floor(i / 12)); await createBagLabel(B2.id, 25, 'Ade Bello', 1.6) }
  // bills
  as('7'); at(25, 11); const e1 = await createExpense({ category: 'fuel', amount: 85000, description: 'Diesel for generator (200 L)', payee: 'Total Energies Oke-Fia', accountNumber: '4455667788', dueDate: '2026-10-26' })
  as('6'); at(30, 10); const e2 = await createExpense({ category: 'maintenance', amount: 45000, description: 'Grinder blade sharpening', payee: 'Sule Welding Works', accountNumber: '9988776655', dueDate: '2026-11-10' })
  as('5'); at(36, 12); await createExpense({ category: 'other', amount: 30000, description: 'Two new sorting tables', payee: 'Kayode Carpentry', accountNumber: '5566001122', dueDate: '2026-11-12' })
  as('3'); at(37, 9); const e4 = await createExpense({ category: 'logistics', amount: 120000, description: 'Truck hire Ede run', payee: 'Tunde Adeyemi', accountNumber: '0101010101' })
  as('1'); at(25, 15); await approveBill(e1.id); at(31, 9); await approveBill(e2.id); at(37, 16); await rejectBill(e4.id, 'Buyer cannot pay truck hire to himself — use the logistics account')
  as('8'); at(26, 10); await payBill(e1.id, 'transfer', 'GTB/OCT/0451')
  // sales
  _dispatches = [
    { id: 'd1', dispatch_number: 'DSP-2026-001', batch_id: B1.id, buyer_id: 'b1', quantity_kg: 2500, price_per_kg: 520, total_amount: 1300000, handling_cost: 5000, delivery_cost: 45000, dispatch_date: '2026-10-29', delivery_status: 'delivered', payment_status: 'paid', amount_paid: 1300000, payment_date: '2026-10-31', payment_received_date: '2026-10-31', received_into_account: 'GTBank Operations', notes: '', created_at: '2026-10-29T09:00:00Z' },
    { id: 'd2', dispatch_number: 'DSP-2026-002', batch_id: B1.id, buyer_id: 'b2', quantity_kg: 1600, price_per_kg: 510, total_amount: 816000, handling_cost: 4000, delivery_cost: 60000, dispatch_date: '2026-11-04', delivery_status: 'in_transit', payment_status: 'partial', amount_paid: 400000, payment_date: null, payment_received_date: null, received_into_account: '', notes: '', created_at: '2026-11-04T10:00:00Z' },
  ]
  _trips = [
    { id: 't1', trip_number: 'TRIP-2026-001', lot_id: _lots[3].id, dispatch_id: null, direction: 'inward', type: 'pickup', driver_name: 'Jide Ogunleye', driver_phone: '+2348034567891', vehicle_number: 'OSG-324-KJ', pickup_location: 'Ede', delivery_location: 'Factory, Osogbo', logistics_cost: 35000, fuel_cost: 18000, driver_wage: 8000, other_costs: 2000, status: 'completed', scheduled_date: '2026-10-24', completed_date: '2026-10-24', account_number: '1234567890', account_name: 'Jide Ogunleye', bank_name: 'GTBank', payment_timing: 'after', payment_status: 'paid', amount_paid: 35000, notes: '', created_at: '2026-10-24T06:00:00Z' },
    { id: 't2', trip_number: 'TRIP-2026-002', lot_id: _lots[9].id, dispatch_id: null, direction: 'inward', type: 'pickup', driver_name: 'Taiwo Adeleke', driver_phone: '+2348034567892', vehicle_number: 'OSR-567-YB', pickup_location: 'Ede', delivery_location: 'Factory, Osogbo', logistics_cost: 35000, fuel_cost: 18000, driver_wage: 8000, other_costs: 0, status: 'in_transit', scheduled_date: '2026-11-07', completed_date: null, account_number: '', account_name: '', bank_name: '', payment_timing: 'after', payment_status: 'unpaid', amount_paid: 0, notes: '', created_at: '2026-11-07T06:00:00Z' },
  ]
  _handling = [
    { id: 'h1', lot_id: _lots[3].id, batch_id: B2.id, event_type: 'offloading', offloader_name: 'Sikiru Bello & gang', handling_cost: 6000, offloading_date: '2026-10-24', notes: '', account_number: '0123456780', account_name: 'Sikiru Bello', bank_name: 'GTBank', payment_timing: 'after', payment_status: 'paid', amount_paid: 6000, created_at: '2026-10-24T15:00:00Z' },
  ]
  _tickets = [
    { id: 'tk1', ticket_number: 'TKT-2026-001', title: 'Dryer drum rust', description: 'Rust spots on DRY-01 drum — flakes picking up brown specks', category: 'equipment', priority: 'high', status: 'open', batch_id: B2.id, created_by: '6', assigned_to: '2', resolution: null, created_at: '2026-11-07T09:00:00Z', updated_at: '2026-11-07T09:00:00Z', resolved_at: null },
  ]
  _ticketComments = [{ id: 'tc1', ticket_id: 'tk1', user_id: '2', user_name: 'System Administrator', comment: 'Ceramic epoxy vs stainless drum quote requested.', created_at: '2026-11-07T10:00:00Z' }]
  demoAlert('vendor_shared_account', 'high', 'Shared bank account', 'Supplier Ede Bottle Pickers uses the same bank account (0123456789) as: Ilesa Road Scrap Dealers', 'vendor', 'v4')
  _alerts.forEach(a => { a.created_at = a.created_at || now() })
  _fakeNow = null; _actAs = null
}
const demoReady = DEMO ? seedDemo().catch(e => { console.error('[demo seed]', e); _fakeNow = null; _actAs = null }) : Promise.resolve()

// ============================================================================
// DB EXPORT
// ============================================================================
export const db = {
  // auth & users
  login, logout, getCurrentUser, getSessionUser, setSessionUserCache, changePassword, sendPasswordReset, setNewPassword,
  getUsers, createUser, updateUser, deleteUser,
  // settings
  getSettings, getSetting, updateSetting,
  // vendors & buyers
  getVendors, createVendor, updateVendor, deleteVendor,
  getBuyers, createBuyer, updateBuyer, deleteBuyer,
  // purchases & gate
  getLots, createLot, updateLot, updateLotPayment, deleteLot, getUndeliveredLots, receiveLot,
  getGRNs, createGRN, updateGRN, deleteGRN,
  // batches
  getBatches, getBatchDetail, createBatch, updateBatch, deleteBatch, closeBatchFilling, getTolls, createToll, assignTollToBatch,
  // logistics & handling
  getTrips, createTrip, updateTripStatus, deleteTrip,
  getHandlingEvents, createHandlingEvent, deleteHandlingEvent, getHandlingTypes,
  // workers & sorting
  getWorkers, createWorker, updateWorker, deleteWorker,
  getSortingEntries, createSortingEntry, getWageEntries, createWageEntry,
  // production & bags
  getProductionStages, recordStage, createProductionStage, updateProductionStage, closeBatch, closeBatchProduction,
  getBags, createBag, createBagLabel, reprintBag, voidBag, updateBag, deleteBag,
  // money
  getExpenses, createExpense, updateExpense, deleteExpense, approveBill, rejectBill, payBill,
  getDispatches, createDispatch, updateDispatch, recordPayment,
  getFloatBalances, getFloatLedger, issueFloat, uploadPhoto, photoUrl,
  // tickets
  getTickets, getTicketById, createTicket, updateTicket, updateTicketStatus, deleteTicket,
  getTicketComments, createTicketComment, addTicketComment,
  // audit & alerts
  getAuditLogs, createAuditLog, getAlerts, markAlertRead, resolveAlert,
  // dashboard & reports
  getDashboardStats, getDashboardKPIs, getMonthlyDispatchData, getMonthlyExpenseData, getBatchStatesOverview,
  getBatchPerformanceReport, getFinancialSummaryReport, getProductionEfficiencyReport, getVendorPerformanceReport,
  getProductionReport, getFinancialReport, getBuyerScorecard, getVendorScorecard,
  // offline queue (kept for compatibility; paper back-up sheets replace it)
  getOfflineQueue, addToOfflineQueue, clearOfflineQueue, syncOfflineQueue, getPendingQueueCount,
}
