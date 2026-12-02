import { useEffect, useMemo, useState } from 'react'
import { menu as seedMenu } from '../data/site.js'
import Pagination from '../components/Pagination.jsx'

const DISHES_PER_PAGE = 6
const REQUESTS_PER_PAGE = 10

const statusNames = { request: 'Новый', order: 'Подтверждён', done: 'Завершено', cancelled: 'Отменён клиентом' }
const idFor = (name) => name.toLocaleLowerCase('ru-RU').replace(/[^a-zа-я0-9]+/gi, '-').replace(/^-|-$/g, '') || crypto.randomUUID()
const clone = (value) => JSON.parse(JSON.stringify(value))

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Ошибка соединения с сервером.')
  return data
}

function Login({ onLogin }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try { await api('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }); onLogin() }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  return <main className="admin-login"><form className="admin-login__card" onSubmit={submit}>
    <a className="admin-back" href="/">← На сайт</a><span className="admin-kicker">Управление сайтом</span>
    <h1>Админ-панель</h1><p>Войди, чтобы редактировать меню и смотреть заявки.</p>
    <label>Пароль<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
    {error && <div className="admin-error">{error}</div>}<button className="btn" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button>
  </form></main>
}

function DishEditor({ groups, setGroups, onSave, saving }) {
  const [selected, setSelected] = useState(0)
  const [page, setPage] = useState(1)
  const [busyImage, setBusyImage] = useState(false)
  const [message, setMessage] = useState('')
  const dishes = groups[selected]?.items || []
  const totalPages = Math.ceil(dishes.length / DISHES_PER_PAGE)
  const pageStart = (page - 1) * DISHES_PER_PAGE
  const visibleDishes = dishes.slice(pageStart, pageStart + DISHES_PER_PAGE)
  useEffect(() => { setPage((current) => Math.min(current, Math.max(1, totalPages))) }, [totalPages])
  function changeDish(index, key, value) {
    const next = clone(groups); const dish = next[selected].items[index]
    const previousId = dish.id
    const renamedId = key === 'name' && previousId === idFor(dish.name) ? idFor(value) : previousId
    // Одна позиция может отображаться в нескольких категориях, как в исходном меню.
    for (const group of next) for (const item of group.items) if (item.id === previousId) {
      item[key] = value
      if (renamedId !== previousId) item.id = renamedId
    }
    setGroups(next)
  }
  function addDish() {
    const next = clone(groups); next[selected].items.push({ id: crypto.randomUUID(), name: '', text: '', ingredients: '', price: null, estimatedPrice: null, weight: '', badge: '', photo: null }); setGroups(next); setPage(Math.ceil(next[selected].items.length / DISHES_PER_PAGE))
  }
  function removeDish(index) {
    const dish = dishes[index]; setGroups(groups.map((group) => ({ ...group, items: group.items.filter((item) => item.id !== dish.id) })))
  }
  async function upload(index, file) {
    if (!file) return
    setBusyImage(true); setMessage('Конвертируем фото в WebP…')
    try {
      const form = new FormData(); form.append('photo', file)
      const { url } = await api('/api/admin/upload', { method: 'POST', body: form })
      changeDish(index, 'photo', url); setMessage('Фото готово: загружено в WebP.')
    } catch (e) { setMessage(e.message) }
    finally { setBusyImage(false) }
  }
  return <section className="admin-panel">
    <div className="admin-section-head"><div><span className="admin-kicker">Каталог</span><h2>Блюда меню</h2></div><button className="admin-button admin-button--bright" onClick={addDish}>＋ Добавить блюдо</button></div>
    <div className="admin-tabs">{groups.map((group, index) => <button key={group.id} className={selected === index ? 'is-active' : ''} onClick={() => { setSelected(index); setPage(1) }}>{group.title}</button>)}</div>
    <div className="admin-dishes">{visibleDishes.map((item, index) => { const dishIndex = pageStart + index; return <article className="admin-dish" key={item.id}>
      <label className="admin-photo">{item.photo ? <img src={item.photo} alt="" /> : <span>＋<small>Фото</small></span>}<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={(e) => upload(dishIndex, e.target.files?.[0])} disabled={busyImage} /></label>
      <div className="admin-dish__fields">
        <label>Название<input value={item.name} onChange={(e) => changeDish(dishIndex, 'name', e.target.value)} /></label>
        <label>Описание<input value={item.text || ''} onChange={(e) => changeDish(dishIndex, 'text', e.target.value)} /></label>
        <label>Состав<input value={item.ingredients || ''} onChange={(e) => changeDish(dishIndex, 'ingredients', e.target.value)} placeholder="Например: свинина, лук, специи" /></label>
        <div className="admin-inline-fields"><label>Цена, ₽<input type="number" min="0" value={item.price ?? ''} onChange={(e) => changeDish(dishIndex, 'price', e.target.value === '' ? null : Number(e.target.value))} /></label><label>Вес<input value={item.weight || ''} onChange={(e) => changeDish(dishIndex, 'weight', e.target.value)} /></label><label>Метка<select value={item.badge || ''} onChange={(e) => changeDish(dishIndex, 'badge', e.target.value)}><option value="">Нет</option><option value="hit">Хит</option><option value="new">Новинка</option></select></label></div>
        <label>Ориентировочная цена за штуку, ₽<input type="number" min="0" value={item.estimatedPrice ?? ''} onChange={(e) => changeDish(dishIndex, 'estimatedPrice', e.target.value === '' ? null : Number(e.target.value))} placeholder="Необязательно" /></label>
      </div><button className="admin-delete" onClick={() => removeDish(dishIndex)} aria-label={`Удалить ${item.name || 'блюдо'}`}>×</button>
    </article>})}</div>
    {dishes.length > 0 && <div className="admin-list-meta">Показано {pageStart + 1}–{Math.min(pageStart + DISHES_PER_PAGE, dishes.length)} из {dishes.length} блюд</div>}
    <Pagination page={page} totalPages={totalPages} onChange={setPage} label="Страницы блюд" />
    <div className="admin-save-row"><span>{message || 'Фотографии автоматически уменьшаются и сохраняются в WebP.'}</span><button className="btn" onClick={onSave} disabled={saving || busyImage}>{saving ? 'Сохраняем…' : 'Сохранить меню'}</button></div>
  </section>
}

function RequestStats({ requests, setRequests }) {
  const [page, setPage] = useState(1)
  const totalPages = Math.ceil(requests.length / REQUESTS_PER_PAGE)
  const pageStart = (page - 1) * REQUESTS_PER_PAGE
  const visibleRequests = requests.slice(pageStart, pageStart + REQUESTS_PER_PAGE)
  useEffect(() => { setPage((current) => Math.min(current, Math.max(1, totalPages))) }, [totalPages])
  const stats = useMemo(() => {
    const month = new Date(); const monthRows = requests.filter((r) => { const d = new Date(r.createdAt); return d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear() })
    const confirmedOrders = monthRows.filter((r) => r.type === 'order' && (r.status === 'order' || r.status === 'done'))
    return {
      total: monthRows.length,
      orders: confirmedOrders.length,
      new: requests.filter((r) => r.status === 'request').length,
      revenue: confirmedOrders.reduce((sum, row) => sum + Number(row.total ?? row.subtotal ?? 0), 0),
      revenueEstimated: confirmedOrders.some((row) => row.hasEstimatedPrices),
    }
  }, [requests])
  async function setStatus(row, status) {
    try { const updated = await api(`/api/admin/requests/${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); setRequests((old) => old.map((r) => r.id === row.id ? updated : r)) }
    catch (e) { window.alert(e.message) }
  }
  async function deleteOrder(row) {
    if (!window.confirm(`Удалить заказ ${row.name ? `от ${row.name}` : ''}? Это действие нельзя отменить.`)) return
    try {
      await api(`/api/admin/requests/${row.id}`, { method: 'DELETE' })
      setRequests((old) => old.filter((request) => request.id !== row.id))
    } catch (e) { window.alert(e.message) }
  }
  return <section className="admin-panel">
    <div className="admin-section-head"><div><span className="admin-kicker">Заказы и обращения</span><h2>Заказы и заявки</h2></div><span className="admin-period">За текущий месяц</span></div>
    <div className="admin-stats"><article><span>Заказов и заявок за месяц</span><strong>{stats.total}</strong></article><article><span>Подтверждено заказов</span><strong>{stats.orders}</strong></article><article><span>Ожидают ответа</span><strong>{stats.new}</strong></article><article><span>Выручка подтверждённых заказов</span><strong>{stats.revenueEstimated ? '≈' : ''}{Number(stats.revenue).toLocaleString('ru-RU')} ₽</strong></article></div>
    <div className="admin-request-list">{requests.length ? visibleRequests.map((row) => <article className="admin-request" key={row.id}>
      <div><strong>{row.type === 'order' ? `Заказ · ${row.name}` : row.name}</strong><a href={`tel:${row.phone.replace(/[^+\d]/g, '')}`}>{row.phone}</a><span>{row.dish || 'Без выбранного блюда'}{row.address ? ` · ${row.fulfillment === 'pickup' ? 'Самовывоз' : 'Адрес'}: ${row.address}` : ''}{row.deliveryZone?.name ? ` · Зона: ${row.deliveryZone.name}` : ''}{row.note ? ` · ${row.note}` : ''}{row.subtotal != null ? ` · ${row.subtotalIsEstimate ? '≈' : ''}${Number(row.subtotal).toLocaleString('ru-RU')} ₽ за блюда${row.subtotalIsEstimate ? ' (предварительно, точный вес подтвердим)' : ''}` : ''}{row.type === 'order' && row.fulfillment !== 'pickup' ? ` · Доставка: ${row.freeDelivery ? 'бесплатно' : `${Number(row.deliveryFee).toLocaleString('ru-RU')} ₽`} · Итого: ${row.subtotalIsEstimate ? '≈' : ''}${Number(row.total).toLocaleString('ru-RU')} ₽` : ''}{row.type === 'order' ? ' · Оплата наличными при получении' : ''}</span></div>
      <time>{new Date(row.createdAt).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</time>
      <select aria-label="Статус заказа или заявки" value={row.status} onChange={(e) => setStatus(row, e.target.value)}>{Object.entries(statusNames).map(([key, title]) => <option value={key} key={key}>{title}</option>)}</select>
      {row.type === 'order' && <button className="admin-request-delete" type="button" onClick={() => deleteOrder(row)} aria-label={`Удалить заказ ${row.name}`}>Удалить</button>}
    </article>) : <p className="admin-empty">Заказов и заявок пока нет. Новые обращения с сайта появятся здесь.</p>}</div>
    {requests.length > 0 && <div className="admin-list-meta">Показано {pageStart + 1}–{Math.min(pageStart + REQUESTS_PER_PAGE, requests.length)} из {requests.length} заявок</div>}
    <Pagination page={page} totalPages={totalPages} onChange={setPage} label="Страницы заявок" />
    <p className="admin-footnote">Выручка учитывает подтверждённые и завершённые заказы текущего месяца, включая доставку. Если стоимость блюда ориентировочная, сумма отмечена знаком ≈.</p>
  </section>
}

function DeliverySettings() {
  const [settings, setSettings] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => { api('/api/admin/delivery').then(setSettings).catch((error) => setMessage(error.message)) }, [])
  function changeGeneral(key, value) {
    setSettings((current) => ({ ...current, general: { ...current.general, [key]: value === '' ? null : Number(value) } }))
  }
  function changeBand(index, key, value) {
    setSettings((current) => ({ ...current, distanceBands: current.distanceBands.map((band, i) => i === index ? { ...band, [key]: ['maxDistanceKm', 'deliveryFee', 'freeDeliveryFrom', 'minimumOrder'].includes(key) ? value === '' ? null : Number(value) : value } : band) }))
  }
  function addBand() {
    const bands = settings.distanceBands
    const nextDistance = Math.min(500, (bands.at(-1)?.maxDistanceKm || 0) + 3)
    if (bands.length >= 50 || (bands.length && nextDistance === bands.at(-1).maxDistanceKm)) return
    setSettings({ ...settings, distanceBands: [...bands, { id: crypto.randomUUID(), maxDistanceKm: nextDistance, deliveryFee: null, freeDeliveryFrom: null, minimumOrder: null, fillColor: ['#ff6a00', '#ffa41c', '#f44336', '#d2a62c', '#ff884d'][bands.length % 5] }] })
  }
  async function save() {
    setBusy(true); setMessage('')
    try {
      const updated = await api('/api/admin/delivery', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) })
      setSettings(updated); setMessage('Настройки доставки сохранены.')
    } catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }
  if (!settings) return <section className="admin-panel">Загружаем настройки доставки…</section>
  return <section className="admin-panel">
    <div className="admin-section-head"><div><span className="admin-kicker">Доставка</span><h2>Расстояние и тарифы</h2></div></div>
    <p className="admin-delivery-help">Расстояние считается по прямой от кафе по адресу «ш. Энтузиастов, 36А, Балашиха». Для каждого предельного радиуса задаются цена, порог бесплатной доставки и минимум заказа.</p>
    <label className="admin-delivery-toggle"><input type="checkbox" checked={settings.zonesEnabled} onChange={(event) => setSettings({ ...settings, zonesEnabled: event.target.checked })} /><span><strong>Включить тарифы по расстоянию</strong><small>Если выключено, используется общий тариф ниже.</small></span></label>
    <h3 className="admin-delivery-title">Общие настройки без зон</h3>
    <div className="admin-delivery-fields">
      <label>Цена доставки, ₽<input type="number" min="0" value={settings.general.deliveryFee ?? ''} onChange={(event) => changeGeneral('deliveryFee', event.target.value)} placeholder="Не настроено" /></label>
      <label>Бесплатно от, ₽<input type="number" min="0" value={settings.general.freeDeliveryFrom ?? ''} onChange={(event) => changeGeneral('freeDeliveryFrom', event.target.value)} placeholder="Не настроено" /></label>
      <label>Минимальная сумма, ₽<input type="number" min="0" value={settings.general.minimumOrder ?? ''} onChange={(event) => changeGeneral('minimumOrder', event.target.value)} placeholder="Не настроено" /></label>
    </div>
    <div className="admin-section-head"><h3 className="admin-delivery-title">Диапазоны расстояния</h3><button className="admin-button admin-button--bright" type="button" onClick={addBand}>＋ Добавить диапазон</button></div>
    {settings.distanceBands.length > 0 && <div className="admin-delivery-zones">{settings.distanceBands.map((band, index) => <article className="admin-zone" key={band.id}>
      <div className="admin-zone__head"><strong>{index === 0 ? 'От кафе' : `Свыше ${settings.distanceBands[index - 1].maxDistanceKm} км`} — до {band.maxDistanceKm} км</strong><button className="admin-delete" type="button" aria-label={`Удалить диапазон до ${band.maxDistanceKm} км`} onClick={() => setSettings({ ...settings, distanceBands: settings.distanceBands.filter((_, i) => i !== index) })}>×</button></div>
      <label>Верхняя граница, км<input type="number" min={index ? settings.distanceBands[index - 1].maxDistanceKm + 0.1 : 0.1} max="500" step="0.1" value={band.maxDistanceKm} onChange={(event) => changeBand(index, 'maxDistanceKm', event.target.value)} /></label>
      <div className="admin-delivery-fields">
        <label>Доставка, ₽<input type="number" min="0" value={band.deliveryFee ?? ''} onChange={(event) => changeBand(index, 'deliveryFee', event.target.value)} placeholder="Обязательно" /></label>
        <label>Бесплатно от, ₽<input type="number" min="0" value={band.freeDeliveryFrom ?? ''} onChange={(event) => changeBand(index, 'freeDeliveryFrom', event.target.value)} placeholder="Не настроено" /></label>
        <label>Минимальный заказ, ₽<input type="number" min="0" value={band.minimumOrder ?? ''} onChange={(event) => changeBand(index, 'minimumOrder', event.target.value)} placeholder="Обязательно" /></label>
      </div>
      <label className="admin-zone__colors">Цвет на карте<input type="color" value={band.fillColor} onChange={(event) => changeBand(index, 'fillColor', event.target.value)} /></label>
    </article>)}</div>}
    {!settings.distanceBands.length && <p className="admin-footnote">Диапазоны ещё не добавлены. Например, можно настроить тарифы до 3 км, до 6 км и до 10 км.</p>}
    <div className="admin-save-row"><span>{message || 'Добавь диапазоны, заполни тарифы и сохрани.'}</span><button className="btn" onClick={save} disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить настройки доставки'}</button></div>
  </section>
}

export default function AdminPage() {
  const isOrdersPage = new URLSearchParams(window.location.search).get('page') === 'orders'
  const adminBaseUrl = window.location.pathname
  const [authenticated, setAuthenticated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [dataLoading, setDataLoading] = useState(true)
  const [groups, setGroups] = useState([])
  const [requests, setRequests] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { api('/api/admin/session').then(() => setAuthenticated(true)).catch(() => {}).finally(() => setLoading(false)) }, [])
  useEffect(() => {
    if (!authenticated) return
    const tasks = isOrdersPage ? [Promise.resolve(null), api('/api/admin/requests')] : [api('/api/admin/menu'), Promise.resolve(null)]
    Promise.all(tasks).then(([savedMenu, savedRequests]) => {
      if (savedMenu) setGroups(savedMenu)
      else if (!isOrdersPage) setGroups(clone(seedMenu).map((g) => ({ ...g, items: g.items.map((item) => ({ ...item, id: idFor(item.name), ingredients: item.ingredients || '' })) })))
      if (savedRequests) setRequests(savedRequests)
    }).catch((e) => setError(e.message)).finally(() => setDataLoading(false))
  }, [authenticated, isOrdersPage])
  async function saveMenu() {
    setSaving(true); setError('')
    try { await api('/api/admin/menu', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(groups) }); setError('Меню сохранено.') }
    catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }
  async function logout() { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); setAuthenticated(false) }
  if (loading) return <main className="admin-login"><span>Загружаем панель…</span></main>
  if (!authenticated) return <Login onLogin={() => setAuthenticated(true)} />
  return <main className="admin-page"><div className="admin-container">
    <header className="admin-top"><div><a className="admin-back" href={isOrdersPage ? adminBaseUrl : '/'}>{isOrdersPage ? '← В админку' : '← На сайт'}</a><span className="admin-kicker">Хочу Шашлык</span><h1>{isOrdersPage ? 'Заказы и статистика' : 'Админ-панель'}</h1></div><button className="admin-button" onClick={logout}>Выйти</button></header>
    {error && <div className="admin-notice">{error}</div>}
    <nav className="admin-nav" aria-label="Разделы админки"><a className={!isOrdersPage ? 'is-active' : ''} href={adminBaseUrl}>Меню и доставка</a><a className={isOrdersPage ? 'is-active' : ''} href={`${adminBaseUrl}?page=orders`}>Заказы и статистика</a></nav>
    {isOrdersPage ? dataLoading ? <div className="admin-panel">Загружаем заказы…</div> : <RequestStats requests={requests} setRequests={setRequests} /> : <>
      {dataLoading || !groups.length ? <div className="admin-panel">Подключаем меню…</div> : <DishEditor groups={groups} setGroups={setGroups} onSave={saveMenu} saving={saving} />}
      <DeliverySettings />
    </>}
  </div></main>
}
