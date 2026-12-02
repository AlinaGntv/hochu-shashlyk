export const defaultDeliverySettings = {
  zonesEnabled: false,
  general: { deliveryFee: null, freeDeliveryFrom: null, minimumOrder: null },
  distanceBands: [],
}

const finiteMoney = (value) => value == null || value === '' ? null : Number(value)
const validColor = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback

export function normalizeDeliverySettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Проверьте настройки доставки.')
  const normalizeAmount = (value, label) => {
    const amount = finiteMoney(value)
    if (amount != null && (!Number.isFinite(amount) || amount < 0 || amount > 10000000)) throw new Error(`Проверьте значение «${label}».`)
    return amount
  }
  const general = input.general || {}
  const distanceBands = Array.isArray(input.distanceBands) ? input.distanceBands : []
  if (distanceBands.length > 50) throw new Error('Можно настроить не более 50 диапазонов расстояния.')
  let previousDistance = 0
  const normalizedBands = distanceBands.map((band, index) => {
    const maxDistanceKm = Number(band?.maxDistanceKm)
    if (!Number.isFinite(maxDistanceKm) || maxDistanceKm <= previousDistance || maxDistanceKm > 500) throw new Error(`Диапазон №${index + 1}: расстояние должно увеличиваться и быть не больше 500 км.`)
    previousDistance = maxDistanceKm
    const normalized = {
      id: String(band.id || `distance-${index + 1}`).slice(0, 100),
      maxDistanceKm,
      deliveryFee: normalizeAmount(band.deliveryFee, `Цена доставки · диапазон ${index + 1}`),
      freeDeliveryFrom: normalizeAmount(band.freeDeliveryFrom, `Порог бесплатной доставки · диапазон ${index + 1}`),
      minimumOrder: normalizeAmount(band.minimumOrder, `Минимальная сумма · диапазон ${index + 1}`),
      fillColor: validColor(band.fillColor, ['#ff6a00', '#ffa41c', '#f44336', '#d2a62c', '#ff884d'][index % 5]),
    }
    if (normalized.deliveryFee == null || normalized.minimumOrder == null) throw new Error(`Укажите цену доставки и минимальную сумму для диапазона до ${maxDistanceKm} км.`)
    return normalized
  })
  return {
    zonesEnabled: input.zonesEnabled === true,
    general: {
      deliveryFee: normalizeAmount(general.deliveryFee, 'Цена доставки'),
      freeDeliveryFrom: normalizeAmount(general.freeDeliveryFrom, 'Порог бесплатной доставки'),
      minimumOrder: normalizeAmount(general.minimumOrder, 'Минимальная сумма заказа'),
    },
    distanceBands: normalizedBands,
  }
}

export function distanceInKm(from, to) {
  const radians = (degrees) => degrees * Math.PI / 180
  const [longitude1, latitude1] = from
  const [longitude2, latitude2] = to
  const deltaLatitude = radians(latitude2 - latitude1)
  const deltaLongitude = radians(longitude2 - longitude1)
  const a = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(radians(latitude1)) * Math.cos(radians(latitude2)) * Math.sin(deltaLongitude / 2) ** 2
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function findDistanceBand(distanceKm, bands) {
  return bands.find((band) => distanceKm <= band.maxDistanceKm) || null
}
