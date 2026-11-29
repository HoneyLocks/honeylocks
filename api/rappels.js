const nodemailer = require('nodemailer')
const { buildServiceRows } = require('./_service')
const { requireCron } = require('./_auth')
const { esc } = require('./_html')
const { acompteRdv } = require('./_acompte')
const { parisNow, marquerRappel } = require('./_slots')

function makeTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS }
  })
}


const CONSIGNES = `
  <div style="margin-top:20px;background:#fff8e1;border-left:4px solid #c9a84c;border-radius:0 8px 8px 0;padding:14px 16px">
    <p style="margin:0 0 8px;font-weight:700;color:#7a5c00;font-size:13px">📋 Consignes importantes</p>
    <ul style="margin:0;padding-left:18px;color:#555;font-size:12.5px;line-height:1.9">
      <li>Cheveux propres et démêlés obligatoires le jour J</li>
      <li>Venir avec les cheveux secs sans produits (sans cire, huile ni crème)</li>
      <li>Si les cheveux ne sont pas étirés un supplément de 15€ sera facturé</li>
      <li>Retard de plus de 20 min : supplément de 10€ facturé</li>
      <li>Retard de plus de 30 min : rendez-vous annulé, acompte non remboursé</li>
      <li>Cheveux sales ou non démêlés : prestation annulée, acompte non remboursé</li>
    </ul>
  </div>
`

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  // Envoie des mails aux clientes : réservé au cron (secret CRON_SECRET), sinon 401 sans rien envoyer
  if (!requireCron(req, res)) return

  // « Demain » à l'heure de Paris
  const dateDemain = parisNow().tomorrow

  // Récupérer les réservations de demain
  const response = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/reservations?date_rdv=eq.${dateDemain}&statut=eq.confirmé&select=*`,
    {
      headers: {
        'apikey': process.env.SUPABASE_KEY,
        'Authorization': `Bearer ${process.env.SUPABASE_KEY}`
      }
    }
  )

  const reservations = await response.json()

  if (!reservations || reservations.length === 0) {
    return res.status(200).json({ message: 'Aucun rappel à envoyer' })
  }

  const transport = makeTransport()
  let envoyes = 0, deja = 0

  for (const rdv of reservations) {
    if (!rdv.cliente_email) continue
    try {
      let noteData = {}
      try { noteData = JSON.parse(rdv.notes || '{}') || {} } catch(e) {}
      // Un seul rappel de la veille par RDV (déjà envoyé à la réservation, ou cron relancé)
      if (noteData.rappel_veille_envoye === rdv.date_rdv) { deja++; continue }
      const rdvBaseService = noteData.baseService || null
      const rdvBaseSize = noteData.baseSize || null
      const rdvOpts = noteData.opts || []
      const rdvAcompte = acompteRdv(noteData, rdv.service)
      const rdvPrix = parseFloat((rdv.prix || '0').toString().replace('€', '').trim()) || 0
      const rdvReste = Math.max(0, rdvPrix - rdvAcompte)
      const rdvMaj = parseFloat(noteData.majoration) > 0 ? parseFloat(noteData.majoration) : 0

      await transport.sendMail({
        from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`,
        to: rdv.cliente_email,
        subject: '⏰ Rappel — Ton rendez-vous Honey Locks demain',
        html: `
          <div style="font-family:sans-serif;max-width:500px;margin:0 auto;color:#222">
            <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
            <p>Bonjour ${esc(rdv.cliente_nom || 'Chère cliente')},</p>
            <p>Rappel : tu as rendez-vous <strong>demain</strong> !</p>
            <table style="width:100%;border-collapse:collapse">
              ${buildServiceRows(rdv.service || '—', rdvBaseService, rdvBaseSize, rdvOpts)}
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Date</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(rdv.date_rdv || '—')}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Heure</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(rdv.heure_rdv || '—')}</td></tr>
              ${rdvMaj ? `<tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${rdvPrix - rdvMaj}€</td></tr><tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Majoration créneau</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>+${rdvMaj}€</strong></td></tr>` : ''}
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix total</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>${rdvPrix}€</strong></td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Acompte payé</strong></td><td style="padding:8px;border-bottom:1px solid #eee">−${rdvAcompte}€</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Reste le jour J</strong></td><td style="padding:8px;border-bottom:1px solid #eee;font-size:17px"><strong>${rdvReste}€</strong></td></tr>
            </table>
            <p style="margin-top:16px">⚠️ L'acompte versé est <strong>non remboursable</strong>.</p>
            <p style="margin-top:16px">📍 <strong>85 route de Genève, 69140 Rillieux-la-Pape</strong></p>
            <p style="font-size:13px;color:#666">Envoie-moi un message sur Instagram <a href="https://www.instagram.com/honeylocks__" style="color:#c9a84c">@honeylocks__</a> quand tu es là 🍯</p>
            ${CONSIGNES}
            <p style="color:#999;font-size:12px;margin-top:16px">Honey Locks · Lyon · Disponible 7j/7</p>
          </div>
        `
      })
      envoyes++
      await marquerRappel(rdv.id, rdv.notes, rdv.date_rdv)
    } catch (e) {
      console.error('Rappel error for', rdv.cliente_email, ':', e.message)
    }
  }

  res.status(200).json({ success: true, rappels_envoyes: envoyes, deja_envoyes: deja })
}
