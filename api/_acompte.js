// Acompte d'une réservation (fichier préfixé "_" : non exposé comme fonction par Vercel).
// Règle unique, utilisée partout (admin, « Payer mon acompte », rappels, rappel acompte) :
// - acompte enregistré dans la réservation (notes.acompte) : toujours utilisé tel quel ;
// - sinon (vieux RDV d'avant l'enregistrement de l'acompte) : Départ de locks, Retwist, Démêlage = 20 € ; le reste = 15 €.
// Copie conforme côté site : fonction _acompteRdv dans index.html.
function acompteRdv(notes, service) {
  const a = parseFloat(notes && notes.acompte)
  if (a > 0) return a
  const s = String(service || '')
  return (s.includes('Retwist') || s.includes('Démêl') || s.includes('Départ')) ? 20 : 15
}

module.exports = { acompteRdv }
