import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const fallbackCenter = [55.8095, 37.9581]

export default function DeliveryMap({ bands = [], originPoint = null, point = null }) {
  const element = useRef(null)
  const mapRef = useRef(null)
  const overlays = useRef(null)

  useEffect(() => {
    if (!element.current || mapRef.current) return undefined
    const map = L.map(element.current, { scrollWheelZoom: false }).setView(fallbackCenter, 11)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map)
    mapRef.current = map
    return () => { map.remove(); mapRef.current = null }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    overlays.current?.remove()
    const layer = L.featureGroup().addTo(map)
    if (originPoint && Number.isFinite(originPoint[0]) && Number.isFinite(originPoint[1])) {
      bands.slice().sort((a, b) => b.maxDistanceKm - a.maxDistanceKm).forEach((band) => {
        L.circle([originPoint[1], originPoint[0]], { radius: band.maxDistanceKm * 1000, color: band.fillColor, fillColor: band.fillColor, fillOpacity: 0.12, weight: 2 }).bindTooltip(`До ${band.maxDistanceKm} км`).addTo(layer)
      })
      map.setView([originPoint[1], originPoint[0]], 10)
    }
    if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
      L.circleMarker([point[1], point[0]], { radius: 8, color: '#fff', weight: 2, fillColor: '#ff6a00', fillOpacity: 1 }).addTo(layer)
      map.setView([point[1], point[0]], Math.max(map.getZoom(), 13))
    } else if (originPoint && bands.length) map.fitBounds(layer.getBounds(), { padding: [18, 18] })
    overlays.current = layer
    window.setTimeout(() => map.invalidateSize(), 50)
  }, [bands, originPoint, point])

  return <div className="delivery-map" ref={element} aria-label="Карта зон доставки" />
}
