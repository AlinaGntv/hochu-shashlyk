import { useEffect, useMemo, useState } from 'react'
import Header from '../components/Header.jsx'
import { Footer } from '../components/Sections.jsx'
import { site } from '../data/site.js'
import useMenu from '../hooks/useMenu.js'
import { Icon } from '../components/ui.jsx'
import PhotoGallery from '../components/PhotoGallery.jsx'
import Pagination from '../components/Pagination.jsx'
import { useCart } from '../context/CartContext.jsx'

const PRODUCTS_PER_PAGE = 9

const BADGES = { hit: 'Хит', new: 'Новинка' }

function dishCount(count) {
  const lastTwo = count % 100
  const last = count % 10
  if (last === 1 && lastTwo !== 11) return `${count} блюдо`
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} блюда`
  return `${count} блюд`
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
      <path d="m16 16 4.3 4.3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function ProductCard({ item, index, onOrder }) {
  return (
    <article
      className="catalog-card"
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
    >
      <div className="catalog-card__photo">
        <PhotoGallery item={item} alt={item.name.toLowerCase()} />
        {item.badge && (
          <span className={`badge badge--${item.badge}`}>{BADGES[item.badge]}</span>
        )}
      </div>
      <div className="catalog-card__body">
        <div className="catalog-card__details">
          <h3>{item.name}</h3>
          <p>{item.text}{item.ingredients && <span className="catalog-card__ingredients">Состав: {item.ingredients}</span>}</p>
        </div>
        <div className="catalog-card__foot">
          <div>
            <strong className={item.price == null ? 'catalog-card__price-pending' : ''}>{item.price == null ? 'Цена уточняется' : item.estimatedPrice != null ? `≈${Number(item.estimatedPrice).toLocaleString('ru-RU')} ₽/шт.` : `${item.price.toLocaleString('ru-RU')} ₽`}</strong>
            <span>{item.estimatedPrice != null ? `${Number(item.price).toLocaleString('ru-RU')} ₽ / 100 г` : item.weight}</span>
          </div>
          {item.price == null ? <a className="catalog-card__order" href={site.phoneHref} aria-label={`Уточнить цену: ${item.name}`}>Уточнить цену <Icon name="phone" size={15} /></a> : <button className="catalog-card__order" type="button" onClick={() => onOrder(item)} aria-label={`Добавить в корзину: ${item.name}`}>
            В корзину <Icon name="plus" size={16} />
          </button>}
        </div>
      </div>
    </article>
  )
}

export default function MenuPage({ initialMenu } = {}) {
  const menu = useMenu(initialMenu)
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('popular')
  const [page, setPage] = useState(1)
  const cart = useCart()

  const products = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('ru-RU')
    const uniqueItems = new Map()
    menu
      .filter((group) => category === 'all' || group.id === category)
      .forEach((group) => {
        group.items.forEach((item) => {
          const previous = uniqueItems.get(item.name)
          if (!previous || (previous.category === 'Новинки' && group.id !== 'new')) {
            uniqueItems.set(item.name, { ...item, category: group.title })
          }
        })
      })
    const source = [...uniqueItems.values()].filter((item) =>
        `${item.name} ${item.text} ${item.category}`.toLocaleLowerCase('ru-RU').includes(normalizedQuery),
      )

    if (sort === 'price-up') return source.sort((a, b) => (a.price == null) - (b.price == null) || (a.price ?? 0) - (b.price ?? 0))
    if (sort === 'price-down') return source.sort((a, b) => (a.price == null) - (b.price == null) || (b.price ?? 0) - (a.price ?? 0))
    return source.sort((a, b) => Number(b.badge === 'hit') - Number(a.badge === 'hit'))
  }, [category, query, sort])
  const totalPages = Math.ceil(products.length / PRODUCTS_PER_PAGE)
  const pageStart = (page - 1) * PRODUCTS_PER_PAGE
  const visibleProducts = products.slice(pageStart, pageStart + PRODUCTS_PER_PAGE)
  useEffect(() => { setPage((current) => Math.min(current, Math.max(1, totalPages))) }, [totalPages])

  return (
    <>
      <Header />
      <main className="catalog-page" id="top">
        <div className="catalog-page__glow" aria-hidden="true" />
        <div className="container">
          <nav className="breadcrumbs" aria-label="Хлебные крошки">
            <a href="/#top">Главная</a>
            <span aria-hidden="true">/</span>
            <span>Меню</span>
          </nav>

          <section className="catalog-intro" aria-labelledby="catalog-title">
            <div className="catalog-intro__copy">
              <span className="catalog-eyebrow"><i /> С мангала — с жаром</span>
              <h1 id="catalog-title">Меню<span>.</span></h1>
              <p>Мясо, рыба и овощи на углях. Выбирай любимое — приготовим прямо к заказу.</p>
            </div>
            <a className="catalog-call" href={site.phoneHref}>
              <span className="catalog-call__icon"><Icon name="phone" size={22} /></span>
              <span><small>Заказ по телефону</small><strong>{site.phone}</strong></span>
              <Icon name="arrowRight" size={18} />
            </a>
          </section>

          <section className="catalog-controls" aria-label="Поиск и фильтры меню">
            <div className="category-pills" role="group" aria-label="Категории блюд">
              <button
                type="button"
                className={category === 'all' ? 'is-active' : ''}
                aria-pressed={category === 'all'}
                onClick={() => { setCategory('all'); setPage(1) }}
              >
                Всё меню
              </button>
              {menu.map((group) => (
                <button
                  type="button"
                  key={group.id}
                  className={category === group.id ? 'is-active' : ''}
                  aria-pressed={category === group.id}
                  onClick={() => { setCategory(group.id); setPage(1) }}
                >
                  {group.title}
                </button>
              ))}
            </div>

            <div className="catalog-tools">
              <label className="catalog-search">
                <SearchIcon />
                <span className="visually-hidden">Найти блюдо</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setPage(1) }}
                  placeholder="Найти блюдо"
                />
              </label>
              <label className="catalog-sort">
                <span>Сортировка</span>
                <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1) }}>
                  <option value="popular">Сначала популярное</option>
                  <option value="price-up">Сначала дешевле</option>
                  <option value="price-down">Сначала дороже</option>
                </select>
              </label>
            </div>
          </section>

          <section className="catalog-results" aria-live="polite" aria-label="Блюда меню">
            <div className="catalog-results__heading">
              <h2>{category === 'all' ? 'Всё самое вкусное' : menu.find((group) => group.id === category)?.title}</h2>
              <span>{dishCount(products.length)}</span>
            </div>

            {products.length ? (
              <>
                <div className="catalog-grid">
                  {visibleProducts.map((item, index) => (
                    <ProductCard key={`${item.category}-${item.name}`} item={item} index={index} onOrder={cart.addItem} />
                  ))}
                </div>
                <Pagination page={page} totalPages={totalPages} onChange={setPage} label="Страницы меню" />
              </>
            ) : (
              <div className="catalog-empty">
                <Icon name="flame" size={28} />
                <h3>{category === 'bread' && !query.trim() ? 'Раздел скоро пополнится' : 'Такого блюда пока не нашли'}</h3>
                <p>{category === 'bread' && !query.trim() ? 'Позвоним и подскажем, какие позиции доступны сегодня.' : 'Попробуй изменить запрос или выбрать другую категорию.'}</p>
                <button type="button" onClick={() => { setQuery(''); setCategory('all'); setPage(1) }}>Сбросить фильтры</button>
              </div>
            )}
          </section>

          <aside className="catalog-note">
            <span className="catalog-note__spark"><Icon name="flameFill" size={19} /></span>
            <p><strong>Вес указан в сыром виде.</strong> Для позиций по 100 г цена указана за 100 г, для ассорти — за набор.</p>
            <a href={site.phoneHref}>Позвонить <Icon name="arrowRight" size={15} /></a>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  )
}
