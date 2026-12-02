import { useEffect, useMemo, useState } from 'react'
import Header from '../components/Header.jsx'
import { Footer } from '../components/Sections.jsx'

const money = (value) => `${Number(value || 0).toLocaleString('ru-RU')} ₽`
const shortId = (id) => String(id || '').slice(0, 8).toUpperCase()

async function api(url, options = {}) {
  const response = await fetch(url, { cache: 'no-store', ...options })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Не удалось загрузить заказ.')
  return data
}

export default function ManageOrderPage() {
  const token = new URLSearchParams(window.location.search).get('token') || ''
  const [order, setOrder] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [menu, setMenu] = useState([])
  const [items, setItems] = useState([])
  const [fulfillment, setFulfillment] = useState('delivery')
  const [address, setAddress] = useState('')
  const [note, setNote] = useState('')
  const [selectedDish, setSelectedDish] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(0)
  const allDishes = useMemo(() => [...new Map(menu.flatMap((group) => group.items || []).map((dish) => [dish.id, dish])).values()], [menu])

  useEffect(() => {
    if (!token) { setMessage('В ссылке нет кода доступа к заказу.'); return }
    let active = true
    Promise.all([api(`/api/orders/manage?token=${encodeURIComponent(token)}`), api('/api/menu')])
      .then(([result, groups]) => {
        if (!active) return
        setOrder(result.order); setCanEdit(result.canEdit); setMenu(groups)
        setItems(result.order.items.map((item) => ({ id: item.id, quantity: item.quantity })))
        setFulfillment(result.order.fulfillment); setAddress(result.order.fulfillment === 'delivery' ? result.order.address : '')
        setNote(result.order.note || '')
        setSecondsLeft(Math.max(0, Math.ceil((new Date(result.order.editableUntil).getTime() - Date.now()) / 1000)))
      })
      .catch((error) => setMessage(error.message))
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (!canEdit || secondsLeft <= 0) return undefined
    const timer = window.setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [canEdit, secondsLeft])
  useEffect(() => { if (canEdit && secondsLeft <= 0) setCanEdit(false) }, [canEdit, secondsLeft])

  const currentDishes = new Map(allDishes.map((dish) => [dish.id, dish]))
  const subtotal = items.reduce((sum, row) => {
    const dish = currentDishes.get(row.id)
    const price = dish?.estimatedPrice != null ? Number(dish.estimatedPrice) : Number(dish?.price || 0)
    return sum + price * row.quantity
  }, 0)
  const estimatedNow = items.some((row) => currentDishes.get(row.id)?.estimatedPrice != null)
  const orderItemsKey = (rows) => JSON.stringify((rows || []).map(({ id, quantity }) => ({ id, quantity })))
  const hasChanges = order && (fulfillment !== order.fulfillment || (fulfillment === 'delivery' && address !== order.address) || note !== (order.note || '') || orderItemsKey(items) !== orderItemsKey(order.items))

  function changeQuantity(id, quantity) {
    setItems((current) => quantity < 1 ? current.filter((row) => row.id !== id) : current.map((row) => row.id === id ? { ...row, quantity: Math.min(50, quantity) } : row))
    setMessage('')
  }
  function addDish() {
    if (!selectedDish) return
    setItems((current) => {
      const found = current.find((row) => row.id === selectedDish)
      return found ? current.map((row) => row.id === selectedDish ? { ...row, quantity: Math.min(50, row.quantity + 1) } : row) : [...current, { id: selectedDish, quantity: 1 }]
    })
    setSelectedDish(''); setMessage('')
  }
  async function refresh() {
    const result = await api(`/api/orders/manage?token=${encodeURIComponent(token)}`)
    setOrder(result.order); setCanEdit(result.canEdit)
    setItems(result.order.items.map((item) => ({ id: item.id, quantity: item.quantity })))
    setFulfillment(result.order.fulfillment); setAddress(result.order.fulfillment === 'delivery' ? result.order.address : '')
    setNote(result.order.note || '')
    setSecondsLeft(Math.max(0, Math.ceil((new Date(result.order.editableUntil).getTime() - Date.now()) / 1000)))
  }
  async function save(event) {
    event.preventDefault()
    if (!items.length) { setMessage('Добавьте хотя бы одно блюдо.'); return }
    setBusy(true); setMessage('')
    try {
      const result = await api('/api/orders/manage', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, fulfillment, address: fulfillment === 'delivery' ? address : '', note, items }) })
      setOrder(result.order); setCanEdit(result.canEdit); setMessage('Изменения сохранены. Менеджер получил обновлённый заказ.')
    } catch (error) { setMessage(error.message); refresh().catch(() => {}) }
    finally { setBusy(false) }
  }
  async function cancel() {
    if (!window.confirm('Отменить заказ? Менеджер получит уведомление.')) return
    setBusy(true); setMessage('')
    try { await api('/api/orders/manage', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }); setCanEdit(false); setOrder((current) => ({ ...current, status: 'cancelled' })); setMessage('Заказ отменён. Менеджер получил уведомление.') }
    catch (error) { setMessage(error.message); refresh().catch(() => {}) }
    finally { setBusy(false) }
  }

  return <><Header /><main className="manage-order-page"><div className="container"><section className="manage-order-card">
    <span className="catalog-eyebrow"><i /> Управление заказом</span>
    <h1>Заказ {order ? `№${shortId(order.id)}` : ''}</h1>
    {!order && <p>{message || 'Загружаем заказ…'}</p>}
    {order && <>
      <p className="manage-order-lead">Статус: <strong>{order.status === 'cancelled' ? 'отменён' : order.status === 'order' || order.status === 'done' ? 'подтверждён менеджером' : canEdit ? 'ожидает подтверждения' : 'время для изменений истекло'}</strong></p>
      {canEdit && <p className="manage-order-timer">Можно изменить или отменить ещё {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</p>}
      <form className="manage-order-form" onSubmit={save}>
        <div className="manage-order-items">{items.map((row) => {
          const dish = currentDishes.get(row.id)
          const fallback = order.items.find((item) => item.id === row.id)
          const price = dish?.estimatedPrice != null ? Number(dish.estimatedPrice) : Number(dish?.price ?? fallback?.unitPrice ?? 0)
          return <div className="manage-order-item" key={row.id}><div><strong>{dish?.name || fallback?.name || 'Блюдо'}</strong><small>{dish?.estimatedPrice != null || fallback?.estimatedPrice != null ? 'Цена ориентировочная' : `${money(price)} за шт.`}</small></div><div className="manage-order-quantity"><button type="button" disabled={!canEdit || busy} onClick={() => changeQuantity(row.id, row.quantity - 1)} aria-label="Уменьшить количество">−</button><span>{row.quantity}</span><button type="button" disabled={!canEdit || busy} onClick={() => changeQuantity(row.id, row.quantity + 1)} aria-label="Увеличить количество">＋</button><button className="manage-order-remove" type="button" disabled={!canEdit || busy} onClick={() => changeQuantity(row.id, 0)} aria-label="Удалить блюдо">×</button></div></div>
        })}</div>
        {canEdit && <div className="manage-order-add"><select value={selectedDish} onChange={(event) => setSelectedDish(event.target.value)}><option value="">Добавить блюдо</option>{allDishes.map((dish) => <option key={dish.id} value={dish.id}>{dish.name}</option>)}</select><button type="button" className="admin-button" onClick={addDish} disabled={!selectedDish}>Добавить</button></div>}
        <div className="cart-fulfillment" role="group" aria-label="Способ получения"><button type="button" disabled={!canEdit} className={fulfillment === 'delivery' ? 'is-active' : ''} onClick={() => setFulfillment('delivery')}>Доставка</button><button type="button" disabled={!canEdit} className={fulfillment === 'pickup' ? 'is-active' : ''} onClick={() => setFulfillment('pickup')}>Самовывоз</button></div>
        {fulfillment === 'delivery' && <label>Адрес доставки<input value={address} onChange={(event) => setAddress(event.target.value)} minLength="5" maxLength="250" required disabled={!canEdit} /></label>}
        <label>Комментарий к заказу<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength="500" disabled={!canEdit} /></label>
        <div className="manage-order-total"><span>{estimatedNow ? 'Ориентировочная сумма блюд' : 'Сумма блюд'}</span><strong>{estimatedNow ? '≈' : ''}{money(subtotal)}</strong></div>
        {fulfillment === 'delivery' && <p className="manage-order-price-note">{hasChanges ? 'Стоимость доставки и итог пересчитаются после сохранения.' : <>Доставка: {order ? money(order.deliveryFee) : '—'} · Итого: {estimatedNow ? '≈' : ''}{order ? money(order.total) : '—'}</>}</p>}
        {message && <p className="manage-order-message" role="status">{message}</p>}
        {canEdit ? <div className="manage-order-actions"><button className="btn" type="submit" disabled={busy || !items.length}>{busy ? 'Сохраняем…' : 'Сохранить изменения'}</button><button className="manage-order-cancel" type="button" onClick={cancel} disabled={busy}>Отменить заказ</button></div> : <p className="manage-order-locked">Изменить заказ уже нельзя. Позвоните нам: <a href="tel:+79925552255">+7 (992) 555-22-55</a>.</p>}
      </form>
    </>}
  </section></div></main><Footer /></>
}
