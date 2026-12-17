// Assembles a Vue 3 application that loads the global production build with a
// <script> tag and no bundler, the way a standalone page would. With --dev it
// loads the global development build instead (a fixture variant).
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const dev = process.argv.includes('--dev')
const vueFile = dev ? 'vue.global.js' : 'vue.global.prod.js'
const outDir = fileURLToPath(new URL(dev ? 'dist-dev/' : 'dist/', import.meta.url))
const source = (file) => fileURLToPath(new URL(`src/${file}`, import.meta.url))

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir)
copyFileSync(require.resolve(`vue/dist/${vueFile}`), `${outDir}${vueFile}`)
copyFileSync(source('app.js'), `${outDir}app.js`)
// The page references the production build; the variant only swaps the file name.
const html = readFileSync(source('index.html'), 'utf8')
writeFileSync(`${outDir}index.html`, html.replace('vue.global.prod.js', vueFile))
