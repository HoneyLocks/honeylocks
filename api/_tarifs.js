// Grille des prix côté serveur (fichier préfixé "_" : non exposé comme fonction par Vercel).
// ⚠️ Doit rester identique aux prix affichés dans index.html (cartes data-base, options data-price…).
// scripts/check-tarifs.js compare les deux à chaque déploiement Vercel et bloque le déploiement en cas d'écart,
// avec un message qui dit exactement quoi corriger. Pour changer un prix : le changer dans index.html ET ici.

// Prestations : id de la carte (data-id) -> nom (data-name), type (data-type), prix de base (data-base), disponible
const SERVICES = {
  'reprise':             { name: 'Retwist + Coiffure', type: 'devis', base: 0, dispo: true },
  'demelage':            { name: 'Démêlage de locks', type: 'devis', base: 0, dispo: true },
  'depart-courts':       { name: "Départ de locks · cheveux courts (jusqu'à la mâchoire)", type: 'size', base: 65, dispo: true },
  'depart-moyens-longs': { name: 'Départ de locks · cheveux moyens/longs (de la mâchoire aux épaules)', type: 'size', base: 75, dispo: true },
  'depart-extra-longs':  { name: 'Départ de locks · cheveux extra longs (sous les épaules)', type: 'size', base: 90, dispo: true },
  'vanilles-nattes':     { name: 'Vanilles / Nattes', type: 'vanille-taille', base: 50, dispo: true },
  'vanilles-fl':         { name: 'Vanilles fausses locks', type: 'vanille-taille', base: 50, dispo: true },
  'barrel-flat':         { name: 'Barrel twist / Flat twist', type: 'barrel', base: 35, dispo: false },
  'fulani':              { name: 'Fulani', type: 'fulani', base: 45, dispo: false },
  'tresses-n1':          { name: 'Tresses N1 · Classic', type: 'tresses-low', base: 20, dispo: false },
  'tresses-n2':          { name: 'Tresses N2 · Flow', type: 'tresses-low', base: 25, dispo: false },
  'tresses-n3':          { name: 'Tresses N3 · Details', type: 'tresses-high', base: 30, dispo: false },
  'tresses-n4':          { name: 'Tresses N4 · Signature', type: 'tresses-high', base: 20, dispo: false },
}

// Options à cocher (data-opt -> nom affiché, prix data-price), et types de prestation où elles existent
const OPTIONS = {
  'coif-prot':     { name: 'Coiffure protectrice', price: 5, types: ['size'] },
  'brushing':      { name: 'Brushing', price: 15, types: ['size', 'vanille-taille', 'tresses-low', 'tresses-high', 'barrel'] },
  'n-6a7':         { name: '6 à 7 tresses', price: 5, types: ['tresses-low', 'tresses-high'] },
  'n-8a9':         { name: '8 à 9 tresses', price: 10, types: ['tresses-low', 'tresses-high'] },
  'n-10plus':      { name: '+10 tresses', price: 15, types: ['tresses-low', 'tresses-high'] },
  'b-6a8':         { name: '6 à 8 barrels', price: 5, types: ['barrel'] },
  'b-8plus':       { name: 'Plus de 8 barrels', price: 10, types: ['barrel'] },
  'fulani-design': { name: 'Design devant', price: 0, types: ['fulani'] },
  'fulani-8plus':  { name: 'Plus de 8 devant', price: 5, types: ['fulani'] },
}

// Choix à valeur unique
const TECHNIQUES = ['Twist', 'Vanilles']                                  // départ de locks, +0 €
const TAILLES_DEPART = { 'Large': 0, 'Medium': 5 }                        // chips data-size (Medium : +5 dans pickSize)
const TAILLES_VANILLES = { 'Médium': 0, 'Large': -5 }                     // chips data-vtaille / data-price
const LONGUEURS_VANILLES = {                                              // data-long / data-price
  'long':  { name: 'Cheveux moyen/long', price: 5 },
  'xlong': { name: 'Cheveux extra long', price: 10 },
}
const FULANI_DEVANT = { 'Tresses plaquées': 0, 'Barrel twist': 0, 'Flat twist': 0 }      // data-ff
const FULANI_DERRIERE = { 'Vanilles': 0, 'Nattes': 0, 'Vanilles fausses locks': 5 }      // data-fb / data-price

// Devis (Retwist, Démêlage) : prix du devis validé en base, plus ces ajustements
const DEVIS_MECHES = { name: 'Vanilles + mèches bouclées', price: 20 }
const DEVIS_SANS_COIF = -5
// Options proposées selon le service du devis : Retwist = mèches + sans coiffure ; Démêlage et autres = aucune.
// Copie conforme côté site : fonction _devisOptions dans index.html.
const devisOptions = service => /^retwist/i.test(String(service || '').trim()) ? { meches: true, sansCoif: true } : { meches: false, sansCoif: false }

const err = (message) => ({ erreur: message })

/*
  Calcule le prix et les options d'une réservation à partir des CHOIX de la cliente (jamais des prix envoyés).
  choix = { svc_id, technique, taille, opts: [{ key, val }], fulaniFront, fulaniBack, sansCoif }
  devis = { service, prix } (dernier devis chiffré de la cliente) pour les prestations sur devis.
  Renvoie { erreur } ou { type, name, prix, opts: [{ key, name, price }], technique, taille, sansCoif }.
  L'ordre des options suit celui de la cliente (comme sur le site), les prix viennent de la grille.
*/
function calculer(choix, devis) {
  const svc = SERVICES[choix && choix.svc_id]
  if (!svc) return err('Prestation inconnue')
  if (!svc.dispo) return err('Cette prestation est indisponible pour le moment')
  const t = svc.type
  const res = { type: t, name: svc.name, prix: svc.base, opts: [], technique: null, taille: null, sansCoif: false }
  const vus = new Set()
  const add = (key, name, price) => { if (vus.has(key)) return; vus.add(key); res.opts.push({ key, name, price }); res.prix += price }

  if (t === 'devis') {
    if (!devis || !(devis.prix > 0)) return err("Aucun devis validé n'a été trouvé pour cet email")
    res.name = devis.service || svc.name
    res.prix = devis.prix
  }
  if (t === 'size') {
    if (!TECHNIQUES.includes(choix.technique)) return err('Technique manquante')
    if (!(choix.taille in TAILLES_DEPART)) return err('Taille manquante')
    res.technique = choix.technique; res.taille = choix.taille
  }
  if (t === 'vanille-taille') {
    if (!(choix.taille in TAILLES_VANILLES)) return err('Taille manquante')
    res.taille = choix.taille
  }
  if (t === 'fulani') {
    if (!(choix.fulaniFront in FULANI_DEVANT) || !(choix.fulaniBack in FULANI_DERRIERE)) return err('Choix Fulani incomplet')
    res.name = 'Fulani · ' + [choix.fulaniFront + ' devant', choix.fulaniBack + ' derrière'].join(' / ')
  }

  for (const o of (Array.isArray(choix.opts) ? choix.opts : [])) {
    const key = o && o.key
    if (key === 'size' && t === 'size') { if (TAILLES_DEPART[res.taille]) add('size', 'Taille ' + res.taille, TAILLES_DEPART[res.taille]) }
    else if (key === 'vtaille' && t === 'vanille-taille') { if (TAILLES_VANILLES[res.taille]) add('vtaille', 'Taille ' + res.taille, TAILLES_VANILLES[res.taille]) }
    else if (key === 'long' && t === 'vanille-taille' && LONGUEURS_VANILLES[o.val]) add('long', LONGUEURS_VANILLES[o.val].name, LONGUEURS_VANILLES[o.val].price)
    else if (key === 'fulaniBack' && t === 'fulani') { if (FULANI_DERRIERE[choix.fulaniBack]) add('fulaniBack', 'Fausses locks derrière', FULANI_DERRIERE[choix.fulaniBack]) }
    else if (key === 'meches' && t === 'devis' && devisOptions(res.name).meches) add('meches', DEVIS_MECHES.name, DEVIS_MECHES.price)
    else if (OPTIONS[key] && OPTIONS[key].types.includes(t)) add(key, OPTIONS[key].name, OPTIONS[key].price)
    else return err('Option non valable pour cette prestation')
  }
  // Une taille payante doit apparaître comme option (le site l'ajoute toujours) : on l'ajoute si elle manque
  if (t === 'size' && TAILLES_DEPART[res.taille] && !vus.has('size')) add('size', 'Taille ' + res.taille, TAILLES_DEPART[res.taille])
  if (t === 'vanille-taille' && TAILLES_VANILLES[res.taille] && !vus.has('vtaille')) add('vtaille', 'Taille ' + res.taille, TAILLES_VANILLES[res.taille])
  if (t === 'fulani' && FULANI_DERRIERE[choix.fulaniBack] && !vus.has('fulaniBack')) add('fulaniBack', 'Fausses locks derrière', FULANI_DERRIERE[choix.fulaniBack])

  if (t === 'devis' && choix.sansCoif) {
    if (!devisOptions(res.name).sansCoif) return err('Option non valable pour cette prestation')
    res.sansCoif = true; res.prix += DEVIS_SANS_COIF
  }
  return res
}

module.exports = {
  SERVICES, OPTIONS, TECHNIQUES, TAILLES_DEPART, TAILLES_VANILLES, LONGUEURS_VANILLES,
  FULANI_DEVANT, FULANI_DERRIERE, DEVIS_MECHES, DEVIS_SANS_COIF, devisOptions, calculer,
}
