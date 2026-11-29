// Adresse email : nettoyage, contrôle du format, recherche des autres lignes avec la même adresse
// (fichier préfixé "_" : non exposé comme fonction par Vercel). Copie conforme du contrôle côté site : _normEmail / _emailOk dans index.html.

// Espaces retirés (y compris au milieu, souvent ajoutés par le clavier du téléphone) + minuscules
const normEmail = s => String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase()

// Format accepté : partie locale (lettres, chiffres, . _ % + -), un @, un domaine avec au moins un point et une extension de 2 lettres ou plus
function emailOk(e) {
  if (typeof e !== 'string' || e.length > 254) return false
  if (!/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e)) return false
  const [local, domaine] = e.split('@')
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || e.includes('..')) return false
  if (domaine.split('.').some(p => !p || p.startsWith('-') || p.endsWith('-'))) return false
  return true
}

const MSG_INVALIDE = "Adresse email invalide. Vérifie qu'elle ressemble à prenom@exemple.com (sans espace ni accent)."

// Autres RDV confirmés et devis ayant déjà cette adresse (insensible à la casse : d'anciens RDV ont des majuscules).
// Rien n'est fusionné : c'est seulement pour afficher un avertissement. -> { rdv, devis } ou null si la recherche échoue.
async function autresAvecEmail(email, excludeId) {
  // ilike : % et _ sont des jokers, ils sont échappés pour une comparaison exacte
  const motif = email.replace(/[\\%_]/g, c => '\\' + c)
  try {
    const r = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/reservations?cliente_email=ilike.${encodeURIComponent(motif)}&statut=in.(confirm%C3%A9,devis)&select=id,statut`,
      { headers: { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` } }
    )
    const rows = await r.json()
    if (!r.ok || !Array.isArray(rows)) return null
    const autres = rows.filter(x => String(x.id) !== String(excludeId))
    return { rdv: autres.filter(x => x.statut === 'confirmé').length, devis: autres.filter(x => x.statut === 'devis').length }
  } catch (e) {
    console.error('[email] recherche doublons:', e.message)
    return null
  }
}

// Met à jour UNIQUEMENT cliente_email de la ligne (id + statut), rien d'autre -> { row, ancien } ou { erreur, status }
async function changerEmail(id, statut, email) {
  const sbH = { 'apikey': process.env.SUPABASE_KEY, 'Authorization': `Bearer ${process.env.SUPABASE_KEY}` }
  const filtre = `id=eq.${encodeURIComponent(id)}&statut=eq.${encodeURIComponent(statut)}`
  const curRes = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?${filtre}&select=id,cliente_email`, { headers: sbH })
  const cur = (await curRes.json().catch(() => []))[0]
  if (!curRes.ok || !cur) return { status: 404, erreur: statut === 'devis' ? 'Devis introuvable.' : 'Réservation introuvable.' }
  const upd = await fetch(`${process.env.SUPABASE_URL}/rest/v1/reservations?${filtre}`, {
    method: 'PATCH',
    headers: { ...sbH, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ cliente_email: email })
  })
  const data = await upd.json().catch(() => null)
  const row = upd.ok && Array.isArray(data) ? data[0] : null
  if (!row) return { status: 500, erreur: "L'adresse n'a pas pu être enregistrée." }
  return { row, ancien: cur.cliente_email || '' }
}

// Traitement commun de l'action "email" (RDV : statut 'confirmé', devis : statut 'devis')
async function actionEmail(req, res, statut) {
  const id = req.body && req.body.id
  if (!id) return res.status(400).json({ error: 'id requis', message: 'Ligne introuvable.' })
  const email = normEmail(req.body.email)
  if (!emailOk(email)) return res.status(400).json({ error: 'email_invalide', message: MSG_INVALIDE })
  const r = await changerEmail(id, statut, email)
  if (r.erreur) return res.status(r.status).json({ error: 'erreur', message: r.erreur })
  const autres = await autresAvecEmail(email, id)
  console.log(`[email] ${statut} id=${id} : adresse corrigée`)
  return res.status(200).json({ success: true, email, ancien_email: r.ancien, autres })
}

module.exports = { normEmail, emailOk, MSG_INVALIDE, autresAvecEmail, changerEmail, actionEmail }
