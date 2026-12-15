import type { Order } from '@linedesk/db/types'
import { expect, test } from 'vitest'
import {
  boardColumns,
  newArrivals,
  nextStatus,
  parseChoices,
  parsePrice,
  parsePrices,
  pricesText,
} from './kitchenModel.ts'

const order = (id: string, status: Order['status'], created_at: string) => ({ id, status, created_at }) as Order

test('prices as the owner types them', () => {
  expect(parsePrice('8,90')).toBe(890)
  expect(parsePrice('8.9 €')).toBe(890)
  expect(parsePrice('12')).toBe(1200)
  expect(parsePrice('acht')).toBeNull()
  expect(parsePrices('Klein ; 8,90\nGroß;12.90\n\nohne Preis')).toEqual({
    prices: [
      { name: 'Klein', price_cents: 890 },
      { name: 'Groß', price_cents: 1290 },
    ],
    bad: ['ohne Preis'],
  })
  expect(pricesText([{ name: 'Klein', price_cents: 890 }])).toBe('Klein ; 8.90')
  expect(parseChoices('Füllung: Rind, Kartoffel\nKnoblauch:')).toEqual({
    choices: [{ name: 'Füllung', options: ['Rind', 'Kartoffel'] }],
    bad: ['Knoblauch:'],
  })
})

test('the board: oldest first per column, sounds only for new arrivals', () => {
  const orders = [
    order('b', 'new', '2026-12-15T12:05:00Z'),
    order('a', 'new', '2026-12-15T12:00:00Z'),
    order('c', 'done', '2026-12-15T11:00:00Z'),
  ]
  const columns = boardColumns(orders)
  expect(columns.new.map(o => o.id)).toEqual(['a', 'b'])
  expect(columns.done.map(o => o.id)).toEqual(['c'])
  expect(newArrivals(new Set(['a']), orders).map(o => o.id)).toEqual(['b'])
  expect([nextStatus('new'), nextStatus('preparing'), nextStatus('ready'), nextStatus('done')]).toEqual([
    'preparing',
    'ready',
    'done',
    null,
  ])
})
