import { writeFile } from 'node:fs/promises'

// Keep the session cookie on the site origin. Express still handles every API route.
const api = process.env.API_ORIGIN?.trim()
if (!api || !URL.canParse(api) || !api.startsWith('https://') ||
  new URL(api).origin !== api.replace(/\/$/, '')) {
  throw new Error('Set API_ORIGIN to the public HTTPS origin of the Express service, e.g. https://api.example.com')
}
await writeFile('dist/client/_redirects', '/api/*  ' + new URL(api).origin + '/api/:splat  200\n')
