// Drag-the-map location picker for diners whose browser won't give us GPS. The map
// pans under a FIXED centre pin (no Leaflet marker → no bundler icon issues); "Use this
// spot" returns the map centre as precise {lat,lng}. Leaflet JS is dynamically imported
// so it stays out of the main bundle; only its small CSS is static.
import { useEffect, useRef, useState } from 'react'
import 'leaflet/dist/leaflet.css'

const MUMBAI = { lat: 19.0760, lng: 72.8777 }

export function MapPinPicker({ open, initial, onConfirm, onClose }) {
  const elRef = useRef(null)
  const mapRef = useRef(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    let map
    let cancelled = false
    import('leaflet').then((mod) => {
      if (cancelled || !elRef.current) return
      const L = mod.default || mod
      const c = (initial && typeof initial.lat === 'number') ? initial : MUMBAI
      map = L.map(elRef.current, { zoomControl: true, attributionControl: false }).setView([c.lat, c.lng], 16)
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map)
      mapRef.current = map
      setReady(true)
      // a map rendered inside a just-opened sheet needs a size recompute or tiles tile wrong
      setTimeout(() => { try { map.invalidateSize() } catch { /* removed */ } }, 120)
    })
    return () => {
      cancelled = true
      if (map) { try { map.remove() } catch { /* already gone */ } }
      mapRef.current = null
      setReady(false)
    }
  }, [open, initial])

  if (!open) return null

  const confirm = () => {
    const c = mapRef.current?.getCenter?.()
    if (c) onConfirm?.({ lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
      style={{ background: 'rgba(10,10,10,0.82)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div className="w-full sm:max-w-lg bg-canvas-800 rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col" style={{ maxHeight: '88vh' }}>
        <div className="px-5 py-3 flex items-center justify-between shrink-0">
          <p className="text-cream font-medium text-sm">Drag the map to your spot</p>
          <button onClick={onClose} aria-label="Close map" className="p-1 text-cream-dim hover:text-cream">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="relative" style={{ height: '56vh' }}>
          <div ref={elRef} className="absolute inset-0 bg-canvas-700" />
          {/* fixed centre pin — the map moves under it */}
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full pointer-events-none" style={{ zIndex: 500 }} aria-hidden>
            <svg width="36" height="36" viewBox="0 0 24 24" fill="#ff007a" stroke="#fff" strokeWidth="1.4">
              <path d="M12 21s-7-6.3-7-11a7 7 0 1 1 14 0c0 4.7-7 11-7 11z" />
              <circle cx="12" cy="10" r="2.4" fill="#fff" />
            </svg>
          </div>
        </div>
        <div className="p-4 shrink-0" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}>
          <button
            onClick={confirm}
            disabled={!ready}
            className="btn-pill w-full bg-acid text-canvas py-3 font-semibold disabled:opacity-50"
          >
            Use this spot
          </button>
        </div>
      </div>
    </div>
  )
}
