import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const dist = 'dist-demo'
await build({ base: './', build: { outDir: dist } })

const [assetHtml, hub, data] = await Promise.all([
  readFile(`${dist}/index.html`, 'utf8'),
  readFile('demo/mock-hub.js', 'utf8'),
  readFile('demo/fleet.json', 'utf8'),
])
const fleet = JSON.parse(data)
const appScript = /<script type="module"[^>]*src="(\.\/[^"<>]+)"[^>]*><\/script>/
const app = appScript.exec(assetHtml)?.[1]
if (!app) throw new Error('Demo build could not find the Vite entry script')

// Resolve the hosting base before exposing URLs to the browser's speculative preloader.
const boot = `
    <script>
      (() => {
        const path = location.pathname.replace(/\\/(?:index|404)\\.html$/, '/').replace(/\\/node\\/[^/]+\\/?$/, '/')
        const base = document.createElement('base')
        base.href = location.origin + (path.endsWith('/') ? path : path + '/')
        document.head.prepend(base)

        for (const link of document.querySelectorAll('link[data-demo-href]')) {
          link.href = link.dataset.demoHref
          link.rel = link.dataset.demoRel
        }
        const hub = document.createElement('script')
        hub.src = './mock-hub.js'
        hub.onload = () => {
          const start = () => {
            const app = document.createElement('script')
            app.type = 'module'
            app.src = ${JSON.stringify(app)}
            document.head.append(app)
          }
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
          else start()
        }
        document.head.append(hub)
      })()
    </script>`
const html = assetHtml.replace(appScript, '')
  .replace(/<link\b[^>]*\bhref="\.\/[^"<>]+"[^>]*>/g, (link) => link.replace(/ (href|rel)=/g, ' data-demo-$1='))
  .replace('</head>', `${boot}\n  </head>`)
await Promise.all([
  writeFile(`${dist}/mock-hub.js`, `{\nconst demoFleet = ${JSON.stringify(fleet)}\n${hub}\n}\n`),
  writeFile(`${dist}/index.html`, html),
  writeFile(`${dist}/404.html`, html),
  writeFile(`${dist}/.nojekyll`, ''),
  // Known detail URLs can load directly on static hosting with a successful response.
  ...fleet.map(async (_, index) => {
    const path = `${dist}/node/${index + 1}`
    await mkdir(path, { recursive: true })
    await writeFile(`${path}/index.html`, html)
  }),
])
