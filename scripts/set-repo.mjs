import { readFileSync, writeFileSync } from 'node:fs'
const owner = process.argv[2]
if (!/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(owner ?? ''))
  throw Error('Usage: node scripts/set-repo.mjs <GitHub-owner>')
const manifest = new URL('../theme.json', import.meta.url),
  readme = new URL('../README.md', import.meta.url)
const theme = JSON.parse(readFileSync(manifest, 'utf8'))
const url = 'https://github.com/' + owner + '/monitor-theme-hello-world'
writeFileSync(readme, readFileSync(readme, 'utf8').replaceAll(theme.url, url))
writeFileSync(manifest, JSON.stringify({ ...theme, url }, null, 2) + '\n')
