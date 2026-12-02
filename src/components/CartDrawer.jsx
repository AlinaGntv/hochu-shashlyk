import { useEffect, useMemo, useState } from 'react'
import { useCart } from '../context/CartContext.jsx'
import { site } from '../data/site.js'
import DeliveryMap from './DeliveryMap.jsx'

const money = (value) => `${Number(value).toLocaleString('ru-RU')} ₽`
function formatRussianPhone(value) {
  const raw = String(value || '').trim()
  let digits = raw.replace(/\D/g, '')
  // Strip an explicit country prefix even while the user is editing a partial number.
  if (/^\+\s*[78]/.test(raw)) digits = digits.slice(1)
  // Also accept pasted 11-digit Russian numbers without a plus sign.
  else if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) digits = digits.slice(1)
  digits = digits.slice(0, 10)
  if (!digits) return ''
  const area = digits.slice(0, 3)
  const first = digits.slice(3, 6)
  const second = digits.slice(6, 8)
  const third = digits.slice(8, 10)
  return `+7 (${area}${digits.length >= 3 ? ')' : ''}${first ? ` ${first}` : ''}${second ? `-${second}` : ''}${third ? `-${third}` : ''}`
}

export default function CartDrawer() {
  const cart = useCart()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)
  const [phone, setPhone] = useState('')
  const [deliverySettings, setDeliverySettings] = useState(null)
  const [fulfillment, setFulfillment] = useState('delivery')
  const [address, setAddress] = useState('')
  const [resolvedAddress, setResolvedAddress] = useState('')
  const [addressPoint, setAddressPoint] = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [quote, setQuote] = useState(null)
  const [quoteBusy, setQuoteBusy] = useState(false)
  const [deliveryError, setDeliveryError] = useState('')
  const itemKey = useMemo(() => JSON.stringify(cart.items.map(({ id, quantity }) => ({ id, quantity }))), [cart.items])
  const closeDrawer = () => { setStatus(null); cart.closeCart() }
  useEffect(() => {
    if (!cart.open) return undefined
    const previousOverflow = document.body.style.overflow
    const onKeyDown = (event) => { if (event.key === 'Escape') closeDrawer() }
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKeyDown)
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKeyDown) }
  }, [cart.open])
  useEffect(() => {
    if (!cart.open) return
    fetch('/api/delivery/settings').then((response) => response.ok ? response.json() : Promise.reject(new Error('Не удалось загрузить настройки доставки.'))).then(setDeliverySettings).catch((error) => setDeliveryError(error.message))
  }, [cart.open])
  useEffect(() => {
    if (!cart.open || fulfillment !== 'delivery' || address.trim().length < 4 || resolvedAddress === address) { setSuggestions([]); return undefined }
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/address-suggest?q=${encodeURIComponent(address.trim())}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Не удалось найти адрес.')
        if (active) { setSuggestions(data.suggestions || []); setDeliveryError('') }
      } catch (error) { if (active) { setSuggestions([]); setDeliveryError(error.message) } }
    }, 350)
    return () => { active = false; window.clearTimeout(timer) }
  }, [cart.open, fulfillment, address, resolvedAddress])
  useEffect(() => {
    if (!cart.open || fulfillment !== 'delivery' || !resolvedAddress || address !== resolvedAddress) { setQuote(null); setQuoteBusy(false); return undefined }
    let active = true
    setQuote(null); setQuoteBusy(true); setDeliveryError('')
    fetch('/api/delivery/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: resolvedAddress, items: JSON.parse(itemKey) }) })
      .then(async (response) => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Не удалось рассчитать доставку.'); return data })
      .then((data) => { if (active) { setQuote(data); if (!data.covered) setDeliveryError(data.message) } })
      .catch((error) => { if (active) setDeliveryError(error.message) })
      .finally(() => { if (active) setQuoteBusy(false) })
    return () => { active = false }
  }, [cart.open, fulfillment, resolvedAddress, address, itemKey])
  if (!cart.open) return null

  function chooseAddress(suggestion) {
    setAddress(suggestion.address)
    setResolvedAddress(suggestion.address)
    setAddressPoint(suggestion.point)
    setSuggestions([])
    setDeliveryError('')
  }
  async function checkout(event) {
    event.preventDefault()
    if (!cart.items.length) return
    setBusy(true); setStatus(null)
    const form = new FormData(event.currentTarget)
    try {
      const response = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.get('name'), phone: form.get('phone'), fulfillment, address: fulfillment === 'delivery' ? resolvedAddress : '', note: form.get('note'), items: cart.items.map(({ id, quantity }) => ({ id, quantity })), consent: form.get('consent') === 'on' }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Не удалось отправить заказ.')
      setStatus({ orderId: data.orderId, editUrl: `/order.html?token=${encodeURIComponent(data.editToken)}`, editableUntil: data.editableUntil, total: data.total, deliveryFee: data.deliveryFee, estimated: data.estimated, fulfillment })
      cart.clear()
    } catch (error) { setStatus({ error: error.message }) }
    finally { setBusy(false) }
  }

  return <div className="cart-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDrawer() }}>
    <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title">
      <header className="cart-drawer__head"><div><span className="catalog-eyebrow"><i /> Ваш заказ</span><h2 id="cart-title">Корзина</h2></div><button type="button" className="request-dialog__close" onClick={closeDrawer} aria-label="Закрыть корзину">×</button></header>
      {status?.orderId ? <div className="cart-success"><span className="cart-success__icon">✓</span><h3>Заказ отправлен</h3><p>Номер заказа <strong>#{status.orderId.slice(0, 8).toUpperCase()}</strong>. Мы позвоним, подтвердим заказ и время.</p><p>{status.estimated ? 'Предварительная сумма' : 'Итого'}: <strong>{status.estimated ? '≈' : ''}{money(status.total)}</strong>, включая доставку {money(status.deliveryFee)}. {status.estimated && 'Точную стоимость рыбы рассчитаем по фактическому весу и подтвердим по телефону. '}{status.fulfillment === 'pickup' ? 'Самовывоз.' : 'Оплата — наличными курьеру при получении.'}</p><p>В течение 10 минут, пока менеджер не подтвердил заказ, можно изменить его состав, способ получения или отменить заказ. Сохрани ссылку, если хочешь вернуться к заказу позже.</p><a className="btn" href={status.editUrl}>Изменить или отменить заказ</a><button className="btn" type="button" onClick={async () => { try { await navigator.clipboard.writeText(`${window.location.origin}${status.editUrl}`); setStatus((current) => ({ ...current, copied: true })) } catch { setStatus((current) => ({ ...current, copyError: true })) } }}>{status.copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}</button>{status.copyError && <small>Не удалось скопировать. Открой ссылку на управление заказом и сохрани адрес страницы.</small>}<button className="btn" type="button" onClick={closeDrawer}>Продолжить покупки</button></div> : <>
        {cart.items.length ? <ul className="cart-items">{cart.items.map((item) => <li className="cart-item" key={item.id}>
          <div className="cart-item__info"><strong>{item.name}</strong><span>{item.estimatedPrice != null ? `≈${money(item.price)} / шт. · ${money(item.pricePer100g)} / 100 г` : `${money(item.price)}${item.weight ? ` · ${item.weight}` : ''}`}</span></div>
          <div className="cart-item__controls"><button type="button" aria-label={`Уменьшить количество: ${item.name}`} onClick={() => cart.setQuantity(item.id, item.quantity - 1)}>−</button><span>{item.quantity}</span><button type="button" aria-label={`Увеличить количество: ${item.name}`} onClick={() => cart.setQuantity(item.id, item.quantity + 1)}>+</button><strong>{item.estimatedPrice != null ? '≈' : ''}{money(item.price * item.quantity)}</strong><button className="cart-item__remove" type="button" onClick={() => cart.removeItem(item.id)} aria-label={`Убрать ${item.name}`}>×</button></div>
        </li>)}</ul> : <div className="cart-empty"><span>Корзина пока пуста</span><a href="/menu" onClick={cart.closeCart}>Перейти в меню →</a></div>}
        {!!cart.items.length && <>
          <div className="cart-subtotal"><span>{cart.hasEstimatedPrices ? 'Ориентировочная сумма' : 'Сумма блюд'}</span><strong>{cart.hasEstimatedPrices ? '≈' : ''}{money(cart.subtotal)}</strong></div>
          <p className="cart-delivery-hint">При доставке цена определяется по адресу. Для рыбы указана примерная цена за штуку: точную сумму пересчитаем по фактическому весу и согласуем с вами.</p>
          <form className="cart-checkout" onSubmit={checkout}>
            <h3>Получение заказа</h3>
            <div className="cart-fulfillment" role="group" aria-label="Способ получения">
              <button type="button" className={fulfillment === 'delivery' ? 'is-active' : ''} onClick={() => { setFulfillment('delivery'); setQuote(null) }}>Доставка</button>
              <button type="button" className={fulfillment === 'pickup' ? 'is-active' : ''} onClick={() => { setFulfillment('pickup'); setQuote(null); setSuggestions([]); setDeliveryError('') }}>Самовывоз</button>
            </div>
            <label>Имя<input name="name" autoComplete="name" required minLength="2" maxLength="80" placeholder="Как к вам обращаться" /></label>
            <label>Телефон<input name="phone" autoComplete="tel" type="tel" inputMode="tel" required pattern="\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}" title="Введите российский номер в формате +7 (999) 123-45-67" placeholder="+7 (___) ___-__-__" value={phone} onChange={(event) => setPhone(formatRussianPhone(event.currentTarget.value))} /></label>
            {fulfillment === 'delivery' ? <div className="delivery-address-field"><label>Адрес доставки<input name="address" autoComplete="street-address" required minLength="5" maxLength="250" placeholder="Начни вводить адрес и выбери подсказку" value={address} onChange={(event) => { setAddress(event.target.value); setResolvedAddress(''); setAddressPoint(null); setQuote(null); setDeliveryError('') }} /></label>
              {suggestions.length > 0 && <ul className="delivery-suggestions">{suggestions.map((suggestion) => <li key={`${suggestion.address}:${suggestion.point.join(',')}`}><button type="button" onClick={() => chooseAddress(suggestion)}>{suggestion.address}</button></li>)}</ul>}
              {quoteBusy && <p className="delivery-status">Проверяем адрес и тариф…</p>}
              {deliveryError && <p className="delivery-status delivery-status--error" role="status">{deliveryError}</p>}
              {deliverySettings?.zonesEnabled && <DeliveryMap bands={deliverySettings.distanceBands} originPoint={quote?.originPoint || deliverySettings.originPoint} point={quote?.point || addressPoint} />}
              {quote?.covered && <div className="delivery-quote"><strong>{quote.zone?.name || 'Общий тариф'}</strong>{quote.distanceKm != null && <span>Расстояние от кафе по прямой: {quote.distanceKm} км</span>}<span>Товары: {quote.estimated ? '≈' : ''}{money(quote.subtotal)}</span><span>Доставка: {quote.freeDelivery ? '0 ₽ · бесплатно' : money(quote.deliveryFee)}</span>{quote.freeDeliveryFrom != null && <small>Бесплатно от {money(quote.freeDeliveryFrom)}</small>}{quote.minimumOrder > 0 && <small>Минимальный заказ: {money(quote.minimumOrder)}</small>}{!quote.canOrder && <strong className="delivery-status--error">Добавь ещё {money(quote.minimumOrder - quote.subtotal)} до минимума</strong>}</div>}
            </div> : <p className="cart-pickup-note">Самовывоз: {site.address}. Оплата наличными при получении.</p>}
            <label>Комментарий к заказу<textarea name="note" rows="2" maxLength="500" placeholder="Подъезд, этаж, домофон, пожелания" /></label>
            {fulfillment === 'delivery' && <p className="cart-payment"><strong>Оплата:</strong> наличными курьеру при получении.</p>}
            <label className="request-consent"><input type="checkbox" name="consent" required /><span>Я даю отдельное согласие на обработку данных для оформления и доставки заказа. <a href="/personal-data-consent" target="_blank" rel="noreferrer">Текст согласия</a>. Политика: <a href="/privacy" target="_blank" rel="noreferrer">прочитать</a>.</span></label>
            {status?.error && <div className="request-status" role="alert">{status.error}</div>}
            {fulfillment === 'delivery' && deliverySettings?.zonesEnabled === false && !quote && <p className="delivery-status">Выбери адрес из подсказок, чтобы рассчитать доставку.</p>}
            {deliverySettings?.zonesEnabled && deliverySettings.distanceBands.length === 0 && fulfillment === 'delivery' && <p className="delivery-status delivery-status--error">Тарифы по расстоянию ещё не настроены. Можно оформить самовывоз.</p>}
            <div className="cart-final-total"><span>К оплате {fulfillment === 'delivery' ? '(с доставкой)' : '(самовывоз)'}</span><strong>{fulfillment === 'delivery' ? quote?.covered ? `${quote.estimated ? '≈' : ''}${money(quote.subtotal + quote.deliveryFee)}` : '—' : `${cart.hasEstimatedPrices ? '≈' : ''}${money(cart.subtotal)}`}</strong></div>
            <button className="btn" disabled={busy || (fulfillment === 'delivery' && (quoteBusy || !quote?.covered || !quote.canOrder || address !== resolvedAddress))}>{busy ? 'Отправляем…' : 'Оформить заказ'}</button>
            <small>Отправка заказа — запрос на подтверждение. Заказ будет принят после звонка сотрудника.</small>
          </form>
        </>}
      </>}
    </aside>
  </div>
}
