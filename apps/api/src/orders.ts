// Restaurant orders by phone (packages/actions/src/orders.ts): the menu an assistant takes orders from, and the
// orders it places for the kitchen display. Prices always come from the menu here, never from the model.
import {
  currencyOfCountry,
  type CallMenu,
  type OrderLineInput,
  type OrderPricedData,
  priceOrder,
} from '@linedesk/actions'
import { assistants, calls, menu_items, orders, type Tx } from '@linedesk/db'
import { and, asc, eq, gte, sql } from 'drizzle-orm'
import type { Actor } from './context.ts'
import { type Handler, Reject } from './handler-context.ts'
import { workspaceLocale } from './workspace-locale.ts'

/** An order is placed during the call, or right after it (the agent finishes the last tool as the line closes). */
const ORDER_AFTER_CALL_MS = 10 * 60_000

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`

function workspaceOf(actor: Actor): string {
  if (!actor.workspaceId) throw Reject.t('server.api.noWorkspace')
  return actor.workspaceId
}

/** The call the agent orders for: in the actor's workspace, live or just ended, with an assistant. */
async function orderingCall(tx: Tx, actor: Actor, callId: string, now: string) {
  const workspaceId = workspaceOf(actor)
  const [call] = await tx
    .select()
    .from(calls)
    .where(and(eq(calls.id, callId), eq(calls.workspace_id, workspaceId)))
  const recent =
    call &&
    (call.status === 'live' || (!!call.ended_at && Date.parse(now) - Date.parse(call.ended_at) < ORDER_AFTER_CALL_MS))
  if (!call || !recent) throw Reject.t('server.api.callNotFound')
  if (!call.assistant_id) throw Reject.t('server.api.orders.noAssistant')
  return { ...call, assistant_id: call.assistant_id }
}

async function menuOf(tx: Tx, workspaceId: string, assistantId: string) {
  return tx
    .select()
    .from(menu_items)
    .where(and(eq(menu_items.workspace_id, workspaceId), eq(menu_items.assistant_id, assistantId)))
    .orderBy(asc(menu_items.position), asc(menu_items.created_at))
}

async function currencyOf(tx: Tx, workspaceId: string): Promise<string> {
  const locale = await workspaceLocale(tx, workspaceId)
  return currencyOfCountry(locale.resolvedCountry) ?? 'USD'
}

/** The next order number of the workspace today (UTC day), under a lock so two calls never get the same one. */
async function nextOrderNumber(tx: Tx, workspaceId: string, now: string): Promise<number> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`orders:${workspaceId}`}))`)
  const dayStart = `${now.slice(0, 10)}T00:00:00.000Z`
  const [row] = await tx
    .select({ last: sql<number | null>`max(${orders.number})` })
    .from(orders)
    .where(and(eq(orders.workspace_id, workspaceId), gte(orders.created_at, dayStart)))
  return (row?.last ?? 0) + 1
}

const blankToNull = (s: string | null | undefined) => (s?.trim() ? s.trim() : null)

type MenuFields = Omit<
  typeof menu_items.$inferInsert,
  'id' | 'workspace_id' | 'assistant_id' | 'created_at' | 'version'
>
type PlaceInput = {
  callId: string
  items: OrderLineInput[]
  fulfillment: 'pickup' | 'delivery'
  customerName: string
  customerPhone?: string | null
  address?: string | null
  payment?: string | null
  allergies?: string | null
  note?: string | null
}

/** The menu for call.start: null when the assistant has no available dish (then the agent offers no order tools). */
export async function menuForCall(
  tx: Tx,
  workspaceId: string,
  assistantId: string | null | undefined,
): Promise<CallMenu | null> {
  if (!assistantId) return null
  const items = (await menuOf(tx, workspaceId, assistantId)).filter(m => m.available)
  if (!items.length) return null
  return {
    items: items.map(({ id, category, name, description, price_cents, sizes, choices, extras, allergens }) => ({
      id,
      category,
      name,
      description,
      price_cents,
      sizes,
      choices,
      extras,
      allergens,
    })),
    currency: await currencyOf(tx, workspaceId),
  }
}

export const orderHandlers: Record<string, Handler> = {
  'menu.createItem': async ({ tx, actor }, input: MenuFields & { assistantId: string }) => {
    const workspaceId = workspaceOf(actor)
    const { assistantId, ...fields } = input
    const [assistant] = await tx
      .select({ id: assistants.id })
      .from(assistants)
      .where(and(eq(assistants.id, assistantId), eq(assistants.workspace_id, workspaceId)))
    if (!assistant) throw Reject.t('server.api.assistantNotFound')
    const rows = await tx
      .insert(menu_items)
      .values({ id: newId('mi'), workspace_id: workspaceId, assistant_id: assistant.id, ...fields })
      .returning()
    return { rows: { menu_items: rows } }
  },

  'menu.deleteItem': async ({ tx, actor }, input: { itemId: string }) => {
    const workspaceId = workspaceOf(actor)
    const gone = await tx
      .delete(menu_items)
      .where(and(eq(menu_items.id, input.itemId), eq(menu_items.workspace_id, workspaceId)))
      .returning({ id: menu_items.id })
    if (!gone.length) throw Reject.t('server.api.orders.noSuchDish')
    return { rows: {}, deleted: { menu_items: gone.map(g => g.id) } }
  },

  'order.check': async ({ tx, actor, now }, input: { callId: string; items: OrderLineInput[] }) => {
    const call = await orderingCall(tx, actor, input.callId, now)
    const priced = priceOrder(await menuOf(tx, call.workspace_id, call.assistant_id), input.items)
    const data: OrderPricedData = priced.ok ? { ...priced, currency: await currencyOf(tx, call.workspace_id) } : priced
    return { rows: {}, data }
  },

  'order.place': async ({ tx, actor, now }, input: PlaceInput) => {
    const call = await orderingCall(tx, actor, input.callId, now)
    const priced = priceOrder(await menuOf(tx, call.workspace_id, call.assistant_id), input.items)
    if (!priced.ok) return { rows: {}, data: priced satisfies OrderPricedData }
    if (input.fulfillment === 'delivery' && !blankToNull(input.address))
      throw Reject.t('server.api.orders.addressMissing')
    const number = await nextOrderNumber(tx, call.workspace_id, now)
    const rows = await tx
      .insert(orders)
      .values({
        id: newId('ord'),
        workspace_id: call.workspace_id,
        assistant_id: call.assistant_id,
        call_id: call.id,
        number,
        fulfillment: input.fulfillment,
        customer_name: input.customerName.trim(),
        // The number the caller gave, else the one they call from.
        customer_phone: blankToNull(input.customerPhone) ?? (call.direction === 'in' ? call.from_number : null),
        address: input.fulfillment === 'delivery' ? blankToNull(input.address) : null,
        payment: blankToNull(input.payment),
        items: priced.lines,
        allergies: input.allergies?.trim() ?? '',
        note: input.note?.trim() ?? '',
        total_cents: priced.totalCents,
        created_at: now,
        updated_at: now,
      })
      .returning()
    const data: OrderPricedData = {
      ...priced,
      currency: await currencyOf(tx, call.workspace_id),
      number,
      orderId: rows[0]!.id,
    }
    return { rows: { orders: rows }, data }
  },
}
