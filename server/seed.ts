import 'dotenv/config'
import { z } from 'zod'
import { hash, argon2id } from 'argon2'
import { connectDatabase } from './db.js'

const account = z.object({
  DATABASE_URL: z.url(),
  REVIEWER_EMAIL: z.email().toLowerCase(),
  REVIEWER_PASSWORD: z.string().min(12).max(128),
}).safeParse(process.env)

if (!account.success) {
  throw new Error('Set DATABASE_URL, REVIEWER_EMAIL and a REVIEWER_PASSWORD of at least 12 characters.')
}
const { DATABASE_URL, REVIEWER_EMAIL: email, REVIEWER_PASSWORD } = account.data
const db = connectDatabase(DATABASE_URL)
try {
  const passwordHash = await hash(REVIEWER_PASSWORD, { type: argon2id })
  await db.prisma.user.upsert({
    where: { email },
    create: { email, passwordHash },
    update: { passwordHash },
  })
  console.log('Reviewer account ready. Existing pins were preserved.')
} finally {
  await db.close()
}
