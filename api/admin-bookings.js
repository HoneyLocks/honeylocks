const { requireAdmin, isAdmin } = require('./_auth')
const { esc, dateFr } = require('./_html')
const { nextSlot, nextFromTimes, blocksNext, daySlots, majorationOf, checkCreneau } = require('./_slots')
const nodemailer = require('nodemailer')
const { actionEmail } = require('./_email')
const { mailConfirmationDepuisRow } = require('./_mails')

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
    const action = req.body && req.body.action

    // Correction de l'adresse email de la cliente : seule la colonne cliente_email de ce RDV change
    if (action === 'email') return actionEmail(req, res, 'confirmé')

    // Renvoi du mail de confirmation à l'adresse enregistrée : prix, acompte, majoration et lien d'annulation déjà en base, rien n'est recalculé
    if (action === 'renvoi') {
      const rid = req.body.id
      if (!rid) return res.status(400).json({ error: 'id requis', message: 'Réservation introuvable.' })
      const sbH = { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` }
      const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${encodeURIComponent(rid)}&statut=eq.confirm%C3%A9&select=*`, { headers: sbH })
      const row = (await r.json().catch(() => []))[0]
      if (!r.ok || !row) return res.status(404).json({ error: 'introuvable', message: 'Réservation introuvable.' })
      if (!row.cliente_email) return res.status(400).json({ error: 'email', message: "Ce RDV n'a pas d'adresse email." })
      try {
        await makeTransport().sendMail({ from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`, to: row.cliente_email, ...mailConfirmationDepuisRow(row) })
      } catch (e) {
        console.error('[admin-bookings] renvoi confirmation erreur:', e.message)
        return res.status(502).json({ error: 'envoi', message: "Le mail n'a pas pu partir. Vérifie l'adresse et réessaie." })
      }
      console.log('[admin-bookings] confirmation renvoyée, id=', rid)
      return res.status(200).json({ success: true, email: row.cliente_email })
    }

    const { id, date_rdv, heure_rdv } = req.body
    if (!id || !date_rdv || !heure_rdv) return res.status(400).json({ error: 'id, date_rdv et heure_rdv requis' })
    const sbH = { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` }

    // RDV actuel
    const curRes = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${encodeURIComponent(id)}&statut=eq.confirm%C3%A9&select=*`, { headers: sbH })
    const cur = (await curRes.json().catch(() => []))[0]
    if (!cur) return res.status(404).json({ error: 'introuvable', message: 'Réservation introuvable.' })
    let notes = {}
    try { notes = JSON.parse(cur.notes || '{}') || {} } catch (e) {}

    // Nouveau créneau : refusé s'il est déjà occupé (le RDV décalé lui-même n'est pas compté)
    const slots = await daySlots(date_rdv)
    let refus
    try { refus = await checkCreneau({ date: date_rdv, heure: heure_rdv, service: cur.service, admin: true, slots, excludeId: cur.id }) }
    catch (e) { return res.status(500).json({ error: 'erreur', message: "Le créneau n'a pas pu être vérifié." }) }
    if (refus) return res.status(409).json({ error: 'creneau', message: refus })

    // Majoration : celle de l'ancien créneau est retirée, celle du nouveau ajoutée (acompte inchangé)
    const ancienneMaj = parseFloat(notes.majoration) > 0 ? parseFloat(notes.majoration) : 0
    const nouvelleMaj = majorationOf(slots, heure_rdv)
    const ancienPrix = parseFloat(String(cur.prix || '').replace('€', '').trim())
    const patch = { date_rdv, heure_rdv }
    let nouveauPrix = null
    if (!isNaN(ancienPrix)) { nouveauPrix = Math.round((ancienPrix - ancienneMaj + nouvelleMaj) * 100) / 100; patch.prix = String(nouveauPrix) }
    notes.majoration = nouvelleMaj
    // Départ de locks / vanilles décalé : le créneau bloqué en plus suit le nouveau RDV
    if (blocksNext(cur.service)) notes.bloque_suivant = await nextSlot(date_rdv, heure_rdv, slots)
    // Nouveau jour : le rappel de la veille devra repartir pour la nouvelle date
    if (notes.rappel_veille_envoye && notes.rappel_veille_envoye !== date_rdv) delete notes.rappel_veille_envoye
    patch.notes = JSON.stringify(notes)

    const sbRes = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/reservations?id=eq.${encodeURIComponent(id)}&statut=eq.confirm%C3%A9`,
      { method: 'PATCH', headers: { ...sbH, 'Content-Type': 'application/json', 'Prefer': 'return=representation' }, body: JSON.stringify(patch) }
    )
    const sbData = await sbRes.json().catch(() => null)
    if (!sbRes.ok) {
      if (sbRes.status === 409 || (sbData && sbData.code === '23505')) return res.status(409).json({ error: 'creneau', message: 'Ce créneau est déjà occupé.' })
      return res.status(500).json({ error: 'erreur', message: "Le décalage n'a pas pu être enregistré." })
    }
    const row = Array.isArray(sbData) ? sbData[0] : null
    if (!row) return res.status(500).json({ error: 'erreur', message: "Le décalage n'a pas pu être enregistré." })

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
            <p>Ton rendez-vous a été modifié. Nouveau créneau : <strong>${esc(dateFr(date_rdv, heure_rdv))}</strong> 🍯</p>
            <p style="color:#999;font-size:12px;margin-top:16px">Honey Locks · Lyon · Disponible 7j/7</p>
          </div>
        `
      }).catch(e => console.error('[admin-bookings] email décalage erreur:', e.message))
    }

    return res.status(200).json({ success: true, prix: nouveauPrix, ancien_prix: isNaN(ancienPrix) ? null : ancienPrix, majoration: nouvelleMaj, ancienne_majoration: ancienneMaj })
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
