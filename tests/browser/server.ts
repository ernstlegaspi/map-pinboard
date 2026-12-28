import { readConfig } from '../../server/config.js'
import { createApp } from '../../server/app.js'
import { connectDatabase } from '../../server/db.js'

const config = readConfig()
const db = connectDatabase(config.DATABASE_URL)
// Keep browser tests independent of the public geocoder and its rate limit.
const { app } = createApp(db, { ...config, NODE_ENV: 'test', APP_ORIGIN: undefined },
  async () => '100 Flinders Street, Melbourne, Victoria, Australia')
app.listen(4311, '127.0.0.1')
