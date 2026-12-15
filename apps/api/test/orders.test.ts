// Restaurant orders by phone: the owner's menu, the agent's check and order (priced on the server), the kitchen's
// status changes, and that none of it reaches another workspace.
import { menu_items, orders } from '@linedesk/db'
import { eq } from 'drizzle-orm'
import { beforeAll, expect, test } from 'vitest'
import { db } from '../src/db.ts'
import { act, addMember, agent, createWorkspace, randomNumber, type Workspace } from './helpers.ts'

let ws: Workspace
let other: Workspace
const classic = {
  category: 'Manti',
  name: 'Classic',
  description: 'Joghurt, Paprika-Butter, Minze',
  sizes: [
    { name: 'Klein', price_cents: 890 },
    { name: 'Groß', price_cents: 1290 },
  ],
  choices: [{ name: 'Füllung', options: ['Rind', 'Kartoffel'] }],
  extras: [{ name: 'Sucuk', price_cents: 290 }],
}

beforeAll(async () => {
  ws = await createWorkspace('Manti Test')
  other = await createWorkspace('Other Business')
  const created = await act(ws.owner, 'menu.createItem', { assistantId: ws.assistant.id, ...classic })
  expect(created.status).toBe(200)
  await act(ws.owner, 'menu.createItem', { assistantId: ws.assistant.id, name: 'Ayran', price_cents: 250, position: 1 })
})

async function startCall(workspace: Workspace) {
  const { body } = await act(agent(), 'call.start', { from: randomNumber(), to: workspace.number })
  return body
}

test('call.start hands the agent the menu; none without one', async () => {
  const started = await startCall(ws)
  expect(started.data.menu.items.map((i: { name: string }) => i.name)).toEqual(['Classic', 'Ayran'])
  expect(started.data.menu.items[0]).toMatchObject({ sizes: classic.sizes, choices: classic.choices })
  expect((await startCall(other)).data.menu).toBeNull()
})

test('the agent checks and places an order; prices come from the menu', async () => {
  const { data } = await startCall(ws)
  const items = [
    { item: 'classic', quantity: 2, size: 'Groß', choices: { Füllung: 'Rind' }, extras: ['Sucuk'] },
    { item: 'Ayran' },
  ]
  const missing = await act(agent(ws.id), 'order.check', { callId: data.callId, items: [{ item: 'Classic' }] })
  expect(missing.body.data).toMatchObject({
    ok: false,
    problems: [{ code: 'size_needed' }, { code: 'choice_needed', what: 'Füllung' }],
  })
  const checked = await act(agent(ws.id), 'order.check', { callId: data.callId, items })
  expect(checked.body.data).toMatchObject({ ok: true, totalCents: 2 * 1580 + 250 })
  expect(checked.body.rows).toEqual({})

  const delivery = await act(agent(ws.id), 'order.place', { callId: data.callId, items, fulfillment: 'delivery' })
  expect(delivery.status).toBe(409)
  const placed = await act(agent(ws.id), 'order.place', {
    callId: data.callId,
    items,
    fulfillment: 'pickup',
    customerName: 'Ayşe',
    allergies: 'Nüsse',
  })
  expect(placed.status).toBe(200)
  expect(placed.body.data).toMatchObject({ ok: true, number: 1, totalCents: 3410 })
  expect(placed.body.rows.orders).toMatchObject([
    { status: 'new', customer_name: 'Ayşe', allergies: 'Nüsse', total_cents: 3410, call_id: data.callId },
  ])
  const second = await act(agent(ws.id), 'order.place', { callId: data.callId, items, fulfillment: 'pickup' })
  expect(second.body.data.number).toBe(2)
})

test('the kitchen moves an order on; members can, another workspace cannot', async () => {
  const [order] = await db.select().from(orders).where(eq(orders.workspace_id, ws.id))
  const member = await addMember(ws.id, 'member')
  const moved = await act(member, 'order.setStatus', { orderId: order!.id, status: 'preparing' })
  expect(moved.body.rows.orders).toMatchObject([{ status: 'preparing' }])
  await act(other.owner, 'order.setStatus', { orderId: order!.id, status: 'canceled' })
  const [after] = await db.select().from(orders).where(eq(orders.id, order!.id))
  expect(after!.status).toBe('preparing')
})

test('only owners and admins change the menu, only in their workspace', async () => {
  const [item] = await db.select().from(menu_items).where(eq(menu_items.workspace_id, ws.id))
  const member = await addMember(ws.id, 'member')
  expect((await act(member, 'menu.deleteItem', { itemId: item!.id })).status).toBe(403)
  expect((await act(other.owner, 'menu.deleteItem', { itemId: item!.id })).status).toBe(409)
  expect((await act(other.owner, 'menu.createItem', { assistantId: ws.assistant.id, name: 'X' })).status).toBe(409)
  const removed = await act(ws.owner, 'menu.deleteItem', { itemId: item!.id })
  expect(removed.body.deleted).toEqual({ menu_items: [item!.id] })
})
