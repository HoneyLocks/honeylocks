const { nextSlot, blocksNext, daySlots, majorationOf, checkCreneau, parisNow, rappelDejaPasse, marquerRappel, ACOMPTE_DEPART, isDepart } = require('./_slots')
const { calculer } = require('./_tarifs')
const { formatService } = require('./_service')
const { isAdmin } = require('./_auth')
const { esc, safePhotoUrl, icsText } = require('./_html')
const nodemailer = require('nodemailer')
const { buildServiceRows } = require('./_service')

function generateToken() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16)
  })
}

function makeTransport() {
  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS }
  })
}

// Construit une date iCal (YYYYMMDDTHHMMSS) à partir de "2026-06-08" + "10:30"
function icsDate(dateStr, timeStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') || !/^\d{1,2}:\d{2}$/.test(timeStr || '')) return null
  const d = dateStr.replace(/-/g, '')           // "20260608"
  const t = timeStr.padStart(5, '0').replace(':', '') + '00'      // "093000"
  return d + 'T' + t
}

function buildIcs({ uid, summary, description, dtstart, dtend }) {
  // Lignes iCal séparées par CRLF, encodage UTF-8
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Honey Locks//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + uid,
    'DTSTAMP:' + dtstart,
    'DTSTART:' + dtstart,
    'DTEND:' + dtend,
    'SUMMARY:' + summary,
    'DESCRIPTION:' + description,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.join('\r\n') + '\r\n'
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

// Dernier devis de la cliente (même règle que « J'ai déjà un devis » : le plus récent) -> { service, prix } ou null
async function devisDe(email) {
  if (!email) return null
  const r = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/reservations?cliente_email=ilike.${encodeURIComponent(String(email).trim().toLowerCase())}&statut=eq.devis&select=service,prix&order=created_at.desc&limit=1`,
    { headers: { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` } }
  )
  const rows = await r.json()
  const d = Array.isArray(rows) ? rows[0] : null
  const prix = d && d.prix != null ? parseFloat(String(d.prix).replace('€', '').trim()) : NaN
  return d ? { service: d.service || null, prix: prix > 0 ? prix : null } : null
}

// Libellés enregistrés (service complet, prestation de base, taille, options) : même construction que le site
function libelles(c) {
  const optsStr = c.opts.map(o => o.name + (o.price ? ' (' + (o.price >= 0 ? '+' : '') + o.price + '€)' : '')).join(' · ')
  let service = c.name + (c.technique ? ' · ' + c.technique : '') + (c.taille ? ' · ' + c.taille : '')
  if (optsStr) service += ' · ' + optsStr
  if (c.sansCoif) service += ' · Sans coiffure protectrice'
  if (c.type === 'size') {
    const opts = c.opts.slice()
    if (!c.opts.some(o => o.key === 'coif-prot')) opts.push({ name: 'Sans coiffure protectrice', price: 0 })
    return {
      service: formatService(service),
      baseService: formatService(c.name + ' · ' + (c.technique || '')).replace(/ · (Avec|Sans) coiffure protectrice.*$/, ''),
      baseSize: null, opts,
    }
  }
  return { service, baseService: c.name, baseSize: c.taille || null, opts: c.opts }
}

// Acompte : mêmes règles que le site (départ de locks 30 €, devis 20 €, autres 15 €)
const acompteDuType = t => t === 'size' ? ACOMPTE_DEPART : t === 'devis' ? 20 : 15

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') return res.status(200).end()
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const { nom, prenom, email, date_rdv, heure_rdv, prix, prix_base, acompte, curPhotos, inspoPhotos, choix } = req.body
  let { service, baseService, baseSize, optsData } = req.body
  const token = generateToken()
  const slotsDuJour = await daySlots(date_rdv)
  // RDV créé à la main depuis l'admin (sans prix_base) : prix saisi gardé, seules les règles « créneau occupé » s'appliquent
  const manuelAdmin = prix_base === undefined && isAdmin(req)

  // Réservation cliente : prix, options et libellés recalculés par le serveur à partir des choix (jamais des prix envoyés)
  let calc = null
  if (!manuelAdmin) {
    if (!choix || !choix.svc_id) return res.status(400).json({ error: 'page_obsolete', message: 'Le site a été mis à jour, recharge la page.' })
    const svcType = (require('./_tarifs').SERVICES[choix.svc_id] || {}).type
    calc = calculer(choix, svcType === 'devis' ? await devisDe(email) : null)
    if (calc.erreur) {
      console.warn('[reservation] refusée :', calc.erreur, JSON.stringify(choix))
      return res.status(400).json({ error: 'prestation', message: calc.erreur })
    }
    const prixNavigateur = parseFloat(String(prix_base).replace('€', '').trim())
    if (prixNavigateur !== calc.prix) console.warn(`[reservation] prix du navigateur (${prix_base}) ≠ prix serveur (${calc.prix}) pour ${choix.svc_id} : le prix serveur est utilisé`)
    const l = libelles(calc)
    service = l.service; baseService = l.baseService; baseSize = l.baseSize; optsData = l.opts
  }

  // Créneau : ouvert, libre, règles du site (409 sinon, rien n'est enregistré ni envoyé)
  let refus
  try {
    refus = await checkCreneau({ date: date_rdv, heure: heure_rdv, service, devis: calc && calc.type === 'devis', admin: manuelAdmin, slots: slotsDuJour })
  } catch (e) {
    console.error('[reservation] contrôle du créneau impossible :', e.message)
    return res.status(500).json({ error: 'erreur', message: "La réservation n'a pas pu être vérifiée." })
  }
  if (refus) {
    console.warn('[reservation] créneau refusé', date_rdv, heure_rdv, ':', refus)
    return res.status(409).json({ error: 'creneau', message: refus })
  }

  // Majoration du créneau (fêtes…) : relue côté serveur dans slots_config, jamais reprise du navigateur.
  // Départ de locks / vanilles : c'est la majoration du créneau de départ qui s'applique.
  const majoration = manuelAdmin ? 0 : majorationOf(slotsDuJour, heure_rdv)
  const baseNum = calc ? calc.prix : (parseFloat(String(prix || '').replace('€', '').trim()) || 0)
  const prixNum = manuelAdmin ? baseNum : baseNum + majoration
  const prixStr = (calc || prix) ? String(prixNum) : null
  // Acompte fixé côté serveur : règles du site (départ de locks 30 €) ; RDV admin : valeur envoyée, 30 € si départ
  const acompteNum = calc ? acompteDuType(calc.type) : (isDepart(service) ? ACOMPTE_DEPART : (parseFloat(acompte) || 0))
  const resteNum = Math.max(0, prixNum - acompteNum)
  const majRow = majoration > 0 ? `<tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${baseNum}€</td></tr><tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Majoration créneau</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>+${majoration}€</strong></td></tr>` : ''

  // Départ de locks / vanilles : le créneau suivant de la journée est bloqué aussi
  const bloqueSuivant = blocksNext(service) ? await nextSlot(date_rdv, heure_rdv, slotsDuJour) : null

  // Sauvegarder dans Supabase via REST
  const sbRes = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': process.env.SUPABASE_KEY,
      'Authorization': `Bearer ${process.env.SUPABASE_KEY}`,
      'Prefer': 'return=representation'
    },
    body: JSON.stringify({
      cliente_email: email,
      cliente_nom: ((nom || '') + ' ' + (prenom || '')).trim(),
      service: service,
      date_rdv: date_rdv || null,
      heure_rdv: heure_rdv || null,
      prix: prixStr,
      statut: 'confirmé',
      acompte_paye: false,
      token_annulation: token,
      notes: JSON.stringify({ baseService: baseService || null, baseSize: baseSize || null, opts: optsData || [], acompte: acompteNum, curPhotos: (Array.isArray(curPhotos) ? curPhotos : []).map(safePhotoUrl).filter(Boolean), inspoPhotos: (Array.isArray(inspoPhotos) ? inspoPhotos : []).map(safePhotoUrl).filter(Boolean), bloque_suivant: bloqueSuivant, majoration })
    })
  })
  const sbData = await sbRes.json().catch(() => null)
  console.log('Supabase reservation INSERT status:', sbRes.status)
  console.log('Supabase reservation INSERT response:', JSON.stringify(sbData))
  // Échec d'enregistrement : erreur renvoyée au site et AUCUN mail envoyé
  if (!sbRes.ok) {
    // Contrainte d'unicité (un seul RDV confirmé par date + heure) : deux validations simultanées
    if (sbRes.status === 409 || (sbData && sbData.code === '23505'))
      return res.status(409).json({ error: 'creneau', message: "Ce créneau vient d'être pris." })
    return res.status(500).json({ error: 'erreur', message: "La réservation n'a pas pu être enregistrée." })
  }

  // Photos disponibles dans l'espace admin du site (via notes JSON en Supabase), pas dans les mails

  // ICS pour Maïna
  const dtstart = icsDate(date_rdv, heure_rdv)
  let dtend = dtstart
  if (dtstart) {
    const timePart = dtstart.slice(9, 15)
    const h = parseInt(timePart.slice(0, 2), 10) + 2
    dtend = dtstart.slice(0, 9) + String(h).padStart(2, '0') + timePart.slice(2)
  }
  const uid = 'honeylocks-' + Date.now() + '@honeylocks.vercel.app'
  const clientLabel = nom ? '@' + nom : (email || 'Cliente')
  const icsContent = dtstart ? buildIcs({
    uid,
    summary: icsText((formatService(service) || 'RDV') + ' — ' + clientLabel),
    description: 'Cliente : ' + icsText(clientLabel) + '\\nEmail : ' + icsText(email || '—') + (majoration > 0 ? '\\nMajoration créneau : +' + majoration + '€' : '') + '\\nPrix : ' + prixNum + '€\\nAcompte : ' + acompteNum + '€',
    dtstart,
    dtend,
  }) : null

  const notifMailOpts = {
    from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`,
    to: process.env.GMAIL_USER,
    subject: '🔔 Nouvelle réservation — ' + (nom || email),
    html: `
      <div style="font-family:sans-serif;max-width:500px;margin:0 auto;color:#222">
        <h2 style="color:#c9a84c">Nouvelle réservation 🍯</h2>
        <table style="width:100%;border-collapse:collapse">
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Instagram</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(nom || '—')}</td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Email</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(email)}</td></tr>
          ${buildServiceRows(service, baseService, baseSize, optsData)}
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Date</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(date_rdv || '—')}</td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Heure</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(heure_rdv || '—')}</td></tr>
          ${majRow}
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix total</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${prixNum}€</td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Acompte</strong></td><td style="padding:8px;border-bottom:1px solid #eee">−${acompteNum}€</td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Reste à payer le jour J</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c;font-size:17px"><strong>${resteNum}€</strong></td></tr>
        </table>
        ${icsContent ? '<p style="margin-top:16px;font-size:13px;color:#666">📅 Pièce jointe .ics — ouvre-la pour ajouter le RDV à ton calendrier.</p>' : ''}
      </div>
    `,
  }
  if (icsContent) {
    notifMailOpts.attachments = [{
      filename: 'rdv-honeylocks.ics',
      content: icsContent,
      contentType: 'application/octet-stream',
    }]
  }

  const transport = makeTransport()

  // RDV pour demain (heure de Paris) réservé APRÈS le cron de 9h30 : rappel de la veille envoyé tout de suite.
  // Avant 9h30, le cron du matin s'en charge (un seul rappel : marqueur rappel_veille_envoye dans notes).
  const isJPlus1 = date_rdv === parisNow().tomorrow && rappelDejaPasse()
  const rowInsere = Array.isArray(sbData) ? sbData[0] : null

  // Emails en parallèle (await — garantit l'envoi avant que Vercel ferme la Lambda)
  await Promise.all([
    transport.sendMail({
      from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`,
      to: email,
      subject: '✅ Rendez-vous confirmé — Honey Locks',
      html: `
        <div style="font-family:sans-serif;max-width:500px;margin:0 auto">
          <div style="background:#fff3cd;border-left:4px solid #ff8c00;border-radius:0 8px 8px 0;padding:14px 16px;margin-bottom:20px">
            <p style="margin:0;font-weight:700;color:#7a3f00;font-size:14px">⚠️ IMPORTANT : La réception de ce mail ne confirme pas le paiement de votre acompte. Votre rendez-vous ne sera confirmé qu'après réception de l'acompte sur PayPal. Si vous n'avez pas encore payé, merci de le faire dès maintenant.</p>
          </div>
          <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
          <p>Bonjour ${esc(prenom || nom)},</p>
          <p>Ton rendez-vous est confirmé !</p>
          <table style="width:100%;border-collapse:collapse">
            ${buildServiceRows(service, baseService, baseSize, optsData)}
            <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Date</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(date_rdv)}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Heure</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(heure_rdv)}</td></tr>
            ${majRow}
            <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix total</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>${prixNum}€</strong></td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Acompte payé</strong></td><td style="padding:8px;border-bottom:1px solid #eee">−${acompteNum}€</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Reste le jour J</strong></td><td style="padding:8px;border-bottom:1px solid #eee;font-size:17px"><strong>${resteNum}€</strong></td></tr>
          </table>
          <p style="margin-top:16px">💵 Paiement le jour J en <strong>espèces uniquement</strong>.</p>
          <p>⚠️ L'acompte versé est <strong>non remboursable</strong>.</p>
          <p>📍 L'adresse exacte du salon te sera envoyée par mail la veille de ton rendez-vous à 9h30.</p>
          <p style="margin-top:16px;font-size:13px;color:#888">Tu ne peux pas venir ? <a href="https://honeylocks.fr/api/annulation?token=${token}" style="color:#c9a84c">Annule ton rendez-vous ici</a> — ⚠️ L'acompte reste non remboursable.</p>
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
          <p style="color:#999;font-size:12px;margin-top:16px">Honey Locks · Lyon · Disponible 7j/7</p>
        </div>
      `
    }).then(info => console.log('Email cliente envoyé:', info.messageId))
      .catch(e => console.error('Email cliente error:', e.message)),

    transport.sendMail(notifMailOpts)
      .then(() => console.log('Notif Maïna envoyée'))
      .catch(e => console.error('Notif email error:', e.message)),

    // Rappel immédiat si réservation pour demain (cron 9h30 déjà passé)
    ...(isJPlus1 ? [
      transport.sendMail({
        from: `"Honey Locks 🍯" <${process.env.GMAIL_USER}>`,
        to: email,
        subject: '⏰ Rappel — Ton rendez-vous Honey Locks demain',
        html: `
          <div style="font-family:sans-serif;max-width:500px;margin:0 auto;color:#222">
            <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
            <p>Bonjour ${esc(prenom || nom)},</p>
            <p>Rappel : tu as rendez-vous <strong>demain</strong> !</p>
            <table style="width:100%;border-collapse:collapse">
              ${buildServiceRows(service, baseService, baseSize, optsData)}
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Date</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(date_rdv || '—')}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Heure</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(heure_rdv || '—')}</td></tr>
              ${majRow}
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix total</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>${prixNum}€</strong></td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Acompte payé</strong></td><td style="padding:8px;border-bottom:1px solid #eee">−${acompteNum}€</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Reste le jour J</strong></td><td style="padding:8px;border-bottom:1px solid #eee;font-size:17px"><strong>${resteNum}€</strong></td></tr>
            </table>
            <p style="margin-top:16px">⚠️ L'acompte versé est <strong>non remboursable</strong>.</p>
            <p style="margin-top:16px">📍 <strong>85 route de Genève, 69140 Rillieux-la-Pape</strong></p>
            <p style="font-size:13px;color:#666">Envoie-moi un message sur Instagram <a href="https://www.instagram.com/honeylocks__" style="color:#c9a84c">@honeylocks__</a> quand tu es là 🍯</p>
            ${CONSIGNES}
            <p style="color:#999;font-size:12px;margin-top:16px">Honey Locks · Lyon · Disponible 7j/7</p>
          </div>
        `
      }).then(() => { console.log('Rappel J+1 envoyé immédiatement'); if (rowInsere && rowInsere.id != null) return marquerRappel(rowInsere.id, rowInsere.notes, date_rdv) })
        .catch(e => console.error('Rappel J+1 error:', e.message))
    ] : [])
  ])

  res.status(200).json({ success: true, prix: prixNum, acompte: acompteNum })
}
