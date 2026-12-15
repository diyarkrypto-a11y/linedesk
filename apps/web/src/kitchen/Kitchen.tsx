// Kitchen (#kitchen): the orders the assistant took by phone, as a board the kitchen works through (new, preparing,
// ready), with a ticket to print for each; and the menu the assistant takes orders from (#kitchen/menu).
import type { OrderStatus } from '@linedesk/actions'
import type { MenuItem, Order } from '@linedesk/db/types'
import { useT } from '@linedesk/i18n/react'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { fmt } from '../i18n/format.ts'
import { useWorkspaceSettings, useWriteAction } from '../settings/settings-api.ts'
import { useAssistants, useRows, useRun } from '../store.tsx'
import { Select, Switch } from '../ui/controls.tsx'
import { Dialog, FormField, Input, Textarea } from '../ui/form.tsx'
import { Badge, Button, cx, Note } from '../ui/kit.tsx'
import {
  BOARD,
  boardColumns,
  choicesText,
  fromPrice,
  menuGroups,
  newArrivals,
  nextStatus,
  parseChoices,
  parsePrice,
  parsePrices,
  priceText,
  pricesText,
} from './kitchenModel.ts'
import './kitchen.css'

type View = 'orders' | 'menu'
const viewOf = (hash: string): View => (hash.startsWith('#kitchen/menu') ? 'menu' : 'orders')

export function Kitchen({ canEdit, toast }: { canEdit: boolean; toast: (text: string) => void }) {
  const t = useT()
  const [view, setView] = useState<View>(() => viewOf(window.location.hash))
  useEffect(() => {
    const onHash = () => setView(viewOf(window.location.hash))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const currency = useWorkspaceSettings().data?.countryCurrency ?? 'EUR'
  return (
    <div className="kitchen">
      <div className="kitchen-tabs" role="tablist">
        {(['orders', 'menu'] as const).map(v => (
          <a
            key={v}
            role="tab"
            aria-selected={view === v}
            className={cx('kitchen-tab', view === v && 'is-current')}
            href={v === 'menu' ? '#kitchen/menu' : '#kitchen'}
          >
            {v === 'menu' ? t('inbox.kitchen.menuTab') : t('inbox.kitchen.ordersTab')}
          </a>
        ))}
      </div>
      {view === 'orders' ? (
        <Board currency={currency} />
      ) : (
        <MenuEditor canEdit={canEdit} toast={toast} currency={currency} />
      )}
    </div>
  )
}

const money = (cents: number, currency: string) => fmt().currency(cents / 100, currency)

/** A short ping when an order comes in, so the kitchen hears it over the noise. */
function ping() {
  try {
    const audio = new AudioContext()
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    tone.frequency.value = 880
    gain.gain.setValueAtTime(0.25, audio.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.6)
    tone.connect(gain).connect(audio.destination)
    tone.start()
    tone.stop(audio.currentTime + 0.6)
  } catch {
    // No sound (the browser blocks it until the page was clicked once): the new card still shows.
  }
}

function Board({ currency }: { currency: string }) {
  const t = useT()
  const run = useRun()
  const orders = useRows('orders')
  const columns = useMemo(() => boardColumns(orders), [orders])
  const [printing, setPrinting] = useState<Order | null>(null)
  // The orders already on the board when it opened make no sound; every one after does.
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(orders.map(o => o.id))
      return
    }
    const arrived = newArrivals(seen.current, orders)
    for (const o of orders) seen.current.add(o.id)
    if (arrived.length) ping()
  }, [orders])
  useEffect(() => {
    if (!printing) return
    const done = () => setPrinting(null)
    window.addEventListener('afterprint', done, { once: true })
    window.print()
    return () => window.removeEventListener('afterprint', done)
  }, [printing])
  const move = (order: Order, status: OrderStatus) => void run('order.setStatus', { orderId: order.id, status })
  const label: Record<OrderStatus, string> = {
    new: t('inbox.kitchen.status.new'),
    preparing: t('inbox.kitchen.status.preparing'),
    ready: t('inbox.kitchen.status.ready'),
    done: t('inbox.kitchen.status.done'),
    canceled: t('inbox.kitchen.status.canceled'),
  }
  const step: Partial<Record<OrderStatus, string>> = {
    new: t('inbox.kitchen.action.start'),
    preparing: t('inbox.kitchen.action.ready'),
    ready: t('inbox.kitchen.action.done'),
  }
  return (
    <>
      <div className="kitchen-board">
        {BOARD.map(status => (
          <section key={status} className="kitchen-col" aria-label={label[status]}>
            <h2>
              {label[status]} <span className="kitchen-count">{columns[status].length}</span>
            </h2>
            {columns[status].length === 0 && <p className="kitchen-empty">{t('inbox.kitchen.emptyColumn')}</p>}
            {columns[status].map(order => {
              const next = nextStatus(order.status)
              return (
                <article key={order.id} className={cx('kitchen-ticket', order.status === 'new' && 'is-new')}>
                  <TicketBody order={order} currency={currency} />
                  <div className="kitchen-ticket-actions">
                    {next && (
                      <Button variant="primary" size="sm" onClick={() => move(order, next)}>
                        {step[order.status]}
                      </Button>
                    )}
                    <Button size="sm" icon="disk" onClick={() => setPrinting(order)}>
                      {t('inbox.kitchen.action.print')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => move(order, 'canceled')}>
                      {t('inbox.kitchen.action.cancel')}
                    </Button>
                  </div>
                </article>
              )
            })}
          </section>
        ))}
      </div>
      {orders.length === 0 && <Note>{t('inbox.kitchen.noOrders')}</Note>}
      {printing && (
        <div className="kitchen-print" aria-hidden="true">
          <TicketBody order={printing} currency={currency} />
        </div>
      )}
    </>
  )
}

function TicketBody({ order, currency }: { order: Order; currency: string }) {
  const t = useT()
  return (
    <div className="kitchen-ticket-body">
      <header>
        <strong className="kitchen-number">#{order.number}</strong>
        <span>{fmt().time(new Date(order.created_at))}</span>
        <Badge tone={order.fulfillment === 'delivery' ? 'info' : 'neutral'}>
          {order.fulfillment === 'delivery' ? t('inbox.kitchen.delivery') : t('inbox.kitchen.pickup')}
        </Badge>
      </header>
      <ul className="kitchen-lines">
        {order.items.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an order's lines never change after it is placed
          <li key={i}>
            <span className="kitchen-qty">{line.quantity}×</span>
            <span>
              <b>{line.name}</b>
              {[line.size, ...line.choices.map(c => `${c.name}: ${c.option}`)].filter(Boolean).map(part => (
                <span key={part}> · {part}</span>
              ))}
              {line.extras.length > 0 && (
                <span className="kitchen-extras"> + {line.extras.map(e => e.name).join(', ')}</span>
              )}
              {line.note && <span className="kitchen-note"> „{line.note}“</span>}
            </span>
          </li>
        ))}
      </ul>
      {order.allergies && (
        <p className="kitchen-allergy">
          {t('inbox.kitchen.allergies')}: {order.allergies}
        </p>
      )}
      {order.note && <p className="kitchen-note">{order.note}</p>}
      <footer>
        <span>
          {order.customer_name}
          {order.customer_phone ? ` · ${order.customer_phone}` : ''}
        </span>
        {order.address && <span>{order.address}</span>}
        {order.payment && <span>{t('inbox.kitchen.payment', { payment: order.payment })}</span>}
        <strong>{money(order.total_cents, currency)}</strong>
      </footer>
    </div>
  )
}

// --- Menu ------------------------------------------------------------------------------------------------------

function MenuEditor({
  canEdit,
  toast,
  currency,
}: {
  canEdit: boolean
  toast: (text: string) => void
  currency: string
}) {
  const t = useT()
  const assistants = useAssistants()
  const [assistantId, setAssistantId] = useState<string | undefined>(undefined)
  const assistant = assistants.find(a => a.id === assistantId) ?? assistants[0]
  const items = useRows('menu_items').filter(i => i.assistant_id === assistant?.id)
  const groups = menuGroups(items)
  const [editing, setEditing] = useState<MenuItem | 'new' | null>(null)
  const write = useWriteAction()
  const run = useRun()
  const remove = async (item: MenuItem) => {
    try {
      await write('menu.deleteItem', { itemId: item.id })
      toast(t('inbox.kitchen.menu.deleted', { name: item.name }))
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e))
    }
  }
  if (!assistant) return null
  return (
    <div className="kitchen-menu">
      <div className="kitchen-menu-head">
        <p>{t('inbox.kitchen.menu.intro', { assistant: assistant.name })}</p>
        {assistants.length > 1 && (
          <Select
            value={assistant.id}
            onChange={setAssistantId}
            options={assistants.map(a => ({ value: a.id, label: a.name }))}
            label={t('inbox.kitchen.menu.assistant')}
          />
        )}
        {canEdit && (
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>
            {t('inbox.kitchen.menu.add')}
          </Button>
        )}
      </div>
      {items.length === 0 && <Note>{t('inbox.kitchen.menu.empty')}</Note>}
      {groups.map(group => (
        <section key={group.category} className="kitchen-menu-group">
          {group.category && <h2>{group.category}</h2>}
          {group.items.map(item => (
            <div key={item.id} className={cx('kitchen-menu-item', !item.available && 'is-off')}>
              <div>
                <b>{item.name}</b>
                {!item.available && <Badge>{t('inbox.kitchen.menu.unavailable')}</Badge>}
                {item.description && <p>{item.description}</p>}
                <p className="kitchen-menu-meta">
                  {item.sizes.length
                    ? item.sizes.map(s => `${s.name} ${money(s.price_cents, currency)}`).join(' · ')
                    : money(fromPrice(item), currency)}
                  {item.choices.map(c => ` · ${c.name}: ${c.options.join(', ')}`).join('')}
                  {item.extras.length > 0 && ` · ${t('inbox.kitchen.menu.extrasCount', { count: item.extras.length })}`}
                </p>
              </div>
              {canEdit && (
                <div className="kitchen-menu-actions">
                  <Switch
                    on={item.available}
                    onChange={available => void run('menu.updateItem', { ...editable(item), available })}
                    label={t('inbox.kitchen.menu.available')}
                  />
                  <Button size="sm" icon="pencil" onClick={() => setEditing(item)}>
                    {t('inbox.kitchen.menu.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="trash"
                    onClick={() => void remove(item)}
                    title={t('inbox.kitchen.menu.delete')}
                  />
                </div>
              )}
            </div>
          ))}
        </section>
      ))}
      {editing && (
        <ItemDialog
          item={editing === 'new' ? null : editing}
          assistantId={assistant.id}
          nextPosition={items.length ? Math.max(...items.map(i => i.position)) + 1 : 0}
          lastCategory={items.at(-1)?.category ?? ''}
          onClose={() => setEditing(null)}
          toast={toast}
        />
      )}
    </div>
  )
}

/** The fields menu.updateItem takes, from a stored dish. */
const editable = (item: MenuItem) => ({
  itemId: item.id,
  category: item.category,
  name: item.name,
  description: item.description,
  price_cents: item.price_cents,
  sizes: item.sizes,
  choices: item.choices,
  extras: item.extras,
  allergens: item.allergens,
  available: item.available,
  position: item.position,
})

function ItemDialog({
  item,
  assistantId,
  nextPosition,
  lastCategory,
  onClose,
  toast,
}: {
  item: MenuItem | null
  assistantId: string
  nextPosition: number
  lastCategory: string
  onClose: () => void
  toast: (text: string) => void
}) {
  const t = useT()
  const write = useWriteAction()
  const run = useRun()
  const [form, setForm] = useState(() => ({
    category: item?.category ?? lastCategory,
    name: item?.name ?? '',
    description: item?.description ?? '',
    price: item && !item.sizes.length ? priceText(item.price_cents) : '',
    sizes: pricesText(item?.sizes ?? []),
    choices: choicesText(item?.choices ?? []),
    extras: pricesText(item?.extras ?? []),
    allergens: item?.allergens ?? '',
  }))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm(f => ({ ...f, [field]: e.target.value }))
  const sizes = parsePrices(form.sizes)
  const extras = parsePrices(form.extras)
  const choices = parseChoices(form.choices)
  const price = form.price.trim() ? parsePrice(form.price) : sizes.prices.length ? 0 : null
  async function save(e?: FormEvent) {
    e?.preventDefault()
    const bad = [...sizes.bad, ...extras.bad, ...choices.bad]
    if (!form.name.trim()) return setError(t('inbox.kitchen.menu.nameMissing'))
    if (price === null) return setError(t('inbox.kitchen.menu.priceMissing'))
    if (bad.length) return setError(t('inbox.kitchen.menu.badLines', { lines: bad.join(' | ') }))
    const fields = {
      category: form.category.trim(),
      name: form.name.trim(),
      description: form.description.trim(),
      price_cents: price,
      sizes: sizes.prices,
      choices: choices.choices,
      extras: extras.prices,
      allergens: form.allergens.trim(),
    }
    setSaving(true)
    try {
      if (item) void run('menu.updateItem', { ...editable(item), ...fields })
      else await write('menu.createItem', { assistantId, ...fields, available: true, position: nextPosition })
      toast(t('inbox.kitchen.menu.saved', { name: fields.name }))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog
      title={item ? t('inbox.kitchen.menu.editTitle') : t('inbox.kitchen.menu.addTitle')}
      onClose={onClose}
      onSubmit={save}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>{t('inbox.kitchen.menu.cancel')}</Button>
          <Button type="submit" variant="primary" busy={saving} shortcut={['⌘', 'S']}>
            {t('inbox.kitchen.menu.save')}
          </Button>
        </>
      }
    >
      <div className="kitchen-form">
        <FormField id="mi-name" label={t('inbox.kitchen.menu.name')}>
          <Input id="mi-name" value={form.name} onChange={set('name')} />
        </FormField>
        <FormField id="mi-category" label={t('inbox.kitchen.menu.category')}>
          <Input id="mi-category" value={form.category} onChange={set('category')} />
        </FormField>
        <FormField id="mi-description" label={t('inbox.kitchen.menu.description')}>
          <Input id="mi-description" value={form.description} onChange={set('description')} />
        </FormField>
        <FormField id="mi-price" label={t('inbox.kitchen.menu.price')} description={t('inbox.kitchen.menu.priceHint')}>
          <Input id="mi-price" inputMode="decimal" value={form.price} onChange={set('price')} />
        </FormField>
        <FormField id="mi-sizes" label={t('inbox.kitchen.menu.sizes')} description={t('inbox.kitchen.menu.sizesHint')}>
          <Textarea id="mi-sizes" rows={3} value={form.sizes} onChange={set('sizes')} />
        </FormField>
        <FormField
          id="mi-choices"
          label={t('inbox.kitchen.menu.choices')}
          description={t('inbox.kitchen.menu.choicesHint')}
        >
          <Textarea id="mi-choices" rows={2} value={form.choices} onChange={set('choices')} />
        </FormField>
        <FormField
          id="mi-extras"
          label={t('inbox.kitchen.menu.extras')}
          description={t('inbox.kitchen.menu.extrasHint')}
        >
          <Textarea id="mi-extras" rows={4} value={form.extras} onChange={set('extras')} />
        </FormField>
        <FormField
          id="mi-allergens"
          label={t('inbox.kitchen.menu.allergens')}
          description={t('inbox.kitchen.menu.allergensHint')}
        >
          <Input id="mi-allergens" value={form.allergens} onChange={set('allergens')} />
        </FormField>
        {error && <Note tone="danger">{error}</Note>}
      </div>
    </Dialog>
  )
}
