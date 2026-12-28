import { readConfig } from './config.js'
import { connectDatabase } from './db.js'
import { createApp } from './app.js'

const config = readConfig()
const db = connectDatabase(config.DATABASE_URL)
await db.prisma.$connect()
const { app, close } = createApp(db, config)
const host = config.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'
const server = app.listen(config.PORT, host, () => {
  console.log('Map Pinboard listening on http://' + host + ':' + config.PORT)
})

function shutdown() {
  server.close(async () => {
    close()
    await db.close()
  })
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
