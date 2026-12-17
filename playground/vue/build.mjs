// Assembles a Vue 3 application that loads the global production build with a
// <script> tag and no bundler, the way a standalone page would.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const outDir = fileURLToPath(new URL('dist/', import.meta.url))

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir)
copyFileSync(require.resolve('vue/dist/vue.global.prod.js'), `${outDir}vue.global.prod.js`)
for (const file of ['index.html', 'app.js']) {
  copyFileSync(fileURLToPath(new URL(`src/${file}`, import.meta.url)), `${outDir}${file}`)
}
