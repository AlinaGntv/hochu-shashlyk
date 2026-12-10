import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { constants as fsConstants, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { MENU_REVISION } from './menu-version.js'
import { defaultDeliverySettings, distanceInKm, findDistanceBand, normalizeDeliverySettings } from './delivery-logic.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const dataDir = process.env.DATA_DIR || path.join(here, 'data')
const uploadsDir = process.env.UPLOADS_DIR || path.join(here, 'uploads')
const menuFile = path.join(dataDir, 'menu.json')
const menuRevisionFile = path.join(dataDir, 'menu-revision.json')
const deliveryFile = path.join(dataDir, 'delivery.json')
const requestsFile = path.join(dataDir, 'requests.json')
const storeAddress = 'ш. Энтузиастов, 36А, Балашиха'
const defaultMenu = JSON.parse(readFileSync(path.join(here, 'default-menu.json'), 'utf8'))
const menuRevision = MENU_REVISION
let sessionKey = process.env.ADMIN_PASSWORD || ''
if (!sessionKey) {
  try { sessionKey = readFileSync(path.join(here, '.admin-password'), 'utf8').trim() }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}
const COOKIE = 'hs_admin'
let requestWrites = Promise.resolve()
let storePointPromise
const ORDER_EDIT_WINDOW_MS = 10 * 60 * 1000

app.disable('x-powered-by')
app.use(express.json({ limit: '3mb' }))
app.use('/uploads', express.static(uploadsDir, { maxAge: '30d', immutable: true }))

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}
async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await fs.writeFile(temp, JSON.stringify(value, null, 2))
  await fs.rename(temp, file)
}
async function getDeliverySettings() {
  return normalizeDeliverySettings(await readJson(deliveryFile, defaultDeliverySettings))
}
function buildOrderItems(requestItems, catalog) {
  if (!Array.isArray(requestItems) || requestItems.length < 1 || requestItems.length > 50) throw Object.assign(new Error('Корзина пуста или содержит слишком много позиций.'), { status: 400 })
  const quantities = new Map()
  for (const line of requestItems) {
    const id = String(line?.id || '')
    const quantity = Number(line?.quantity)
    if (!catalog.has(id) || !Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw Object.assign(new Error('Некоторые блюда уже изменились. Обновите меню и проверьте корзину.'), { status: 400 })
    quantities.set(id, (quantities.get(id) || 0) + quantity)
    if (quantities.get(id) > 50) throw Object.assign(new Error('Количество одного блюда не может превышать 50.'), { status: 400 })
  }
  const items = [...quantities].map(([id, quantity]) => {
    const dish = catalog.get(id)
    const hasEstimatedPrice = dish.estimatedPrice != null && Number.isFinite(Number(dish.estimatedPrice))
    const price = hasEstimatedPrice ? Number(dish.estimatedPrice) : Number(dish.price)
    return { id, name: String(dish.name).slice(0, 120), quantity, unitPrice: price, estimatedPrice: hasEstimatedPrice ? price : null, pricePer100g: hasEstimatedPrice ? Number(dish.price) : null, weight: String(dish.weight || '').slice(0, 40), lineTotal: price * quantity }
  })
  if (items.some((item) => !Number.isFinite(item.unitPrice) || item.unitPrice < 0)) throw Object.assign(new Error('Не удалось проверить цены. Позвоните, пожалуйста, для заказа.'), { status: 503 })
  return items
}
function orderCatalog(groups) {
  return new Map(groups.flatMap((group) => (group.items || []).map((item) => [String(item.id || item.name.trim().toLocaleLowerCase('ru-RU').replace(/[^a-zа-я0-9]+/gi, '-')), item])))
}
async function geocodeAddress(address) {
  let apiKey = (process.env.YANDEX_GEOCODER_API_KEY || '').trim()
  if (!apiKey) {
    try { apiKey = (await fs.readFile(path.join(here, '.yandex-geocoder-key'), 'utf8')).trim() }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  if (!apiKey) throw Object.assign(new Error('Геокодер не настроен. Выберите самовывоз или позвоните нам.'), { status: 503 })
  const url = new URL('https://geocode-maps.yandex.ru/v1/')
  url.searchParams.set('apikey', apiKey)
  url.searchParams.set('geocode', address)
  url.searchParams.set('lang', 'ru_RU')
  url.searchParams.set('format', 'json')
  url.searchParams.set('results', '5')
  const response = await fetch(url, {
    headers: { Referer: 'https://hochushashlyk.ru/' },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw Object.assign(new Error('Сервис подсказок адреса временно недоступен.'), { status: 502 })
  const result = await response.json()
  const features = result?.response?.GeoObjectCollection?.featureMember || []
  return features.map(({ GeoObject }) => {
    const [longitude, latitude] = String(GeoObject?.Point?.pos || '').split(/\s+/).map(Number)
    const meta = GeoObject?.metaDataProperty?.GeocoderMetaData
    const addressText = meta?.Address?.formatted || meta?.text || ''
    return { address: addressText, point: [longitude, latitude] }
  }).filter((item) => item.address && item.point.every(Number.isFinite))
}
async function getStorePoint() {
  if (!storePointPromise) {
    storePointPromise = geocodeAddress(storeAddress).then((candidates) => {
      const point = candidates[0]?.point
      if (!point) throw Object.assign(new Error('Не удалось определить адрес кафе для расчёта расстояния.'), { status: 503 })
      return point
    }).catch((error) => { storePointPromise = null; throw error })
  }
  return storePointPromise
}
async function quoteDelivery(address, subtotal) {
  const settings = await getDeliverySettings()
  let point = null
  let originPoint = null
  let distanceKm = null
  let band = null
  if (settings.zonesEnabled) {
    const candidates = await geocodeAddress(address)
    point = candidates[0]?.point || null
    if (!point) return { covered: false, point: null, message: 'Не удалось определить адрес. Выберите его из подсказок.' }
    originPoint = await getStorePoint()
    distanceKm = distanceInKm(originPoint, point)
    band = findDistanceBand(distanceKm, settings.distanceBands)
    if (!band) return { covered: false, point, originPoint, distanceKm, message: 'По этому расстоянию доставки нет. Можно оформить самовывоз.' }
  }
  const pricing = settings.zonesEnabled ? band : settings.general
  if (pricing.deliveryFee == null || pricing.minimumOrder == null) throw Object.assign(new Error('Тариф доставки пока не настроен. Выберите самовывоз или позвоните нам.'), { status: 503 })
  const freeDelivery = Number(pricing.deliveryFee) === 0 || (pricing.freeDeliveryFrom != null && subtotal >= pricing.freeDeliveryFrom)
  return {
    covered: true, point, originPoint, distanceKm: distanceKm == null ? null : Number(distanceKm.toFixed(1)), zone: band ? { id: band.id, name: `До ${band.maxDistanceKm} км` } : null,
    subtotal, minimumOrder: pricing.minimumOrder, deliveryFee: freeDelivery ? 0 : pricing.deliveryFee,
    regularDeliveryFee: pricing.deliveryFee, freeDeliveryFrom: pricing.freeDeliveryFrom,
    freeDelivery, canOrder: subtotal >= pricing.minimumOrder,
    message: subtotal < pricing.minimumOrder ? `Минимальная сумма заказа для этой зоны — ${pricing.minimumOrder.toLocaleString('ru-RU')} ₽.` : '',
  }
}
let menuInitialization
async function ensureCurrentMenu() {
  if (!menuInitialization) {
    menuInitialization = (async () => {
      const applied = await readJson(menuRevisionFile, null)
      if (applied?.revision === menuRevision) return
      const savedMenu = await readJson(menuFile, null)
      if (savedMenu) {
        const backupFile = path.join(dataDir, `menu-before-${menuRevision}.json`)
        try { await fs.copyFile(menuFile, backupFile, fsConstants.COPYFILE_EXCL) }
        catch (error) { if (error.code !== 'EEXIST') throw error }
      }
      const savedPhotos = new Map()
      for (const group of Array.isArray(savedMenu) ? savedMenu : []) for (const item of group.items || []) {
        if (typeof item.photo !== 'string') continue
        let savedFile
        if (item.photo.startsWith('/uploads/')) {
          const filename = item.photo.slice('/uploads/'.length)
          if (!filename || path.basename(filename) !== filename) continue
          savedFile = path.join(uploadsDir, filename)
        } else if (item.photo.startsWith('/images/menu/')) {
          savedFile = path.resolve(here, '..', 'public', item.photo.slice(1))
          if (!savedFile.startsWith(path.resolve(here, '..', 'public') + path.sep)) continue
        } else continue
        try { await fs.access(savedFile); savedPhotos.set(item.name, item.photo) }
        catch { /* Missing upload: use the current catalog photo. */ }
      }
      const savedGroups = new Map((Array.isArray(savedMenu) ? savedMenu : []).map((group) => [group.id, group]))
      const defaultGroupIds = new Set(defaultMenu.map((group) => group.id))
      const updatedMenu = defaultMenu.map((group) => {
        const savedGroup = savedGroups.get(group.id)
        const savedItems = new Map((savedGroup?.items || []).flatMap((item) => [[item.id || item.name, item], [item.name, item]]))
        const defaultItemIds = new Set(group.items.flatMap((item) => [item.id || item.name, item.name]))
        const items = group.items.map((item) => {
          const savedItem = savedItems.get(item.id) || savedItems.get(item.name)
          const replaceWithCatalogPhoto = ['grill-pork-ribs', 'grill-pork-loin', 'grill-chicken-thigh', 'grill-turkey', 'grill-veal', 'side-suluguni', 'grill-lamb-pulp', 'grill-liver-fat-tail', 'lula-chicken', 'assortment-m', 'assortment-l', 'assortment-xxl', 'assortment-lula', 'assortment-no-pork'].includes(item.id)
          const photo = replaceWithCatalogPhoto ? item.photo : savedPhotos.get(item.name) || savedItem?.photo || item.photo || item.photos?.[0] || null
          const savedItemPhotos = Array.isArray(savedItem?.photos) ? savedItem.photos : []
          const photos = replaceWithCatalogPhoto ? item.photos : [photo, ...savedItemPhotos, ...(item.photos || [])]
          return { ...item, ...savedItem, text: item.text, photo, photos: [...new Set(photos.filter(Boolean))] }
        })
        for (const savedItem of savedGroup?.items || []) {
          if (!defaultItemIds.has(savedItem.id) && !defaultItemIds.has(savedItem.name)) items.push(savedItem)
        }
        return { ...savedGroup, ...group, items }
      })
      for (const savedGroup of savedGroups.values()) {
        if (!defaultGroupIds.has(savedGroup.id)) updatedMenu.push(savedGroup)
      }
      await writeJson(menuFile, updatedMenu)
      await writeJson(menuRevisionFile, { revision: menuRevision })
    })().catch((error) => { menuInitialization = null; throw error })
  }
  return menuInitialization
}
function token() { return crypto.createHmac('sha256', sessionKey || 'not-configured').update('admin-session').digest('hex') }
function cookieOptions(maxAge) {
  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
}
function authorized(req) {
  const cookie = req.headers.cookie?.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${COOKIE}=`))
  const value = cookie?.slice(COOKIE.length + 1) || ''
  const expected = token()
  return value.length === expected.length && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected))
}
function requireAdmin(req, res, next) {
  if (!sessionKey) return res.status(503).json({ error: 'Добавьте ADMIN_PASSWORD в переменные окружения сервера.' })
  if (!authorized(req)) return res.status(401).json({ error: 'Нужно войти в админ-панель.' })
  next()
}
function maxOrderMessage(order, event = 'new_order') {
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim()
  const orderedAt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
  }).format(new Date(order.createdAt))
  const lines = [
    `${event === 'order_updated' ? '✏️ Заказ изменён' : event === 'order_cancelled' ? '❌ Заказ отменён' : '🛎 Новый заказ'} №${order.id.slice(0, 8)}`,
    `Время: ${orderedAt} (МСК)`,
    `Имя: ${clean(order.name)}`,
    `Телефон: ${clean(order.phone)}`,
    `Получение: ${order.fulfillment === 'pickup' ? 'самовывоз' : 'доставка'}`,
    `Адрес: ${clean(order.address)}`,
    '',
    'Состав:',
    ...order.items.map((item) => item.estimatedPrice != null
      ? `• ${clean(item.name)} × ${item.quantity} — ≈${item.lineTotal.toLocaleString('ru-RU')} ₽ (${item.pricePer100g.toLocaleString('ru-RU')} ₽ / 100 г; точная сумма после взвешивания)`
      : `• ${clean(item.name)} × ${item.quantity} — ${item.lineTotal.toLocaleString('ru-RU')} ₽`),
    '',
    `${order.hasEstimatedPrices ? 'Предварительная сумма за блюда' : 'Итого за блюда'}: ${order.hasEstimatedPrices ? '≈' : ''}${Number(order.subtotal).toLocaleString('ru-RU')} ₽`,
    ...(order.fulfillment === 'delivery' ? [`Зона доставки: ${order.deliveryZone?.name || 'общий тариф'}`, `Доставка: ${order.freeDelivery ? 'бесплатно' : `${Number(order.deliveryFee).toLocaleString('ru-RU')} ₽`}`, `Итого с доставкой: ${order.hasEstimatedPrices ? '≈' : ''}${Number(order.total).toLocaleString('ru-RU')} ₽`] : []),
    'Оплата: наличными курьеру при получении',
    ...(order.note ? [`Комментарий: ${clean(order.note)}`] : []),
    '',
    order.status === 'cancelled' ? 'Клиент отменил заказ.' : event === 'order_updated' ? 'Клиент изменил заказ до подтверждения.' : 'Заказ ожидает подтверждения.',
  ]
  const text = lines.join('\n')
  return text.length <= 3900 ? text : `${text.slice(0, 3890)}…\n(Состав заказа сокращён)`
}
async function notifyMaxAboutOrder(order, event = 'new_order') {
  let config = {}
  try { config = JSON.parse(await fs.readFile(path.join(here, '.max-notifications.json'), 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Invalid server/.max-notifications.json configuration.') }
  const accessToken = (process.env.MAX_BOT_TOKEN || config.botToken || '').trim()
  const userId = (process.env.MAX_USER_ID || config.userId || '').trim()
  if (!accessToken || !userId) return
  if (!/^\d+$/.test(userId)) {
    console.error('MAX order notification skipped: MAX_USER_ID must contain a numeric user ID.')
    return
  }

  const url = new URL('https://platform-api2.max.ru/messages')
  url.searchParams.set('user_id', userId)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: maxOrderMessage(order, event) }),
      signal: controller.signal,
    })
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 500)
      throw new Error(`MAX API returned ${response.status}${detail ? `: ${detail}` : ''}`)
    }
  } finally {
    clearTimeout(timeout)
  }
}
async function notifyMakeAboutOrder(order, event = 'new_order') {
  let config = {}
  try { config = JSON.parse(await fs.readFile(path.join(here, '.make-notifications.json'), 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('Invalid server/.make-notifications.json configuration.') }
  const webhookUrl = (process.env.MAKE_WEBHOOK_URL || config.webhookUrl || '').trim()
  if (!webhookUrl) return

  let url
  try { url = new URL(webhookUrl) } catch { throw new Error('MAKE_WEBHOOK_URL is not a valid URL.') }
  if (url.protocol !== 'https:' || !/(^|\.)make\.com$/i.test(url.hostname)) {
    throw new Error('Make webhook URL must use HTTPS and a make.com host.')
  }
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, text: maxOrderMessage(order, event) }),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`Make webhook returned HTTP ${response.status}.`)
  } finally {
    clearTimeout(timeout)
  }
}
function publicEditableOrder(order) {
  return {
    id: order.id, name: order.name, phone: order.phone, fulfillment: order.fulfillment,
    address: order.fulfillment === 'delivery' ? order.address : '', note: order.note || '',
    items: order.items.map(({ id, name, quantity, unitPrice, estimatedPrice, pricePer100g, weight, lineTotal }) => ({ id, name, quantity, unitPrice, estimatedPrice, pricePer100g, weight, lineTotal })),
    subtotal: order.subtotal, deliveryFee: order.deliveryFee, total: order.total,
    hasEstimatedPrices: order.hasEstimatedPrices, status: order.status, createdAt: order.createdAt, editableUntil: order.editableUntil,
  }
}
async function lookupEditableOrder(rawToken) {
  const tokenValue = String(rawToken || '')
  if (!/^[a-f0-9]{64}$/.test(tokenValue)) return null
  const tokenHash = crypto.createHash('sha256').update(tokenValue).digest('hex')
  const requests = await readJson(requestsFile, [])
  return requests.find((row) => row.type === 'order' && row.editTokenHash === tokenHash) || null
}
function orderEditIsOpen(order) {
  return order.status === 'request' && Date.now() < new Date(order.editableUntil || 0).getTime()
}
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 }, fileFilter: (_req, file, done) => {
  if (/^image\/(jpeg|png|webp|avif)$/.test(file.mimetype)) done(null, true)
  else done(new Error('Можно загрузить изображение JPG, PNG, WebP или AVIF.'))
} })

app.get('/api/menu', async (_req, res, next) => {
  try { await ensureCurrentMenu(); res.json(await readJson(menuFile, defaultMenu)) }
  catch (e) { next(e) }
})
app.get('/api/delivery/settings', async (_req, res, next) => {
  try {
    const settings = await getDeliverySettings()
    let originPoint = null
    if (settings.zonesEnabled && settings.distanceBands.length) {
      try { originPoint = await getStorePoint() } catch {}
    }
    res.json({ ...settings, originPoint })
  }
  catch (e) { next(e) }
})
app.get('/api/address-suggest', async (req, res) => {
  try {
    const query = String(req.query.q || '').trim().slice(0, 180)
    if (query.length < 4) return res.json({ suggestions: [] })
    res.setHeader('Cache-Control', 'private, max-age=30')
    res.json({ suggestions: await geocodeAddress(query) })
  } catch (error) { res.status(error.status || 502).json({ error: error.message || 'Не удалось найти адрес.' }) }
})
app.post('/api/delivery/quote', async (req, res) => {
  try {
    await ensureCurrentMenu()
    const address = String(req.body?.address || '').trim().slice(0, 250)
    if (address.length < 5) return res.status(400).json({ error: 'Введите адрес доставки.' })
    const items = buildOrderItems(req.body?.items, orderCatalog(await readJson(menuFile, defaultMenu)))
    const subtotal = items.reduce((total, item) => total + item.lineTotal, 0)
    res.json({ ...await quoteDelivery(address, subtotal), estimated: items.some((item) => item.estimatedPrice != null) })
  } catch (error) { res.status(error.status || 400).json({ error: error.message || 'Не удалось рассчитать доставку.' }) }
})
app.post('/api/admin/login', (req, res) => {
  if (!sessionKey) return res.status(503).json({ error: 'Администратор ещё не настроен на сервере.' })
  const pass = typeof req.body?.password === 'string' ? req.body.password : ''
  const a = Buffer.from(pass); const b = Buffer.from(sessionKey)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Неверный пароль.' })
  res.setHeader('Set-Cookie', `${COOKIE}=${token()}; ${cookieOptions(60 * 60 * 24 * 7)}`)
  res.json({ ok: true })
})
app.post('/api/admin/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE}=; ${cookieOptions(0)}`)
  res.json({ ok: true })
})
app.get('/api/admin/session', requireAdmin, (_req, res) => res.json({ ok: true }))
app.get('/api/admin/menu', requireAdmin, async (_req, res, next) => {
  try { await ensureCurrentMenu(); res.json(await readJson(menuFile, null)) }
  catch (e) { next(e) }
})
app.get('/api/admin/delivery', requireAdmin, async (_req, res, next) => {
  try { res.json(await getDeliverySettings()) }
  catch (e) { next(e) }
})
app.put('/api/admin/delivery', requireAdmin, async (req, res) => {
  try {
    const settings = normalizeDeliverySettings(req.body)
    await writeJson(deliveryFile, settings)
    res.json(settings)
  } catch (error) { res.status(400).json({ error: error.message || 'Проверьте настройки доставки.' }) }
})
app.put('/api/admin/menu', requireAdmin, async (req, res, next) => {
  try {
    await ensureCurrentMenu()
    const groups = req.body
    if (!Array.isArray(groups) || groups.some((g) => !g.id || !g.title || !Array.isArray(g.items))) return res.status(400).json({ error: 'Проверьте категории меню.' })
    for (const group of groups) for (const item of group.items) {
      if (!item.id || !item.name?.trim() || (item.price != null && item.price !== '' && (!Number.isFinite(Number(item.price)) || Number(item.price) < 0)) || (item.estimatedPrice != null && item.estimatedPrice !== '' && (!Number.isFinite(Number(item.estimatedPrice)) || Number(item.estimatedPrice) < 0))) return res.status(400).json({ error: 'Проверьте название и цену блюда.' })
      item.name = item.name.trim(); item.text = String(item.text || '').trim(); item.ingredients = String(item.ingredients || '').trim()
      item.price = item.price == null || item.price === '' ? null : Number(item.price); item.estimatedPrice = item.estimatedPrice == null || item.estimatedPrice === '' ? null : Number(item.estimatedPrice); item.weight = String(item.weight || '').trim()
    }
    await writeJson(menuFile, groups)
    res.json({ ok: true })
  } catch (e) { next(e) }
})
app.post('/api/admin/upload', requireAdmin, imageUpload.single('photo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Выберите изображение.' })
    await fs.mkdir(uploadsDir, { recursive: true })
    const filename = `${crypto.randomUUID()}.webp`
    await sharp(req.file.buffer).rotate().resize({ width: 1600, height: 1200, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(uploadsDir, filename))
    res.json({ url: `/uploads/${filename}` })
  } catch (e) { next(e) }
})
app.post('/api/requests', async (req, res, next) => {
  try {
    if (req.body?.consent !== true) return res.status(400).json({ error: 'Для отправки заявки необходимо дать согласие на обработку персональных данных.' })
    const name = String(req.body?.name || '').trim().slice(0, 80)
    const phone = String(req.body?.phone || '').trim().slice(0, 40)
    if (name.length < 2 || phone.replace(/\D/g, '').length < 10) return res.status(400).json({ error: 'Проверьте имя и номер телефона.' })
    const operation = requestWrites.then(async () => {
      const requests = await readJson(requestsFile, [])
      requests.unshift({ id: crypto.randomUUID(), name, phone, dish: String(req.body?.dish || '').trim().slice(0, 120), note: String(req.body?.note || '').trim().slice(0, 500), consentGiven: true, consentVersion: '2026-12-02-v5', consentAt: new Date().toISOString(), status: 'request', createdAt: new Date().toISOString() })
      await writeJson(requestsFile, requests.slice(0, 2000))
    })
    requestWrites = operation.catch(() => {})
    await operation
    res.status(201).json({ ok: true })
  } catch (e) { next(e) }
})
app.post('/api/orders', async (req, res, next) => {
  try {
    await ensureCurrentMenu()
    if (req.body?.consent !== true) return res.status(400).json({ error: 'Для оформления заказа необходимо дать согласие на обработку персональных данных.' })
    const name = String(req.body?.name || '').trim().slice(0, 80)
    const phone = String(req.body?.phone || '').trim().slice(0, 40)
    const fulfillment = req.body?.fulfillment === 'pickup' ? 'pickup' : 'delivery'
    const enteredAddress = String(req.body?.address || '').trim().slice(0, 250)
    const address = fulfillment === 'pickup' ? 'Самовывоз · ш. Энтузиастов, 36А, Балашиха' : enteredAddress
    const note = String(req.body?.note || '').trim().slice(0, 500)
    if (name.length < 2 || phone.replace(/\D/g, '').length < 10 || (fulfillment === 'delivery' && address.length < 5)) return res.status(400).json({ error: 'Проверьте имя, телефон и адрес доставки.' })

    const groups = await readJson(menuFile, defaultMenu)
    const items = buildOrderItems(req.body?.items, orderCatalog(groups))
    const subtotal = items.reduce((total, item) => total + item.lineTotal, 0)
    let delivery = { deliveryFee: 0, total: subtotal, freeDelivery: true, deliveryZone: null }
    if (fulfillment === 'delivery') {
      const quote = await quoteDelivery(address, subtotal)
      if (!quote.covered) return res.status(400).json({ error: quote.message || 'По этому адресу нет доставки. Можно оформить самовывоз.' })
      if (!quote.canOrder) return res.status(400).json({ error: quote.message })
      delivery = { deliveryFee: quote.deliveryFee, total: subtotal + quote.deliveryFee, freeDelivery: quote.freeDelivery, deliveryZone: quote.zone }
    }
    const orderId = crypto.randomUUID()
    const editToken = crypto.randomBytes(32).toString('hex')
    const createdAt = new Date().toISOString()
    const hasEstimatedPrices = items.some((item) => item.estimatedPrice != null)
    const order = { id: orderId, type: 'order', name, phone, address, fulfillment, note, items, dish: items.map((item) => `${item.name} × ${item.quantity}`).join(', '), subtotal, subtotalIsEstimate: hasEstimatedPrices, hasEstimatedPrices, ...delivery, paymentMethod: 'cash_on_delivery', consentGiven: true, consentVersion: '2026-12-02-v5', consentAt: createdAt, status: 'request', createdAt, editableUntil: new Date(Date.now() + ORDER_EDIT_WINDOW_MS).toISOString(), editTokenHash: crypto.createHash('sha256').update(editToken).digest('hex') }
    const operation = requestWrites.then(async () => {
      const requests = await readJson(requestsFile, [])
      requests.unshift(order)
      await writeJson(requestsFile, requests.slice(0, 2000))
    })
    requestWrites = operation.catch(() => {})
    await operation
    notifyMaxAboutOrder(order).catch((error) => {
      console.error('Could not send new-order notification to MAX:', error.message)
    })
    notifyMakeAboutOrder(order).catch((error) => {
      console.error('Could not send new-order notification to Make:', error.message)
    })
    res.status(201).json({ ok: true, orderId, editToken, editableUntil: order.editableUntil, total: order.total, deliveryFee: order.deliveryFee, estimated: hasEstimatedPrices })
  } catch (e) { next(e) }
})
app.get('/api/orders/manage', async (req, res, next) => {
  try {
    const order = await lookupEditableOrder(req.query.token)
    if (!order) return res.status(404).json({ error: 'Ссылка на заказ недействительна.' })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ order: publicEditableOrder(order), canEdit: orderEditIsOpen(order) })
  } catch (error) { next(error) }
})
app.patch('/api/orders/manage', async (req, res, next) => {
  try {
    await ensureCurrentMenu()
    const order = await lookupEditableOrder(req.body?.token)
    if (!order) return res.status(404).json({ error: 'Ссылка на заказ недействительна.' })
    if (!orderEditIsOpen(order)) return res.status(409).json({ error: order.status === 'request' ? 'Время для изменений заказа истекло. Позвоните нам, если нужно что-то изменить.' : 'Менеджер уже подтвердил заказ. Позвоните нам, если нужно что-то изменить.' })
    const fulfillment = req.body?.fulfillment === 'pickup' ? 'pickup' : 'delivery'
    const enteredAddress = String(req.body?.address || '').trim().slice(0, 250)
    const address = fulfillment === 'pickup' ? 'Самовывоз · ш. Энтузиастов, 36А, Балашиха' : enteredAddress
    const note = String(req.body?.note || '').trim().slice(0, 500)
    if (fulfillment === 'delivery' && address.length < 5) return res.status(400).json({ error: 'Введите адрес доставки.' })
    const groups = await readJson(menuFile, defaultMenu)
    const items = buildOrderItems(req.body?.items, orderCatalog(groups))
    const subtotal = items.reduce((total, item) => total + item.lineTotal, 0)
    let delivery = { deliveryFee: 0, total: subtotal, freeDelivery: true, deliveryZone: null }
    if (fulfillment === 'delivery') {
      const quote = await quoteDelivery(address, subtotal)
      if (!quote.covered) return res.status(400).json({ error: quote.message || 'По этому адресу нет доставки. Можно выбрать самовывоз.' })
      if (!quote.canOrder) return res.status(400).json({ error: quote.message })
      delivery = { deliveryFee: quote.deliveryFee, total: subtotal + quote.deliveryFee, freeDelivery: quote.freeDelivery, deliveryZone: quote.zone }
    }
    const requests = await readJson(requestsFile, [])
    const current = requests.find((row) => row.id === order.id && row.editTokenHash === order.editTokenHash)
    if (!current || !orderEditIsOpen(current)) return res.status(409).json({ error: 'Менеджер уже подтвердил заказ или время для изменений истекло.' })
    const hasEstimatedPrices = items.some((item) => item.estimatedPrice != null)
    Object.assign(current, { fulfillment, address, note, items, dish: items.map((item) => `${item.name} × ${item.quantity}`).join(', '), subtotal, subtotalIsEstimate: hasEstimatedPrices, hasEstimatedPrices, ...delivery, updatedAt: new Date().toISOString() })
    await writeJson(requestsFile, requests)
    notifyMaxAboutOrder(current, 'order_updated').catch((error) => console.error('Could not send updated-order notification to MAX:', error.message))
    notifyMakeAboutOrder(current, 'order_updated').catch((error) => console.error('Could not send updated-order notification to Make:', error.message))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ order: publicEditableOrder(current), canEdit: orderEditIsOpen(current) })
  } catch (error) { res.status(error.status || 400).json({ error: error.message || 'Не удалось изменить заказ.' }) }
})
app.delete('/api/orders/manage', async (req, res, next) => {
  try {
    const order = await lookupEditableOrder(req.body?.token)
    if (!order) return res.status(404).json({ error: 'Ссылка на заказ недействительна.' })
    if (!orderEditIsOpen(order)) return res.status(409).json({ error: 'Заказ уже подтверждён или время для отмены истекло. Позвоните нам.' })
    const requests = await readJson(requestsFile, [])
    const current = requests.find((row) => row.id === order.id && row.editTokenHash === order.editTokenHash)
    if (!current || !orderEditIsOpen(current)) return res.status(409).json({ error: 'Заказ уже подтверждён или время для отмены истекло.' })
    current.status = 'cancelled'
    current.cancelledAt = new Date().toISOString()
    await writeJson(requestsFile, requests)
    notifyMaxAboutOrder(current, 'order_cancelled').catch((error) => console.error('Could not send cancelled-order notification to MAX:', error.message))
    notifyMakeAboutOrder(current, 'order_cancelled').catch((error) => console.error('Could not send cancelled-order notification to Make:', error.message))
    res.json({ ok: true })
  } catch (error) { next(error) }
})
app.get('/api/admin/requests', requireAdmin, async (_req, res, next) => {
  try { res.json((await readJson(requestsFile, [])).map(({ editTokenHash, ...row }) => row)) }
  catch (e) { next(e) }
})
app.patch('/api/admin/requests/:id', requireAdmin, async (req, res, next) => {
  try {
    if (!['request', 'order', 'done', 'cancelled'].includes(req.body?.status)) return res.status(400).json({ error: 'Неизвестный статус.' })
    const requests = await readJson(requestsFile, [])
    const row = requests.find((item) => item.id === req.params.id)
    if (!row) return res.status(404).json({ error: 'Заявка не найдена.' })
    row.status = req.body.status
    await writeJson(requestsFile, requests)
    res.json(row)
  } catch (e) { next(e) }
})
app.delete('/api/admin/requests/:id', requireAdmin, async (req, res, next) => {
  try {
    const requests = await readJson(requestsFile, [])
    const index = requests.findIndex((item) => item.id === req.params.id)
    if (index < 0) return res.status(404).json({ error: 'Заказ не найден.' })
    if (requests[index].type !== 'order') return res.status(400).json({ error: 'Удалять можно только заказы.' })
    requests.splice(index, 1)
    await writeJson(requestsFile, requests)
    res.json({ ok: true })
  } catch (e) { next(e) }
})

app.use((error, _req, res, _next) => {
  console.error(error)
  const status = error instanceof multer.MulterError ? 400 : Number.isInteger(error.status) ? error.status : 500
  res.status(status).json({ error: status < 500 ? error.message : 'Не удалось выполнить запрос. Попробуйте ещё раз.' })
})

if (process.env.PORT) app.listen(Number(process.env.PORT))
else app.listen()
