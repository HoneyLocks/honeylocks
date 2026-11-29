const { requireAdmin, isAdmin } = require('./_auth')
module.exports = async (req, res) => {
  if (!requireAdmin(req, res)) return
  res.setHeader('Access-Control-Allow-Origin', '*')

  const headers = {
    'apikey': process.env.SUPABASE_KEY,
    'Authorization': `Bearer ${process.env.SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation'
  }

  // Seul mode : 'old' (par défaut) = RDV confirmés passés. Les devis et le reste de la table ne sont jamais touchés.
  // L'ancien mode 'all' (suppression de toute la table) a été retiré : tout autre mode est refusé sans rien supprimer.
  const mode = (req.query && req.query.mode) || 'old'
  if (mode !== 'old') return res.status(400).json({ error: 'mode non supporté' })

  // mode par défaut 'old' : supprime les réservations confirmées passées (même logique que rappels.js)
  const today = new Date().toISOString().split('T')[0]
  const delRes = await fetch(
    `${process.env.SUPABASE_URL}/rest/v1/reservations?statut=eq.confirmé&date_rdv=lt.${today}`,
    { method: 'DELETE', headers }
  )
  const deleted = await delRes.json()
  const count = Array.isArray(deleted) ? deleted.length : 0

  console.log(`[cleanup] mode=old ${today} — ${count} réservation(s) passée(s) supprimée(s)`)
  res.status(200).json({ success: true, deleted: count, before: today })
}
