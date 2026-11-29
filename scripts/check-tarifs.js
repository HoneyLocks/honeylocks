#!/usr/bin/env node
// Contrôle lancé à chaque déploiement Vercel (script "vercel-build" de package.json) :
// compare les prix affichés dans index.html à la grille du serveur (api/_tarifs.js).
// - Écart de prix / prestation manquante : le déploiement est BLOQUÉ, avec la liste exacte de ce qu'il faut corriger.
// - Élément introuvable dans la page (structure modifiée) : simple avertissement, le déploiement continue.
// Un déploiement qui ne touche pas aux prix passe donc toujours.

const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')

const erreurs = []
const avertissements = []
const fin = () => {
  avertissements.forEach(a => console.log('⚠️  ' + a))
  if (erreurs.length) {
    console.error('\n❌ DÉPLOIEMENT BLOQUÉ : les prix du site (index.html) et du serveur (api/_tarifs.js) ne correspondent plus.\n')
    erreurs.forEach((e, i) => console.error(`  ${i + 1}. ${e}`))
    console.error('\n→ Mets la même valeur aux deux endroits, puis redéploie (commit + push).')
    console.error("  Rien n'a été mis en ligne : le site actuel continue de fonctionner normalement.\n")
    process.exit(1)
  }
  console.log('✅ Prix vérifiés : index.html et api/_tarifs.js correspondent.')
  process.exit(0)
}

let html, T
try {
  html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  T = require(path.join(root, 'api', '_tarifs.js'))
} catch (e) {
  avertissements.push('Contrôle des prix ignoré (fichier illisible) : ' + e.message)
  fin()
}

const attr = (tag, name) => { const m = new RegExp(name + '="([^"]*)"').exec(tag); return m ? m[1] : null }
const bloc = id => { const i = html.indexOf(`id="${id}"`); if (i < 0) return null; const j = html.indexOf('id="', i + 5); return html.slice(i, j < 0 ? undefined : j + 2000) }
const ecart = (quoi, site, serveur, ou) => erreurs.push(`${quoi} : index.html = ${site}, api/_tarifs.js = ${serveur}. À corriger dans ${ou}.`)

// 1. Cartes des prestations
const cartes = {}
for (const m of html.matchAll(/<div class="svc( disabled)?"[^>]*data-id="[^"]+"[^>]*>/g)) {
  const tag = m[0]
  cartes[attr(tag, 'data-id')] = { name: attr(tag, 'data-name'), type: attr(tag, 'data-type'), base: Number(attr(tag, 'data-base')), dispo: !m[1] }
}
if (!Object.keys(cartes).length) avertissements.push('Aucune carte de prestation trouvée dans index.html : contrôle des cartes ignoré.')
else {
  for (const [id, c] of Object.entries(cartes)) {
    const s = T.SERVICES[id]
    const ou = `api/_tarifs.js → SERVICES['${id}']`
    if (!s) { erreurs.push(`Prestation « ${c.name} » (data-id="${id}") présente sur le site mais absente de api/_tarifs.js. Ajoute-la dans SERVICES avec base: ${c.base}, type: '${c.type}', dispo: ${c.dispo}.`); continue }
    if (s.base !== c.base) ecart(`Prix de base de « ${c.name} »`, `${c.base} € (data-base)`, `${s.base} €`, `${ou}.base`)
    if (s.type !== c.type) ecart(`Type de « ${c.name} »`, `'${c.type}'`, `'${s.type}'`, `${ou}.type`)
    if (s.name !== c.name) ecart(`Nom de « ${id} »`, `« ${c.name} »`, `« ${s.name} »`, `${ou}.name`)
    if (s.dispo !== c.dispo) erreurs.push(`« ${c.name} » est ${c.dispo ? 'disponible' : 'indisponible'} sur le site mais ${s.dispo ? 'disponible' : 'indisponible'} dans api/_tarifs.js. À corriger dans ${ou}.dispo (mettre ${c.dispo}).`)
  }
  for (const [id, s] of Object.entries(T.SERVICES))
    if (!cartes[id]) erreurs.push(`Prestation « ${s.name} » (SERVICES['${id}']) présente dans api/_tarifs.js mais plus sur le site. Retire-la de api/_tarifs.js ou remets la carte dans index.html.`)
}

// 2. Options à cocher (data-opt / data-price / opt-name)
const optsVues = new Set()
for (const m of html.matchAll(/<div class="opt-row" data-opt="([^"]+)" data-price="([^"]*)"[^>]*>\s*<div>\s*<div class="opt-name">([^<]*)<\/div>/g)) {
  const [, key, price, name] = m
  optsVues.add(key)
  const o = T.OPTIONS[key]
  if (!o) { erreurs.push(`Option « ${name.trim()} » (data-opt="${key}") présente sur le site mais absente de api/_tarifs.js. Ajoute-la dans OPTIONS avec price: ${Number(price)}.`); continue }
  if (o.price !== Number(price)) ecart(`Prix de l'option « ${name.trim()} »`, `${Number(price)} € (data-price)`, `${o.price} €`, `api/_tarifs.js → OPTIONS['${key}'].price`)
  if (o.name !== name.trim()) ecart(`Nom de l'option ${key}`, `« ${name.trim()} »`, `« ${o.name} »`, `api/_tarifs.js → OPTIONS['${key}'].name`)
}
if (!optsVues.size) avertissements.push('Aucune option trouvée dans index.html : contrôle des options ignoré.')
else for (const key of Object.keys(T.OPTIONS)) if (!optsVues.has(key)) erreurs.push(`Option OPTIONS['${key}'] présente dans api/_tarifs.js mais plus sur le site. Retire-la de api/_tarifs.js ou remets-la dans index.html.`)

// 3. Choix à valeur unique (chips)
function chips(blocId, dataAttr, grille, nomGrille, prixDansLibelle) {
  const b = bloc(blocId)
  if (!b) { avertissements.push(`Bloc #${blocId} introuvable dans index.html : contrôle de ${nomGrille} ignoré.`); return }
  const vus = new Set()
  for (const m of b.matchAll(new RegExp(`<div class="chip[^"]*" ${dataAttr}="([^"]+)"([^>]*)>([^<]*(?:<span[^>]*>([^<]*)<\\/span>)?)`, 'g'))) {
    const val = m[1]; vus.add(val)
    let prix = attr(m[2], 'data-price')
    if (prix === null && prixDansLibelle) { const p = /([+−-])\s*(\d+)\s*€/.exec(m[4] || ''); prix = p ? (p[1] === '+' ? '' : '-') + p[2] : '0' }
    if (prix === null) prix = '0'
    if (!(val in grille)) { erreurs.push(`Choix « ${val} » (${dataAttr}) présent sur le site mais absent de api/_tarifs.js → ${nomGrille}.`); continue }
    if (grille[val] !== Number(prix)) ecart(`Prix du choix « ${val} »`, `${Number(prix)} €`, `${grille[val]} €`, `api/_tarifs.js → ${nomGrille}['${val}']`)
  }
  for (const val of Object.keys(grille)) if (!vus.has(val)) erreurs.push(`Choix « ${val} » présent dans api/_tarifs.js → ${nomGrille} mais plus sur le site.`)
}
chips('size-block', 'data-size', T.TAILLES_DEPART, 'TAILLES_DEPART', true)
chips('vanille-taille-block', 'data-vtaille', T.TAILLES_VANILLES, 'TAILLES_VANILLES', false)
chips('fulani-block', 'data-ff', T.FULANI_DEVANT, 'FULANI_DEVANT', false)
chips('fulani-block', 'data-fb', T.FULANI_DERRIERE, 'FULANI_DERRIERE', false)
{
  const b = bloc('technique-block')
  if (!b) avertissements.push('Bloc #technique-block introuvable : contrôle des techniques ignoré.')
  else {
    const vus = [...b.matchAll(/data-technique="([^"]+)"/g)].map(m => m[1])
    if (vus.join('|') !== T.TECHNIQUES.join('|')) ecart('Techniques de départ de locks', vus.join(', '), T.TECHNIQUES.join(', '), 'api/_tarifs.js → TECHNIQUES')
  }
}

// 4. Longueur des cheveux (vanilles)
{
  const b = bloc('long-wrap-vanille')
  if (!b) avertissements.push('Bloc #long-wrap-vanille introuvable : contrôle des longueurs ignoré.')
  else for (const m of b.matchAll(/data-long="([^"]+)" data-price="([^"]*)"[^>]*>\s*<div>\s*<div class="opt-name">([^<]*)</g)) {
    const [, key, price, name] = m; const g = T.LONGUEURS_VANILLES[key]
    if (!g) { erreurs.push(`Longueur « ${name.trim()} » (data-long="${key}") absente de api/_tarifs.js → LONGUEURS_VANILLES.`); continue }
    if (g.price !== Number(price)) ecart(`Prix de « ${name.trim()} »`, `${Number(price)} €`, `${g.price} €`, `api/_tarifs.js → LONGUEURS_VANILLES['${key}'].price`)
  }
}

// 5. Prix écrits dans le code du site (taille Medium, mèches et sans coiffure des devis)
function code(re, attendu, quoi, ou) {
  const m = re.exec(html)
  if (!m) { avertissements.push(`${quoi} introuvable dans le code de index.html : contrôle ignoré.`); return }
  if (Number(m[1]) !== attendu) ecart(quoi, `${m[1]} €`, `${attendu} €`, ou)
}
code(/name:'Taille Medium',price:(\d+)\}/, T.TAILLES_DEPART.Medium, 'Supplément taille Medium (fonction pickSize)', "api/_tarifs.js → TAILLES_DEPART['Medium'] (ou index.html, fonction pickSize)")
code(/key:'meches',name:'Vanilles \+ mèches bouclées',price:(\d+)\}/, T.DEVIS_MECHES.price, 'Option devis « Vanilles + mèches bouclées » (fonction bookAfterDevis)', 'api/_tarifs.js → DEVIS_MECHES.price')
code(/\(S\.sansCoif\?(\d+):0\)/, -T.DEVIS_SANS_COIF, 'Réduction devis « Sans coiffure protectrice » (fonction bookAfterDevis)', 'api/_tarifs.js → DEVIS_SANS_COIF (valeur négative)')

fin()
