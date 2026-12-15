// The kitchen display and the menu editor without React: which orders show where, the next step of an order, and
// the menu's sizes, choices and extras as the owner types them (one per line).
import type { OrderStatus } from '@linedesk/actions'
import type { MenuChoice, MenuItem, MenuPrice, Order } from '@linedesk/db/types'

/** The columns of the kitchen display, in order: done and canceled orders leave the board. */
export const BOARD: readonly OrderStatus[] = ['new', 'preparing', 'ready']

/** The step that moves an order on (new → preparing → ready → done); none once it is done or canceled. */
export function nextStatus(status: OrderStatus): OrderStatus | null {
  if (status === 'new') return 'preparing'
  if (status === 'preparing') return 'ready'
  if (status === 'ready') return 'done'
  return null
}

/** The orders on the board, oldest first in each column (the kitchen works from the top). */
export function boardColumns(orders: readonly Order[]): Record<OrderStatus, Order[]> {
  const columns = { new: [], preparing: [], ready: [], done: [], canceled: [] } as Record<OrderStatus, Order[]>
  for (const order of orders) columns[order.status].push(order)
  for (const list of Object.values(columns)) list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  return columns
}

/** Orders that came in since the board last looked: the board plays a sound for them. */
export function newArrivals(seen: ReadonlySet<string>, orders: readonly Order[]): Order[] {
  return orders.filter(o => o.status === 'new' && !seen.has(o.id))
}

/** "8,90", "8.90", "8" or "8,9 €" in cents; null when it is no price. */
export function parsePrice(text: string): number | null {
  const cleaned = text.replace(/[^\d.,-]/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  return Math.round(Number(cleaned) * 100)
}

/** A price as the owner types it, in the menu editor: "8.90". */
export const priceText = (cents: number) => (cents / 100).toFixed(2)

/** Lines "Name ; Price" (sizes, extras) to prices; `bad`: the lines that have no price. */
export function parsePrices(text: string): { prices: MenuPrice[]; bad: string[] } {
  const prices: MenuPrice[] = []
  const bad: string[] = []
  for (const line of lines(text)) {
    const at = line.lastIndexOf(';')
    const name = at < 0 ? '' : line.slice(0, at).trim()
    const cents = at < 0 ? null : parsePrice(line.slice(at + 1))
    if (!name || cents === null) bad.push(line)
    else prices.push({ name, price_cents: cents })
  }
  return { prices, bad }
}

export const pricesText = (prices: readonly MenuPrice[]) =>
  prices.map(p => `${p.name} ; ${priceText(p.price_cents)}`).join('\n')

/** Lines "Name: option, option" to choices; `bad`: the lines without a name or an option. */
export function parseChoices(text: string): { choices: MenuChoice[]; bad: string[] } {
  const choices: MenuChoice[] = []
  const bad: string[] = []
  for (const line of lines(text)) {
    const at = line.indexOf(':')
    const name = at < 0 ? '' : line.slice(0, at).trim()
    const options =
      at < 0
        ? []
        : line
            .slice(at + 1)
            .split(',')
            .map(o => o.trim())
            .filter(Boolean)
    if (!name || !options.length) bad.push(line)
    else choices.push({ name, options })
  }
  return { choices, bad }
}

export const choicesText = (choices: readonly MenuChoice[]) =>
  choices.map(c => `${c.name}: ${c.options.join(', ')}`).join('\n')

const lines = (text: string) =>
  text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)

/** The menu by category, in the owner's order (position, then when added); dishes without one under ''. */
export function menuGroups(items: readonly MenuItem[]): { category: string; items: MenuItem[] }[] {
  const sorted = [...items].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))
  const groups: { category: string; items: MenuItem[] }[] = []
  for (const item of sorted) {
    const group = groups.find(g => g.category === item.category)
    if (group) group.items.push(item)
    else groups.push({ category: item.category, items: [item] })
  }
  return groups
}

/** The lowest price of a dish: its one price, or its cheapest size. */
export const fromPrice = (item: Pick<MenuItem, 'price_cents' | 'sizes'>) =>
  item.sizes.length ? Math.min(...item.sizes.map(s => s.price_cents)) : item.price_cents
