import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SESSION_SECRET: z.string().min(32),
  PORT: z.coerce.number().int().min(1).max(65535).default(4310),
  APP_ORIGIN: z.url().optional().transform(value => value && new URL(value).origin),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  NOMINATIM_URL: z.url().default('https://nominatim.openstreetmap.org/reverse'),
  GEOCODER_AGENT: z.string().min(8).default('MapPinboard/1.0 (https://github.com/ernstlegaspi/map-pinboard)'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
})

export function readConfig(env = process.env) {
  const result = schema.safeParse(env)
  if (!result.success) {
    throw new Error('Check environment settings: ' + result.error.issues.map(i => i.path.join('.')).join(', '))
  }
  return result.data
}

export type Config = ReturnType<typeof readConfig>
