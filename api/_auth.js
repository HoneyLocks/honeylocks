// Contrôle d'accès admin (fichier préfixé "_" : non exposé comme fonction par Vercel)
const crypto = require('crypto')

function isAdmin(req) {
  const expected = process.env.ADMIN_PASSWORD
  const given = req.headers && req.headers['x-admin-key']
  if (!expected || typeof given !== 'string' || !given) return false
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

// Renvoie true si autorisé, sinon répond 401 et renvoie false
function requireAdmin(req, res) {
  if (isAdmin(req)) return true
  res.status(401).json({ error: 'Accès admin refusé' })
  return false
}

// Tâches planifiées (rappels J-1, futur email du 1er décembre…) : secret CRON_SECRET (variable Vercel),
// accepté en en-tête "Authorization: Bearer <secret>" (Vercel Cron l'envoie tout seul) ou en paramètre ?secret=<secret>
function isCron(req) {
  const expected = process.env.CRON_SECRET
  if (!expected) return false
  const auth = (req.headers && req.headers.authorization) || ''
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String((req.query && req.query.secret) || '')
  if (!given) return false
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}

// Renvoie true si autorisé, sinon répond 401 (rien n'est exécuté) et renvoie false
function requireCron(req, res) {
  if (isCron(req)) return true
  res.status(401).json({ error: 'Accès refusé' })
  return false
}

module.exports = { isAdmin, requireAdmin, isCron, requireCron }
