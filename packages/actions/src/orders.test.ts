import { expect, test } from 'vitest'
import { actions, applyLocally, type LocalTables } from './index.ts'
import { orderPlace, orderSetStatus, priceOrder } from './orders.ts'

const classic = {
  id: 'mi_classic',
  name: 'Classic',
  price_cents: 0,
  sizes: [
    { name: 'Klein', price_cents: 890 },
    { name: 'Normal', price_cents: 1090 },
    { name: 'Groß', price_cents: 1290 },
  ],
  choices: [
    { name: 'Füllung', options: ['Rind', 'Kartoffel'] },
    { name: 'Knoblauch', options: ['mit', 'ohne'] },
  ],
  extras: [
    { name: 'Sucuk', price_cents: 290 },
    { name: 'Parmesan', price_cents: 120 },
  ],
  available: true,
}
const green = {
  id: 'mi_green',
  name: 'Green Power',
  price_cents: 0,
  sizes: [{ name: 'Normal', price_cents: 1190 }],
  choices: [{ name: 'Füllung', options: ['Kartoffel'] }],
  extras: [],
  available: true,
}
const drink = { id: 'mi_drink', name: 'Ayran', price_cents: 250, sizes: [], choices: [], extras: [], available: true }
const soldOut = { ...drink, id: 'mi_out', name: 'Baklava', available: false }
const menu = [classic, green, drink, soldOut]

test('prices sizes, choices and extras from the menu, whatever the model says', () => {
  const result = priceOrder(menu, [
    {
      item: 'classic',
      quantity: 2,
      size: 'groß',
      choices: { füllung: 'rind', Knoblauch: 'ohne' },
      extras: ['Sucuk', 'parmesan'],
      note: 'extra scharf',
    },
    { item: 'Green Power', size: 'Normal' },
    { item: 'Ayran', quantity: 3 },
  ])
  expect(result).toEqual({
    ok: true,
    totalCents: 2 * (1290 + 290 + 120) + 1190 + 3 * 250,
    lines: [
      {
        item_id: 'mi_classic',
        name: 'Classic',
        quantity: 2,
        size: 'Groß',
        choices: [
          { name: 'Füllung', option: 'Rind' },
          { name: 'Knoblauch', option: 'ohne' },
        ],
        extras: [
          { name: 'Sucuk', price_cents: 290 },
          { name: 'Parmesan', price_cents: 120 },
        ],
        unit_cents: 1700,
        note: 'extra scharf',
      },
      // A choice with one option is picked without asking.
      expect.objectContaining({ name: 'Green Power', choices: [{ name: 'Füllung', option: 'Kartoffel' }] }),
      expect.objectContaining({ name: 'Ayran', quantity: 3, size: null, unit_cents: 250 }),
    ],
  })
})

test('names every problem at once, with what the caller can pick', () => {
  const result = priceOrder(menu, [
    { item: 'Classic', choices: { Füllung: 'Hähnchen' }, extras: ['Trüffel'] },
    { item: 'Pizza' },
    { item: 'Baklava' },
  ])
  expect(result).toEqual({
    ok: false,
    problems: [
      { line: 1, item: 'Classic', code: 'size_needed', options: ['Klein', 'Normal', 'Groß'] },
      { line: 1, item: 'Classic', code: 'unknown_option', what: 'Füllung', options: ['Rind', 'Kartoffel'] },
      { line: 1, item: 'Classic', code: 'choice_needed', what: 'Knoblauch', options: ['mit', 'ohne'] },
      { line: 1, item: 'Classic', code: 'unknown_extra', what: 'Trüffel', options: ['Sucuk', 'Parmesan'] },
      { line: 2, item: 'Pizza', code: 'unknown_item' },
      { line: 3, item: 'Baklava', code: 'unavailable' },
    ],
  })
})

test('the agent places orders; members move them on the kitchen display, optimistically', () => {
  expect(actions.get('order.place')?.permission).toBe('agent')
  expect(actions.get('order.check')?.readOnly).toBe(true)
  expect(actions.get('menu.updateItem')?.permission).toBe('settings:write')
  expect(orderPlace.input.safeParse({ callId: 'c', items: [], fulfillment: 'pickup' }).success).toBe(false)
  expect(orderPlace.input.safeParse({ callId: 'c', items: [{ item: 'Ayran' }], fulfillment: 'drone' }).success).toBe(
    false,
  )
  const tables = { orders: new Map([['o1', { id: 'o1', status: 'new' }]]) } as unknown as LocalTables
  applyLocally(tables, orderSetStatus, { orderId: 'o1', status: 'ready' }, '2026-12-15T12:00:00.000Z')
  expect(tables.orders.get('o1')).toMatchObject({ status: 'ready', updated_at: '2026-12-15T12:00:00.000Z' })
})
