// Restaurant orders by phone: each assistant can have a menu (menu_items); on a call the assistant takes an order
// from it, the server works out every price from the menu (never from the model), and the order shows on the kitchen
// display (orders), where the kitchen moves it on (order.setStatus).
import type { MenuChoice, MenuItem, MenuPrice, OrderLine } from '@linedesk/db/types'
import { z } from 'zod'
import { defineAction } from './define.ts'

export const MENU_ITEMS_MAX = 300
export const MENU_NAME_MAX = 80
export const MENU_TEXT_MAX = 500
export const MENU_OPTIONS_MAX = 20
/** Highest price of one dish, size or extra: 1,000.00 in the menu's currency. */
export const PRICE_MAX_CENTS = 100_000
export const ORDER_LINES_MAX = 30
export const ORDER_QUANTITY_MAX = 50
export const ORDER_TEXT_MAX = 300

export const orderStatuses = ['new', 'preparing', 'ready', 'done', 'canceled'] as const
export type OrderStatus = (typeof orderStatuses)[number]
export const fulfillments = ['pickup', 'delivery'] as const
export type Fulfillment = (typeof fulfillments)[number]

const name = z.string().trim().min(1).max(MENU_NAME_MAX)
const cents = z.number().int().min(0).max(PRICE_MAX_CENTS)
const price = z.object({ name, price_cents: cents })
const choice = z.object({ name, options: z.array(name).min(1).max(MENU_OPTIONS_MAX) })

/** The fields of a dish the owner edits. */
const menuFields = {
  category: z.string().trim().max(MENU_NAME_MAX).default(''),
  name,
  description: z.string().trim().max(MENU_TEXT_MAX).default(''),
  price_cents: cents.default(0),
  sizes: z.array(price).max(MENU_OPTIONS_MAX).default([]),
  choices: z.array(choice).max(MENU_OPTIONS_MAX).default([]),
  extras: z
    .array(price)
    .max(MENU_OPTIONS_MAX * 2)
    .default([]),
  allergens: z.string().trim().max(MENU_TEXT_MAX).default(''),
  available: z.boolean().default(true),
  position: z.number().int().min(0).max(10_000).default(0),
}

export const menuCreateItem = defineAction({
  name: 'menu.createItem',
  // i18n-ignore: API docs, not shown in the app
  description: "Add a dish to an assistant's menu: the menu the assistant takes phone orders from.",
  input: z.object({ assistantId: z.string().min(1), ...menuFields }),
  permission: 'settings:write',
})

export const menuUpdateItem = defineAction({
  name: 'menu.updateItem',
  // i18n-ignore: API docs, not shown in the app
  description: 'Change a dish on the menu (name, prices, sizes, choices, extras, allergens, available or not).',
  input: z.object({ itemId: z.string().min(1), ...menuFields }),
  permission: 'settings:write',
  patch: {
    table: 'menu_items',
    id: i => i.itemId,
    set: ({ itemId: _, ...fields }) => fields,
  },
})

export const menuDeleteItem = defineAction({
  name: 'menu.deleteItem',
  // i18n-ignore: API docs, not shown in the app
  description: 'Remove a dish from the menu.',
  input: z.object({ itemId: z.string().min(1) }),
  permission: 'settings:write',
  destructive: true,
})

/** The menu a call's assistant takes orders from (available dishes only), sent to the agent with call.start. */
export type CallMenu = {
  items: Pick<
    MenuItem,
    'id' | 'category' | 'name' | 'description' | 'price_cents' | 'sizes' | 'choices' | 'extras' | 'allergens'
  >[]
  /** ISO 4217 code the prices are in. */
  currency: string
}

/** One dish as the assistant passes it: the dish's name as on the menu and what the caller picked. */
export const orderLineInput = z.object({
  item: z
    .string()
    .trim()
    .min(1)
    .max(MENU_NAME_MAX * 2),
  quantity: z.number().int().min(1).max(ORDER_QUANTITY_MAX).default(1),
  size: z.string().trim().max(MENU_NAME_MAX).nullish(),
  /** Choice name → option picked ("Filling" → "Beef"). */
  choices: z.record(z.string().max(MENU_NAME_MAX), z.string().max(MENU_NAME_MAX)).nullish(),
  extras: z.array(z.string().trim().max(MENU_NAME_MAX)).max(MENU_OPTIONS_MAX).nullish(),
  note: z.string().trim().max(ORDER_TEXT_MAX).nullish(),
})
export type OrderLineInput = z.input<typeof orderLineInput>

export const orderCheck = defineAction({
  name: 'order.check',
  // i18n-ignore: API docs for the voice agent, not shown in the app
  description:
    'Check an order against the menu before it is placed: every dish, size, choice and extra must be on the menu. Returns the priced lines and the total, or what is missing or unknown. Changes nothing.',
  input: z.object({ callId: z.string().min(1), items: z.array(orderLineInput).min(1).max(ORDER_LINES_MAX) }),
  permission: 'agent',
  readOnly: true,
  logged: 'ids',
})

export const orderPlace = defineAction({
  name: 'order.place',
  // i18n-ignore: API docs for the voice agent, not shown in the app
  description:
    'Place the order the caller confirmed: it is priced from the menu and shows on the kitchen display at once. Only for the voice agent of that call.',
  input: z.object({
    callId: z.string().min(1),
    items: z.array(orderLineInput).min(1).max(ORDER_LINES_MAX),
    fulfillment: z.enum(fulfillments),
    customerName: z.string().trim().max(MENU_NAME_MAX).default(''),
    customerPhone: z.string().trim().max(40).nullish(),
    address: z.string().trim().max(ORDER_TEXT_MAX).nullish(),
    payment: z.string().trim().max(MENU_NAME_MAX).nullish(),
    allergies: z.string().trim().max(ORDER_TEXT_MAX).nullish(),
    note: z.string().trim().max(ORDER_TEXT_MAX).nullish(),
  }),
  permission: 'agent',
  logged: 'ids',
})

/** `data` of order.check and order.place. */
export type OrderPricedData =
  | { ok: true; lines: OrderLine[]; totalCents: number; currency: string; number?: number; orderId?: string }
  | { ok: false; problems: OrderProblem[] }

export const orderSetStatus = defineAction({
  name: 'order.setStatus',
  // i18n-ignore: API docs, not shown in the app
  description: 'Move an order on the kitchen display: new, preparing, ready, done or canceled.',
  input: z.object({ orderId: z.string().min(1), status: z.enum(orderStatuses) }),
  permission: 'call:write',
  patch: {
    table: 'orders',
    id: i => i.orderId,
    set: (i, now) => ({ status: i.status, updated_at: now }),
  },
})

// --- Pricing: the same on the server and in tests; the model never adds up prices itself ------------------------

/**
 * What is wrong with one line of an order: the dish is not on the menu or not available now, a size or choice is
 * missing or not one the dish has, an extra is not offered for it. `options`: what the caller can pick instead.
 */
export type OrderProblem = {
  line: number
  item: string
  code:
    | 'unknown_item'
    | 'unavailable'
    | 'size_needed'
    | 'unknown_size'
    | 'choice_needed'
    | 'unknown_option'
    | 'unknown_extra'
  /** The size, choice or extra the problem is about. */
  what?: string
  options?: string[]
}

type PricedItem = Pick<MenuItem, 'id' | 'name' | 'price_cents' | 'sizes' | 'choices' | 'extras' | 'available'>

/** Names compared as people say them: case, accents and spacing do not matter ("Trüffel dream" is "Trüffel Dream"). */
export const sameName = (a: string, b: string) => fold(a) === fold(b)
const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const findNamed = <T extends { name: string }>(list: readonly T[], wanted: string): T | undefined =>
  list.find(x => sameName(x.name, wanted))

/** Prices an order from the menu: every line priced, or every problem found (all at once, so one question covers them). */
export function priceOrder(
  menu: readonly PricedItem[],
  lines: readonly OrderLineInput[],
): { ok: true; lines: OrderLine[]; totalCents: number } | { ok: false; problems: OrderProblem[] } {
  const problems: OrderProblem[] = []
  const priced: OrderLine[] = []
  lines.forEach((line, index) => {
    const at = { line: index + 1, item: line.item }
    const item = menu.find(m => m.id === line.item) ?? findNamed(menu, line.item)
    if (!item) return void problems.push({ ...at, code: 'unknown_item' })
    if (!item.available) return void problems.push({ ...at, code: 'unavailable' })
    let unit = item.price_cents
    let size: string | null = null
    if (item.sizes.length) {
      const sizeNames = item.sizes.map(s => s.name)
      const picked = line.size ? findNamed(item.sizes, line.size) : undefined
      if (!line.size) problems.push({ ...at, code: 'size_needed', options: sizeNames })
      else if (!picked) problems.push({ ...at, code: 'unknown_size', what: line.size, options: sizeNames })
      else {
        unit = picked.price_cents
        size = picked.name
      }
    }
    const choices = pickChoices(item.choices, line.choices ?? {}, at, problems)
    const extras: MenuPrice[] = []
    for (const wanted of line.extras ?? []) {
      if (!wanted) continue
      const extra = findNamed(item.extras, wanted)
      if (!extra) problems.push({ ...at, code: 'unknown_extra', what: wanted, options: item.extras.map(e => e.name) })
      else extras.push({ name: extra.name, price_cents: extra.price_cents })
    }
    unit += extras.reduce((sum, e) => sum + e.price_cents, 0)
    priced.push({
      item_id: item.id,
      name: item.name,
      quantity: line.quantity ?? 1,
      size,
      choices,
      extras,
      unit_cents: unit,
      note: line.note?.trim() ?? '',
    })
  })
  if (problems.length) return { ok: false, problems }
  return { ok: true, lines: priced, totalCents: priced.reduce((sum, l) => sum + l.unit_cents * l.quantity, 0) }
}

function pickChoices(
  choices: readonly MenuChoice[],
  given: Record<string, string>,
  at: { line: number; item: string },
  problems: OrderProblem[],
): { name: string; option: string }[] {
  const picked: { name: string; option: string }[] = []
  for (const choice of choices) {
    // Only one option: nothing to ask (a vegan dish that comes with one filling).
    if (choice.options.length === 1) {
      picked.push({ name: choice.name, option: choice.options[0]! })
      continue
    }
    const key = Object.keys(given).find(k => sameName(k, choice.name))
    const value = key ? given[key] : undefined
    if (!value) {
      problems.push({ ...at, code: 'choice_needed', what: choice.name, options: choice.options })
      continue
    }
    const option = choice.options.find(o => sameName(o, value))
    if (!option) problems.push({ ...at, code: 'unknown_option', what: choice.name, options: choice.options })
    else picked.push({ name: choice.name, option })
  }
  return picked
}
