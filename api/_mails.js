// Mails cliente partagés entre la réservation / le devis et le renvoi depuis l'admin
// (fichier préfixé "_" : non exposé comme fonction par Vercel). Contenu identique à celui envoyé à la réservation.
const { esc } = require('./_html')
const { buildServiceRows } = require('./_service')
const { acompteRdv } = require('./_acompte')

// Lignes « Prix » + « Majoration créneau » (seulement si le créneau est majoré)
const majRowHtml = (majoration, baseNum) => majoration > 0 ? `<tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${baseNum}€</td></tr><tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Majoration créneau</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c"><strong>+${majoration}€</strong></td></tr>` : ''

// Mail « ✅ Rendez-vous confirmé » envoyé à la cliente (avec le lien d'annulation)
function mailConfirmation({ nomAffiche, service, baseService, baseSize, optsData, date_rdv, heure_rdv, majoration, baseNum, prixNum, acompteNum, resteNum, token }) {
  const majRow = majRowHtml(majoration, baseNum)
  return {
    subject: '✅ Rendez-vous confirmé — Honey Locks',
    html: `
        <div style="font-family:sans-serif;max-width:500px;margin:0 auto">
          <div style="background:#fff3cd;border-left:4px solid #ff8c00;border-radius:0 8px 8px 0;padding:14px 16px;margin-bottom:20px">
            <p style="margin:0;font-weight:700;color:#7a3f00;font-size:14px">⚠️ IMPORTANT : La réception de ce mail ne confirme pas le paiement de votre acompte. Votre rendez-vous ne sera confirmé qu'après réception de l'acompte sur PayPal. Si vous n'avez pas encore payé, merci de le faire dès maintenant.</p>
          </div>
          <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
          <p>Bonjour ${esc(nomAffiche)},</p>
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
          <p style="margin-top:16px;font-size:13px;color:#888">Tu ne peux pas venir ? <a href="https://honeylocks.fr/api/annulation?token=${encodeURIComponent(token || '')}" style="color:#c9a84c">Annule ton rendez-vous ici</a> — ⚠️ L'acompte reste non remboursable.</p>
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
  }
}

// Même mail reconstruit à partir de la ligne enregistrée : prix, majoration, acompte et lien d'annulation en base, rien n'est recalculé
function mailConfirmationDepuisRow(row) {
  let notes = {}
  try { notes = JSON.parse(row.notes || '{}') || {} } catch (e) {}
  const prixNum = parseFloat(String(row.prix == null ? '' : row.prix).replace('€', '').trim()) || 0
  const majoration = parseFloat(notes.majoration) > 0 ? parseFloat(notes.majoration) : 0
  const baseNum = Math.round((prixNum - majoration) * 100) / 100
  // Acompte enregistré à la réservation (notes.acompte) ; vieux RDV sans acompte enregistré : règle de l'admin
  const acStocke = parseFloat(notes.acompte)
  const acompteNum = notes.acompte != null && !isNaN(acStocke) ? acStocke : acompteRdv(notes, row.service)
  const resteNum = Math.max(0, prixNum - acompteNum)
  return mailConfirmation({
    nomAffiche: (row.cliente_nom || '').trim(),
    service: row.service, baseService: notes.baseService || null, baseSize: notes.baseSize || null, optsData: Array.isArray(notes.opts) ? notes.opts : [],
    date_rdv: row.date_rdv, heure_rdv: row.heure_rdv, majoration, baseNum, prixNum, acompteNum, resteNum, token: row.token_annulation
  })
}

// Mail « 🍯 Ton devis Honey Locks » (devis chiffré)
function mailDevis({ prenom, service, prixStr, message }) {
  return {
    subject: '🍯 Ton devis Honey Locks',
    html: `<div style="font-family:sans-serif;max-width:500px;margin:0 auto">
        <h2 style="color:#c9a84c">Honey Locks 🍯</h2>
        <p>Bonjour ${esc(prenom)},</p>
        <p>Voici ton devis personnalisé :</p>
        <table style="width:100%;border-collapse:collapse">
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prestation</strong></td><td style="padding:8px;border-bottom:1px solid #eee">${esc(service)}</td></tr>
          <tr><td style="padding:8px;border-bottom:1px solid #eee"><strong>Prix</strong></td><td style="padding:8px;border-bottom:1px solid #eee;color:#c9a84c;font-size:18px"><strong>${esc(prixStr)}€</strong></td></tr>
        </table>
        ${message ? `<p style="margin-top:16px;padding:12px;background:#f9f9f9;border-radius:8px">${esc(message).replace(/\n/g, '<br>')}</p>` : ''}
        <p style="margin-top:20px">Maintenant que tu as ton devis, tu peux réserver ton créneau directement ici 👉 <a href="https://honeylocks.fr">https://honeylocks.fr</a></p>
        <p style="color:#999;font-size:12px">Honey Locks · Lyon · Disponible 7j/7</p>
      </div>`
  }
}

// Même mail de devis reconstruit à partir de la ligne enregistrée (même lecture que l'admin : nombre de locks et note tirés du message)
function mailDevisDepuisRow(row) {
  let msg = row.notes || ''
  try { const o = JSON.parse(msg); if (o && typeof o === 'object') msg = o.message || '' } catch (e) {}
  msg = String(msg || '')
  const m = msg.match(/(\d+)\s*locks/i)
  const notes = msg.replace(/\d+\s*locks/i, '').replace(/Vanilles \+ mèches bouclées[^\n]*/, '').replace(/Sans coiffure protectrice[^\n]*/, '').trim()
  return mailDevis({
    prenom: (row.cliente_nom || row.cliente_email || '').split(' ')[0] || 'toi',
    service: 'Locks (' + (m ? m[1] : '?') + ' locks)',
    prixStr: String(row.prix == null ? '' : row.prix).replace('€', '').trim(),
    message: notes || row.service || ''
  })
}

module.exports = { majRowHtml, mailConfirmation, mailConfirmationDepuisRow, mailDevis, mailDevisDepuisRow }
