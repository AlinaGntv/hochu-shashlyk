import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const fallbackCenter = [55.8095, 37.9581]

export default function DeliveryMap({ zones = [], point = null }) {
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
    const features = zones.map((zone) => ({ type: 'Feature', properties: { name: zone.name, fillColor: zone.fillColor, strokeColor: zone.strokeColor, fillOpacity: zone.fillOpacity }, geometry: zone.geometry }))
    const layer = L.geoJSON(features, {
      style: (feature) => ({ color: feature.properties.strokeColor, fillColor: feature.properties.fillColor, fillOpacity: feature.properties.fillOpacity, weight: 2 }),
      onEachFeature: (feature, shape) => shape.bindTooltip(feature.properties.name),
    }).addTo(map)
    if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
      L.circleMarker([point[1], point[0]], { radius: 8, color: '#fff', weight: 2, fillColor: '#ff6a00', fillOpacity: 1 }).addTo(layer)
      map.setView([point[1], point[0]], Math.max(map.getZoom(), 13))
    } else if (layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), { padding: [18, 18] })
    overlays.current = layer
    window.setTimeout(() => map.invalidateSize(), 50)
  }, [zones, point])

  return <div className="delivery-map" ref={element} aria-label="Карта зон доставки" />
}
