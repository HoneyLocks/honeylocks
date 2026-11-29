const { requireAdmin, isAdmin } = require('./_auth')
const { esc } = require('./_html')
const { nextSlot, nextFromTimes, blocksNext } = require('./_slots')
const nodemailer = require('nodemailer')

function makeTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS }
  })
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key')
  if (req.method === 'OPTIONS') return res.status(200).end()

  if (req.method === 'PATCH') {
    if (!requireAdmin(req, res)) return
    const { id, date_rdv, heure_rdv } = req.body
    if (!id || !date_rdv || !heure_rdv) return res.status(400).json({ error: 'id, date_rdv et heure_rdv requis' })

    const sbRes = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${id}&statut=eq.confirmé`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'apikey': process.env.SUPABASE_KEY,
          'Authorization': `Bearer ${process.env.SUPABASE_KEY}`,
          'Prefer': 'return=representation'
        },
        body: JSON.stringify({ date_rdv, heure_rdv })
      }
    )
    const sbData = await sbRes.json()
    const row = Array.isArray(sbData) ? sbData[0] : null
    if (!row) return res.status(500).json({ error: 'Réservation introuvable ou non mise à jour' })

    // Départ de locks / vanilles décalé : le créneau bloqué en plus suit le nouveau RDV
    if (blocksNext(row.service)) {
      let notes = {}
      try { notes = JSON.parse(row.notes || '{}') || {} } catch (e) {}
      notes.bloque_suivant = await nextSlot(date_rdv, heure_rdv)
      await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` },
        body: JSON.stringify({ notes: JSON.stringify(notes) })
      }).catch(e => console.error('[admin-bookings] maj bloque_suivant:', e.message))
    }

    if (row.cliente_email) {
      const transport = makeTransport()
      await transport.sendMail({
        from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`,
        to: row.cliente_email,
        subject: '📅 Ton rendez-vous a été modifié — Honey Locks',
        html: `
          <div style="font-family:sans-serif;max-width:500px;margin:0 auto">
            <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
            <p>Bonjour ${esc(row.cliente_nom || 'Cliente')},</p>
            <p>Ton rendez-vous a été modifié. Nouveau créneau : <strong>${esc(date_rdv)}</strong> à <strong>${esc(heure_rdv)}</strong> 🍯</p>
            <p style="color:#999;font-size:12px;margin-top:16px">Honey Locks · Lyon · Disponible 7j/7</p>
          </div>
        `
      }).catch(e => console.error('[admin-bookings] email décalage erreur:', e.message))
    }

    return res.status(200).json({ success: true })
  }

  if (req.method !== 'GET') return res.status(405).end()

  const sbRes = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/reservations?statut=eq.confirmé&select=*&order=date_rdv.asc,heure_rdv.asc`,
    {
      headers: {
        'apikey': process.env.SUPABASE_KEY,
        'Authorization': `Bearer ${process.env.SUPABASE_KEY}`
      }
    }
  )
  const data = await sbRes.json()
  const rows = Array.isArray(data) ? data : []

  // Départ de locks / vanilles : créneau suivant bloqué (enregistré dans notes ; recalculé pour les anciennes réservations)
  let configs = null
  for (const r of rows) {
    if (!blocksNext(r.service)) continue
    let notes = {}
    try { notes = JSON.parse(r.notes || '{}') || {} } catch (e) {}
    if (notes.bloque_suivant !== undefined) { r.bloque_suivant = notes.bloque_suivant; continue }
    if (!configs) {
      configs = {}
      try {
        const c = await fetch(`${process.env.SUPABASE_URL}/rest/v1/slots_config?select=date,slots`, {
          headers: { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` }
        })
        const cj = await c.json()
        if (Array.isArray(cj)) cj.forEach(x => { if (Array.isArray(x.slots)) configs[x.date] = x.slots.map(s => s.time) })
      } catch (e) { console.error('[admin-bookings] lecture slots_config:', e.message) }
    }
    r.bloque_suivant = nextFromTimes(configs[r.date_rdv], r.heure_rdv)
  }

  // Nombre de locks (admin) : réservation -> sinon dernier devis de la même cliente (recherche directe en base, sans pagination)
  if (isAdmin(req)) {
    const today = new Date().toISOString().slice(0, 10)
    const countOf = (txt) => { const m = String(txt || '').match(/(\d+)\s*locks/i); return m ? m[1] : null }
    const need = []
    for (const r of rows) {
      let n = {}
      try { n = JSON.parse(r.notes || '{}') || {} } catch (e) {}
      const c = n.nbLocks || n.count || null
      if (c) r.nb_locks = String(c)
      else if (r.cliente_email && (!r.date_rdv || r.date_rdv >= today)) need.push(r)
    }
    const emails = [...new Set(need.map(r => (r.cliente_email || '').toLowerCase().trim()).filter(Boolean))]
    for (const em of emails) {
      try {
        const q = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?statut=eq.devis&cliente_email=ilike.${encodeURIComponent(em)}&select=notes&order=created_at.desc&limit=5`, {
          headers: { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` }
        })
        const dj = await q.json()
        let found = null
        for (const d of (Array.isArray(dj) ? dj : [])) {
          let msg = d.notes || ''
          try { const o = JSON.parse(msg); if (o && o.message) msg = o.message } catch (e) {}
          found = countOf(msg)
          if (found) break
        }
        if (found) need.filter(r => (r.cliente_email || '').toLowerCase().trim() === em).forEach(r => { r.nb_locks = found })
      } catch (e) { console.error('[admin-bookings] nb locks:', e.message) }
    }
  }

  // Sans mot de passe admin : uniquement les créneaux occupés (aucune donnée cliente)
  if (!isAdmin(req)) return res.status(200).json(rows.map(r => ({ date_rdv: r.date_rdv, heure_rdv: r.heure_rdv, service: r.service, bloque_suivant: r.bloque_suivant || null })))
  res.status(200).json(rows)
}
