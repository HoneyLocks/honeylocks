// Échappement HTML des textes venant des clientes, pour les mails (fichier préfixé "_" : non exposé par Vercel)

// Texte -> HTML sûr (pseudo, message, email, service, notes…)
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Photo acceptée seulement si c'est une URL du bucket Supabase public "photo-devis" de ce projet,
// ou une image JPEG en base64 (anciens devis / photos compressées par le site). Sinon : '' (ignorée).
function safePhotoUrl(src) {
  src = String(src || '')
  const base = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '')
  if (base && src.startsWith(base + '/storage/v1/object/public/photo-devis/') &&
      /^[A-Za-z0-9._\/-]+$/.test(src.slice(base.length + '/storage/v1/object/public/photo-devis/'.length))) return src
  if (/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(src)) return src
  return ''
}

// Valeur d'une ligne du fichier calendrier .ics : pas de retour à la ligne ni de séparateurs iCal
const icsText = s => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1')

// Date lisible en français : "2026-12-10" (+ "10:30") -> "jeudi 10 décembre à 10:30"
function dateFr(iso, heure) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''))
  if (!m) return String(iso || '') + (heure ? ' à ' + heure : '')
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  const jours = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
  const mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
  return jours[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + mois[d.getUTCMonth()] + (heure ? ' à ' + heure : '')
}

module.exports = { esc, safePhotoUrl, icsText, dateFr }
