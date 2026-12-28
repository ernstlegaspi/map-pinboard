// Optional loopback-only development cluster. Never uses a system PostgreSQL service.
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import 'dotenv/config'
import pg from 'pg'

const root = resolve('.local')
const data = resolve(root, 'postgres')
const port = Number(process.env.PINBOARD_DB_PORT ?? 55458)
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Choose a PINBOARD_DB_PORT between 1024 and 65535.')
}
const urlPrefix = 'postgresql://pinboard:'
const run = (cmd, args) => {
  // A long-lived postgres child must not hold a redirected npm output pipe
  // open on Windows. The start command sends its log to .local/postgres.log.
  const starting = cmd === 'pg_ctl' && args.at(-1) === 'start'
  const result = spawnSync(cmd, args, {
    stdio: starting ? 'ignore' : ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(cmd + ' failed. Check the PostgreSQL binaries on your PATH and .local/postgres.log.')
}

if (process.argv[2] === 'stop') {
  if (existsSync(resolve(data, 'postmaster.pid'))) run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
  process.exit(0)
}

const secret = () => randomBytes(32).toString('hex')
if (!existsSync('.env') && !process.env.DATABASE_URL && !existsSync(data)) {
  const url = urlPrefix + secret() + '@127.0.0.1:' + port + '/pinboard'
  writeFileSync('.env', [
    'DATABASE_URL=' + url,
    'PINBOARD_DB_PORT=' + port,
    'SESSION_SECRET=' + secret(),
    'REVIEWER_EMAIL=reviewer@example.com',
    'REVIEWER_PASSWORD=' + randomBytes(12).toString('base64url'),
    'PORT=4310', '',
  ].join('\n'), { mode: 0o600, flag: 'wx' })
  process.env.DATABASE_URL = url
}
const url = process.env.DATABASE_URL ?? ''
if (!url.startsWith(urlPrefix) || !url.endsWith('@127.0.0.1:' + port + '/pinboard')) {
  throw new Error('An existing database configuration was found. Use npm run db:setup for that database.')
}
mkdirSync(root, { recursive: true })
if (!existsSync(resolve(data, 'PG_VERSION'))) {
  const pwfile = resolve(root, 'init-' + secret())
  writeFileSync(pwfile, new URL(url).password + '\n', { mode: 0o600, flag: 'wx' })
  try {
    run('initdb', ['-D', data, '-U', 'pinboard', '-A', 'scram-sha-256', '-E', 'UTF8',
      '--no-locale', '--pwfile=' + pwfile])
  } finally {
    unlinkSync(pwfile)
  }
}
if (!existsSync(resolve(data, 'postmaster.pid'))) {
  run('pg_ctl', ['-D', data, '-l', resolve(root, 'postgres.log'), '-o', '-h 127.0.0.1 -p ' + port, '-w', 'start'])
}
const admin = new pg.Client({ connectionString: url.replace(/\/pinboard$/, '/postgres') })
await admin.connect()
try {
  if (!(await admin.query("select 1 from pg_database where datname = 'pinboard'")).rowCount) {
    await admin.query('create database pinboard')
  }
} finally {
  await admin.end()
}
console.log('Local PostgreSQL is ready. Reviewer login is in the ignored .env file.')
