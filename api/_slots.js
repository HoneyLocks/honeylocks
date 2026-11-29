// Créneau suivant d'une journée (fichier préfixé "_" : non exposé comme fonction par Vercel)
const DEFAULT_TIMES = ['10:30', '14:30', '18:30']

const toMin = t => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '')
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null
}

// Prestations longues qui bloquent aussi le créneau suivant : départs de locks et vanilles
const blocksNext = service => /^(Départ de locks|Vanilles)/.test((service || '').trim())

// Acompte (€) des départs de locks, twist ou vanilles, toutes longueurs (nouvelles réservations ;
// les anciens RDV gardent celui enregistré dans notes.acompte)
const ACOMPTE_DEPART = 30
const isDepart = service => /^Départ de locks/.test((service || '').trim())

// Créneau qui suit `heure` dans la liste `times`, ou null si c'est le dernier de la journée
function nextFromTimes(times, heure) {
  const cur = toMin(heure)
  if (cur === null) return null
  const after = (times && times.length ? times : DEFAULT_TIMES)
    .filter(t => toMin(t) !== null && toMin(t) > cur).sort((a, b) => toMin(a) - toMin(b))
  return after[0] || null
}

// Créneaux configurés du jour `date` dans slots_config ([{time, on, majoration}]), ou null
async function daySlots(date) {
  if (!date) return null
  try {
    const r = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/slots_config?date=eq.${encodeURIComponent(date)}&select=slots`,
      { headers: { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` } }
    )
    const rows = await r.json()
    const slots = Array.isArray(rows) && rows[0] && Array.isArray(rows[0].slots) ? rows[0].slots : null
    return slots && slots.length ? slots : null
  } catch (e) { console.error('[_slots] lecture slots_config:', e.message); return null }
}

// Majoration (€) du créneau `heure` dans `slots` (0 si absent : anciens créneaux sans champ)
function majorationOf(slots, heure) {
  const cur = toMin(heure)
  const s = (slots || []).find(x => cur !== null && toMin(x.time) === cur)
  const m = s ? parseFloat(s.majoration) : 0
  return m > 0 ? Math.round(m * 100) / 100 : 0
}

// Heure du créneau qui suit `heure` le jour `date` (selon slots_config), ou null si c'est le dernier
async function nextSlot(date, heure, slots) {
  if (!date || !heure) return null
  if (slots === undefined) slots = await daySlots(date)
  return nextFromTimes(slots ? slots.map(s => s.time) : DEFAULT_TIMES, heure)
}

// ── Contrôle d'un créneau avant réservation (mêmes règles que le site) ──

const sbHeaders = () => ({ 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` })

// Date (AAAA-MM-JJ) et heure actuelles à Paris
function parisNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(now).map(x => [x.type, x.value]))
  const today = `${p.year}-${p.month}-${p.day}`
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + 1))
  return { today, tomorrow: d.toISOString().slice(0, 10), hour: parseInt(p.hour, 10) % 24, minute: parseInt(p.minute, 10) }
}

// RDV confirmés du jour : [{ heure_rdv, service, notes }]
async function dayBookings(date) {
  const r = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/reservations?date_rdv=eq.${encodeURIComponent(date)}&statut=eq.confirm%C3%A9&select=id,heure_rdv,service,notes`,
    { headers: sbHeaders() }
  )
  if (!r.ok) throw new Error('lecture reservations ' + r.status)
  const rows = await r.json()
  return Array.isArray(rows) ? rows : []
}

/*
  Vérifie qu'un créneau peut être réservé. Renvoie null si OK, sinon le message (réponse 409).
  - admin (RDV créé à la main) : seulement « créneau déjà occupé ».
  - cliente : date ni passée ni aujourd'hui (DM), pas demain après 20h (DM) ; créneau ouvert dans slots_config ;
    libre (ni RDV, ni bloqué par un départ juste avant) ; départ de locks / vanilles : créneau suivant libre ;
    prestation hors devis : aucune autre prestation hors Retwist/Démêlage ce jour-là.
*/
async function checkCreneau({ date, heure, service, devis, admin, slots, now, excludeId }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || toMin(heure) === null) return 'Date ou heure du créneau invalide.'
  const times = (slots && slots.length ? slots : DEFAULT_TIMES.map(t => ({ time: t, on: false }))).map(s => s.time)
  const bookings = await dayBookings(date)
  const booked = new Set()
  for (const b of bookings) {
    if (excludeId != null && String(b.id) === String(excludeId)) continue   // RDV que l'on décale
    let n = {}
    try { n = JSON.parse(b.notes || '{}') || {} } catch (e) {}
    const suivant = n.bloque_suivant !== undefined ? n.bloque_suivant : (blocksNext(b.service) ? nextFromTimes(times, b.heure_rdv) : null)
    ;[b.heure_rdv, suivant].forEach(t => { if (toMin(t) !== null) booked.add(toMin(t)) })
  }
  const cur = toMin(heure)
  if (booked.has(cur)) return 'Ce créneau est déjà occupé.'
  if (admin) return null

  const { today, tomorrow, hour } = parisNow(now)
  if (date < today) return 'Ce créneau est passé.'
  if (date === today || (date === tomorrow && hour >= 20)) return 'Ce créneau se réserve en DM sur Instagram.'
  const slot = (slots || []).find(s => toMin(s.time) === cur)
  if (!slot || !slot.on) return "Ce créneau n'est pas ouvert à la réservation."
  if (blocksNext(service)) {
    const nxt = nextFromTimes(times, heure)
    if (nxt && booked.has(toMin(nxt))) return 'Cette prestation prend deux créneaux et le créneau suivant est déjà pris.'
  }
  if (!devis && bookings.some(b => { const s = b.service || ''; return s.indexOf('Retwist') === -1 && s.indexOf('Démêlage') === -1 }))
    return 'Une seule prestation de ce type est possible par jour et ce jour est déjà pris.'
  return null
}

// Rappel de la veille : heure du cron cron-job.org (Europe/Paris) et marqueur « déjà envoyé » dans notes
const HEURE_RAPPEL = { hour: 9, minute: 30 }
const rappelDejaPasse = (now) => { const p = parisNow(now); return p.hour > HEURE_RAPPEL.hour || (p.hour === HEURE_RAPPEL.hour && p.minute >= HEURE_RAPPEL.minute) }

// Ajoute { rappel_veille_envoye: date_rdv } aux notes d'un RDV (aucune autre donnée modifiée)
async function marquerRappel(id, notesActuelles, dateRdv) {
  let n = {}
  try { n = typeof notesActuelles === 'string' ? (JSON.parse(notesActuelles || '{}') || {}) : (notesActuelles || {}) } catch (e) {}
  n.rappel_veille_envoye = dateRdv
  const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { ...sbHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: JSON.stringify(n) })
  })
  if (!r.ok) console.error('[rappel] marqueur non enregistré pour', id, r.status)
}

module.exports = { rappelDejaPasse, marquerRappel, checkCreneau, parisNow, ACOMPTE_DEPART, isDepart, nextSlot, nextFromTimes, blocksNext, daySlots, majorationOf, toMin, DEFAULT_TIMES }
