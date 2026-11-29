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

module.exports = { esc, safePhotoUrl, icsText }
