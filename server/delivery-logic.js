export const defaultDeliverySettings = {
  zonesEnabled: false,
  general: { deliveryFee: null, freeDeliveryFrom: null, minimumOrder: null },
  zones: [],
}

const finiteMoney = (value) => value == null || value === '' ? null : Number(value)

export function normalizeDeliverySettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Проверьте настройки доставки.')
  const normalizeAmount = (value, label) => {
    const amount = finiteMoney(value)
    if (amount != null && (!Number.isFinite(amount) || amount < 0 || amount > 10000000)) throw new Error(`Проверьте значение «${label}».`)
    return amount
  }
  const general = input.general || {}
  const zones = Array.isArray(input.zones) ? input.zones : []
  if (zones.length > 200) throw new Error('В GeoJSON можно загрузить не более 200 зон.')
  return {
    zonesEnabled: input.zonesEnabled === true,
    general: {
      deliveryFee: normalizeAmount(general.deliveryFee, 'Цена доставки'),
      freeDeliveryFrom: normalizeAmount(general.freeDeliveryFrom, 'Порог бесплатной доставки'),
      minimumOrder: normalizeAmount(general.minimumOrder, 'Минимальная сумма заказа'),
    },
    zones: zones.map((zone, index) => {
      const geometry = zone?.geometry
      if (!zone?.id || !zone?.name?.trim() || !['Polygon', 'MultiPolygon'].includes(geometry?.type)) throw new Error(`Зона №${index + 1}: нужна зона с названием и полигоном GeoJSON.`)
      validateGeometry(geometry)
      const properties = {
        id: String(zone.id).slice(0, 100),
        name: String(zone.name).trim().slice(0, 120),
        geometry,
        deliveryFee: normalizeAmount(zone.deliveryFee, `Цена доставки · ${zone.name}`),
        freeDeliveryFrom: normalizeAmount(zone.freeDeliveryFrom, `Порог бесплатной доставки · ${zone.name}`),
        minimumOrder: normalizeAmount(zone.minimumOrder, `Минимальная сумма · ${zone.name}`),
        fillColor: validColor(zone.fillColor, '#ff6a00'),
        strokeColor: validColor(zone.strokeColor, '#ffa41c'),
        fillOpacity: Number.isFinite(Number(zone.fillOpacity)) ? Math.min(0.7, Math.max(0.05, Number(zone.fillOpacity))) : 0.22,
      }
      if (properties.deliveryFee == null || properties.minimumOrder == null) throw new Error(`Укажите цену доставки и минимальную сумму для зоны «${properties.name}».`)
      return properties
    }),
  }
}

function validColor(value, fallback) {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback
}

function validateGeometry(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  if (!Array.isArray(polygons) || !polygons.length) throw new Error('В GeoJSON найдена пустая геометрия.')
  let count = 0
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || !polygon.length) throw new Error('Проверьте кольца полигона в GeoJSON.')
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 4) throw new Error('У каждого кольца полигона должно быть не менее четырёх координат.')
      for (const point of ring) {
        count += 1
        if (count > 50000 || !Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) throw new Error('Некорректные координаты в GeoJSON.')
      }
    }
  }
}

function pointOnSegment(point, start, end) {
  const cross = (point[1] - start[1]) * (end[0] - start[0]) - (point[0] - start[0]) * (end[1] - start[1])
  if (Math.abs(cross) > 1e-10) return false
  return point[0] >= Math.min(start[0], end[0]) - 1e-10 && point[0] <= Math.max(start[0], end[0]) + 1e-10
    && point[1] >= Math.min(start[1], end[1]) - 1e-10 && point[1] <= Math.max(start[1], end[1]) + 1e-10
}

function pointInRing(point, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]; const b = ring[i]
    if (pointOnSegment(point, a, b)) return true
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

export function pointInGeometry(point, geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.some((rings) => pointInRing(point, rings[0]) && !rings.slice(1).some((hole) => pointInRing(point, hole)))
}

export function findDeliveryZone(point, zones) {
  return zones.find((zone) => pointInGeometry(point, zone.geometry)) || null
}
