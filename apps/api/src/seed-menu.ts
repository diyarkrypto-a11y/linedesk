// Loads a menu from a JSON file into an assistant (dev and pilots): `pnpm --filter @linedesk/api seed:menu -- <file>
// [--user <email>]`. The file is an array of dishes as menu.createItem takes them (category, name, description,
// price_cents, sizes, choices, extras, allergens). Replaces the assistant's menu. Without --user: the demo workspace.
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { menuCreateItem } from '@linedesk/actions'
import { assistants, member, menu_items, user } from '@linedesk/db'
import { asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, pool } from './db.ts'

const { values, positionals } = parseArgs({ options: { user: { type: 'string' } }, allowPositionals: true })
const file = positionals[0]
if (!file) throw new Error('usage: seed:menu -- <menu.json> [--user <email>]')
const email = values.user ?? 'mike@brightwater.example'
const dishes = z.array(menuCreateItem.input.omit({ assistantId: true })).parse(JSON.parse(readFileSync(file, 'utf8')))

const [owner] = await db
  .select({ workspaceId: member.organizationId })
  .from(member)
  .innerJoin(user, eq(user.id, member.userId))
  .where(eq(user.email, email))
// i18n-ignore: output of a developer script in the terminal, not shown in the app
if (!owner) throw new Error(`no workspace for ${email}`)
const [assistant] = await db
  .select({ id: assistants.id, name: assistants.name })
  .from(assistants)
  .where(eq(assistants.workspace_id, owner.workspaceId))
  .orderBy(asc(assistants.created_at))
// i18n-ignore: output of a developer script in the terminal, not shown in the app
if (!assistant) throw new Error(`no assistant in the workspace of ${email}`)

await db.transaction(async tx => {
  await tx.delete(menu_items).where(eq(menu_items.assistant_id, assistant.id))
  await tx.insert(menu_items).values(
    dishes.map((dish, i) => ({
      ...dish,
      position: i,
      id: `mi_${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}`,
      workspace_id: owner.workspaceId,
      assistant_id: assistant.id,
    })),
  )
})
console.log(`${dishes.length} dishes on the menu of ${assistant.name} (${email})`)
await pool.end()
