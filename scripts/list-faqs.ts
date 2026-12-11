import { config } from 'dotenv'

config({ path: '.env' })
config({ path: '.env.local', override: true })

// Read-only view of the FAQ content the kiosk can answer. Handy when the staff
// console is not reachable: it shows every row, published or draft, with the
// office it belongs to.

const { sql } = await import('../server/db/index.js')

const rows = (await sql`
  SELECT f.id, f.question, f.category, f.status, o.name AS office
  FROM faq_entries f
  LEFT JOIN offices o ON o.id = f.office_id
  ORDER BY f.status DESC, f.category, f.id
`) as Array<{
  id: number
  question: string
  category: string
  status: boolean
  office: string | null
}>

if (!rows.length) {
  console.log('No FAQ entries yet. Publish some from the staff console.')
  process.exit(0)
}

const published = rows.filter((row) => row.status).length

for (const row of rows) {
  console.log(
    `${row.status ? 'PUBLISHED' : 'draft    '}  #${row.id}  [${row.category}]  ${row.question}` +
      (row.office ? `  -> ${row.office}` : ''),
  )
}

console.log(`\n${published} published of ${rows.length} total. The kiosk can only answer published rows.`)
