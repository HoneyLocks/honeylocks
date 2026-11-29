const { esc } = require('./_html')

// Libellé des prestations (fichier préfixé "_" : non exposé comme fonction par Vercel)
// formatService est la copie conforme de celle d'index.html : garder les deux identiques.

const COIF_AVEC = 'Avec coiffure protectrice (+5€)'
const COIF_SANS = 'Sans coiffure protectrice'
const isCoif = s => /^(\+\s*|avec )?coiffure protectrice/i.test((s || '').trim())
const isSansCoif = s => /^sans coiffure protectrice/i.test((s || '').trim())

// Normalise un libellé "Départ de locks · …" (idempotent : peut être appliquée sur son propre résultat).
// Coiffure protectrice : une seule mention, "Avec … (+5€)" si elle a été prise, sinon "Sans …".
function formatService(svc) {
  svc = (svc || '').toString()
  // Retwist sur devis sans coiffure protectrice : jamais « + Coiffure » et « Sans coiffure » ensemble
  if (/^retwist/i.test(svc) && /(^| · )sans coiffure protectrice/i.test(svc)) {
    const rOthers = []
    svc.split(' · ').slice(1).forEach(raw => { const p = raw.trim(); if (p && !/^sans coiffure protectrice/i.test(p) && rOthers.indexOf(p) === -1) rOthers.push(p) })
    return ['Retwist'].concat(rOthers).concat(['Sans coiffure protectrice (−5€)']).join(' · ')
  }
  if (svc.indexOf('Départ de locks') !== 0) return svc
  let tech = null, len = null, size = null, coif = false
  const others = []
  svc.split(' · ').forEach(raw => {
    const p = raw.trim(), pl = p.toLowerCase()
    if (!p || pl === 'départ de locks') return
    let known = true
    const l = /^(cheveux )?(courts?|moyens?\/longs?|extra longs?)\b/.exec(pl)
    if (l) len = /court/.test(l[2]) ? 'Courts' : /extra/.test(l[2]) ? 'Extra longs' : 'Moyens/Longs'
    else if (/(^|en )twists?$/.test(pl)) tech = 'Twist'
    else if (/(^|en )vanilles?$/.test(pl)) tech = 'Vanilles'
    else if (/^(taille )?(medium|large)\b/.test(pl)) size = /medium/.test(pl) ? 'Medium' : 'Large'
    else if (isSansCoif(pl)) {}
    else if (isCoif(pl)) coif = true
    else known = false
    if (!known && !/^départ de locks|^cheveux /.test(pl) && others.indexOf(p) === -1) others.push(p)
  })
  let out = ['Départ de locks']
  if (tech) out.push(tech)
  if (len) out.push(len)
  if (size) out.push('Taille ' + size)
  out = out.concat(others)
  out.push(coif ? COIF_AVEC : COIF_SANS)
  return out.join(' · ')
}

// Lignes "Prestation" des mails (confirmation, rappel J-1).
// Départ de locks : une seule ligne coiffure protectrice, déduite du libellé complet et des options.
function buildServiceRows(service, baseService, baseSize, optsData) {
  let baseName = baseService || service
  let opts = []
  if (baseSize) opts.push({ name: baseSize, price: 0 })
  if (Array.isArray(optsData)) optsData.forEach(o => opts.push(o))

  if (/^Départ de locks/.test((baseService || service || '').trim())) {
    const coif = formatService(service || baseService).endsWith(COIF_AVEC) ||
      opts.some(o => o && (o.key === 'coif-prot' || isCoif(o.name)))
    baseName = formatService(baseName).replace(/ · (Avec|Sans) coiffure protectrice.*$/, '')
    // Taille : Medium arrive en option (+5€), mais Large (+0€) n'est ni dans baseService ni dans les options :
    // on la reprend du libellé complet si elle n'apparaît nulle part.
    const taille = / · (Taille (?:Medium|Large))\b/.exec(formatService(service || baseService))
    if (taille && !/ · Taille /.test(baseName) && !opts.some(o => o && /^taille /i.test((o.name || '').trim())))
      baseName += ' · ' + taille[1]
    opts = opts.filter(o => o && !(o.key === 'coif-prot' || isCoif(o.name) || isSansCoif(o.name)))
    opts.push(coif ? { name: 'Avec coiffure protectrice', price: 5 } : { name: COIF_SANS, price: 0 })
  }

  // Retwist sur devis sans coiffure protectrice : prestation « Retwist » + ligne « −5€ Sans coiffure protectrice »
  else if (/^retwist/i.test((baseService || service || '').trim()) && /(^| · )sans coiffure protectrice/i.test(service || '')) {
    baseName = baseService
      ? String(baseService).replace(/\s*\+\s*coiffure\s*$/i, '')
      : formatService(service).replace(/ · Sans coiffure protectrice.*$/, '')
    opts = opts.filter(o => o && !isSansCoif(o.name))
    opts.push({ name: COIF_SANS, price: -5 })
  }

  const tdBase = 'padding:8px;border-bottom:1px solid #eee'
  let html = `<tr>
    <td style="${tdBase};vertical-align:top"><strong>Prestation</strong></td>
    <td style="${tdBase}">${esc(baseName)}</td>
  </tr>`

  opts.forEach((o, i) => {
    const isLast = i === opts.length - 1
    const pad = isLast ? '4px 8px 10px' : '2px 8px'
    const border = isLast ? '1px solid #eee' : 'none'
    const pr = parseFloat(o.price) || 0
    const priceTag = pr > 0 ? `+${pr}€` : pr < 0 ? `${pr}€` : '+0€'
    html += `<tr>
      <td style="padding:${pad};border-bottom:${border}"></td>
      <td style="padding:${pad};border-bottom:${border};color:#555;font-size:13px">
        <span style="color:#c9a84c;font-weight:600">${priceTag}</span> ${esc(o.name)}
      </td>
    </tr>`
  })
  return html
}

module.exports = { formatService, buildServiceRows }
