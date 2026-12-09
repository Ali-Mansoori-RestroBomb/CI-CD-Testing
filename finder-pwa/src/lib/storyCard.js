// storyCard.js — client-side 9:16 (1080×1920) Insta-Story vibe-card renderer.
//
// Pure helpers (vibeOf / wrapLines / VIBE_GRADIENTS) are exported + unit-tested.
// The canvas draw is smoke-level (jsdom's 2D context is limited).
//
// The crux: toBlob() MUST survive a cross-origin (tainted) photo by degrading to
// gradient-only so the PNG export never breaks.

import QRCode from 'qrcode'

// ---------------------------------------------------------------------------
// Palette — reused from the app's Bombay Late Night tokens (tailwind.config.js).
// ---------------------------------------------------------------------------
const CANVAS = '#0a0a0a' // night-sky black
const CREAM = '#fef4e8' // streetlamp warmth, primary text
const MAGENTA = '#ff007a'
const MAGENTA_GLOW = '#ff3a98'
const ACID = '#c4ff00'
const ACID_GLOW = '#daff5e'
const CREAM_300 = '#f0cb91'
const CYAN = '#00d9ff'
const CYAN_GLOW = '#5ce6ff'
const FLAME = '#ea580c'
const FLAME_400 = '#fb923c'

// Each vibe → a 2-3 stop gradient (dark anchor → brand glow) for the base layer.
export const VIBE_GRADIENTS = {
  date: ['#2a0014', MAGENTA, MAGENTA_GLOW], // magenta — paan-shop pink
  friends: ['#1a2400', ACID, ACID_GLOW], // acid — streetlight chartreuse
  family: ['#241a0a', CREAM_300, CREAM], // cream — warm streetlamp
  solo: ['#001c24', CYAN, CYAN_GLOW], // cyan — headlight
  celebration: ['#240a00', FLAME, FLAME_400], // flame — brand orange
}

// ---------------------------------------------------------------------------
// vibeOf — lowercase keyword map → one of the 5 vibes; default 'friends'.
// Order matters: 'date' keywords (incl. anniversary) win before 'celebration'.
// ---------------------------------------------------------------------------
export function vibeOf(tag) {
  const t = String(tag || '').toLowerCase()
  if (/\b(date|romantic|romance|anniversary|love|valentine)\b|romantic/.test(t)) return 'date'
  if (/\b(family|parents|kids|mom|dad|mum|grand)\b|family/.test(t)) return 'family'
  if (/celebrat|birthday|party|bday|congrats|graduation/.test(t)) return 'celebration'
  if (/\b(solo|coffee|work|me[- ]?time|alone|reading|study)\b|solo|coffee/.test(t)) return 'solo'
  return 'friends'
}

// ---------------------------------------------------------------------------
// wrapLines — greedy word-wrap to ≤2 lines, ellipsis the 2nd if it overflows.
// ---------------------------------------------------------------------------
export function wrapLines(text, maxChars) {
  const max = Math.max(1, maxChars | 0)
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']

  // Greedy word-wrap into as many lines as needed, then truncate to 2.
  const all = []
  let cur = ''
  for (const word of words) {
    const candidate = cur ? `${cur} ${word}` : word
    if (candidate.length <= max || !cur) {
      cur = candidate
    } else {
      all.push(cur)
      cur = word
    }
  }
  if (cur) all.push(cur)

  if (all.length <= 2) return all

  // Overflow: keep line 1, cram the rest into line 2 with an ellipsis.
  const first = all[0]
  let rest = all.slice(1).join(' ')
  if (rest.length > max - 1) {
    rest = rest.slice(0, Math.max(0, max - 1)).trimEnd() + '…'
  }
  return [first, rest]
}

// ---------------------------------------------------------------------------
// loadFonts — best-effort preload so the canvas draws in the real faces.
// Never throws.
// ---------------------------------------------------------------------------
async function loadFonts() {
  try {
    if (!document?.fonts?.load) return
    await Promise.allSettled([
      document.fonts.load('700 96px "Bricolage Grotesque"'),
      document.fonts.load('500 32px "Geist"'),
      document.fonts.load('500 28px "JetBrains Mono"'),
    ])
  } catch {
    // ignore — fall back to system fonts rather than block the draw
  }
}

// ---------------------------------------------------------------------------
// loadImage — best-effort photo load. Resolves null on failure / no url so the
// caller can degrade to gradient-only.
// ---------------------------------------------------------------------------
function loadImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null)
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = url
    } catch {
      resolve(null)
    }
  })
}

// ---------------------------------------------------------------------------
// Small canvas helpers
// ---------------------------------------------------------------------------
function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

// cover-fit an image into a box (object-fit: cover)
function drawCover(ctx, img, x, y, w, h) {
  const iw = img.width || 1
  const ih = img.height || 1
  const scale = Math.max(w / iw, h / ih)
  const dw = iw * scale
  const dh = ih * scale
  const dx = x + (w - dw) / 2
  const dy = y + (h - dh) / 2
  ctx.drawImage(img, dx, dy, dw, dh)
}

// ---------------------------------------------------------------------------
// drawCard — the actual layer drawing (1080×1920).
// ---------------------------------------------------------------------------
async function drawCard(canvas, opts, { withPhoto }) {
  const W = 1080
  const H = 1920
  const ctx = canvas.getContext('2d')
  if (!ctx) return // jsdom may hand back null — bail quietly

  const vibe = vibeOf(opts.tag)
  const stops = VIBE_GRADIENTS[vibe] || VIBE_GRADIENTS.friends

  // ---- Base layer: photo (cover-fit + darkened) or vibe gradient ----
  ctx.fillStyle = CANVAS
  ctx.fillRect(0, 0, W, H)

  if (withPhoto && opts._img) {
    try {
      drawCover(ctx, opts._img, 0, 0, W, H)
      // darken so text + gradient read clearly
      ctx.fillStyle = 'rgba(10,10,10,0.32)'
      ctx.fillRect(0, 0, W, H)
    } catch {
      // drawing failed → fall through to gradient
      paintVibeGradient(ctx, W, H, stops)
    }
  } else {
    paintVibeGradient(ctx, W, H, stops)
  }

  // ---- Grain: a few hundred low-alpha dots (Math.random is fine in app code) ----
  ctx.save()
  ctx.fillStyle = CREAM
  ctx.globalAlpha = 0.04
  for (let i = 0; i < 600; i++) {
    const x = Math.random() * W
    const y = Math.random() * H
    ctx.fillRect(x, y, 1.5, 1.5)
  }
  ctx.restore()

  // ---- Bottom gradient mask for legibility ----
  const mask = ctx.createLinearGradient(0, H * 0.42, 0, H)
  mask.addColorStop(0, 'rgba(10,10,10,0)')
  mask.addColorStop(0.55, 'rgba(10,10,10,0.55)')
  mask.addColorStop(1, 'rgba(10,10,10,0.94)')
  ctx.fillStyle = mask
  ctx.fillRect(0, 0, W, H)

  const pad = 88

  // ---- Vibe-tag pill (above the name) ----
  const pillLabel = String(opts.tag || vibe).toUpperCase()
  ctx.font = '500 30px "JetBrains Mono", monospace'
  const pillTextW = ctx.measureText(pillLabel).width
  const pillH = 64
  const pillW = pillTextW + 56
  const pillY = H - 720
  roundRect(ctx, pad, pillY, pillW, pillH, pillH / 2)
  ctx.fillStyle = stops[stops.length - 1]
  ctx.fill()
  ctx.fillStyle = CANVAS
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(pillLabel, pad + 28, pillY + pillH / 2 + 1)

  // ---- Place name (Bricolage, large, bottom third) ----
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = CREAM
  const nameSize = 118
  ctx.font = `700 ${nameSize}px "Bricolage Grotesque", serif`
  const nameLines = wrapLines(opts.name || '', 13)
  let ny = H - 470
  for (const ln of nameLines) {
    ctx.fillText(ln, pad, ny)
    ny += nameSize * 1.02
  }

  // ---- Area + rating (Geist / mono) ----
  ctx.fillStyle = 'rgba(254,244,232,0.78)'
  ctx.font = '500 40px "Geist", system-ui, sans-serif'
  const metaParts = []
  if (opts.area) metaParts.push(opts.area)
  if (opts.rating != null && opts.rating !== '') metaParts.push(`${opts.rating} stars`)
  if (metaParts.length) {
    ctx.fillText(metaParts.join('  ·  '), pad, ny + 18)
  }

  // ---- QR (bottom-left → deep-dive URL) ----
  if (opts.qrUrl) {
    try {
      const qrDataUrl = await QRCode.toDataURL(opts.qrUrl, { margin: 1, width: 180 })
      const qrImg = await loadImage(qrDataUrl) // data: URL never taints
      if (qrImg) {
        const qrSize = 180
        const qrX = pad
        const qrY = H - pad - qrSize
        // white quiet-zone backing for scannability
        roundRect(ctx, qrX - 14, qrY - 14, qrSize + 28, qrSize + 28, 18)
        ctx.fillStyle = '#ffffff'
        ctx.fill()
        ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize)
      }
    } catch {
      // QR generation failed — skip it rather than break the card
    }
  }

  // ---- 'restrobomb' wordmark (bottom-right) ----
  ctx.fillStyle = stops[stops.length - 1]
  ctx.font = '700 44px "Bricolage Grotesque", serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('restrobomb', W - pad, H - pad - 24)
  ctx.textAlign = 'left'
}

function paintVibeGradient(ctx, W, H, stops) {
  const grad = ctx.createLinearGradient(0, 0, W * 0.6, H)
  if (stops.length === 1) {
    grad.addColorStop(0, stops[0])
    grad.addColorStop(1, stops[0])
  } else {
    stops.forEach((c, i) => grad.addColorStop(i / (stops.length - 1), c))
  }
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, W, H)
}

// ---------------------------------------------------------------------------
// render — set 1080×1920, preload fonts + photo, draw.
// ---------------------------------------------------------------------------
export async function render(canvas, opts = {}) {
  canvas.width = 1080
  canvas.height = 1920
  await loadFonts()
  const img = await loadImage(opts.photoUrl)
  await drawCard(canvas, { ...opts, _img: img }, { withPhoto: !!img })
  return canvas
}

// ---------------------------------------------------------------------------
// toBlob — taint-safe PNG export. A cross-origin photo taints the canvas and
// makes toBlob throw / yield null → re-render gradient-only and export.
// GUARANTEES a valid PNG.
// ---------------------------------------------------------------------------
export async function toBlob(opts = {}) {
  const canvas = document.createElement('canvas')
  await render(canvas, opts)
  try {
    return await new Promise((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('no blob'))), 'image/png')
    )
  } catch {
    // cross-origin photo tainted the canvas → re-render gradient-only and export
    const c2 = document.createElement('canvas')
    await render(c2, { ...opts, photoUrl: null })
    return await new Promise((res, rej) =>
      c2.toBlob((b) => (b ? res(b) : rej(new Error('no blob'))), 'image/png')
    )
  }
}
