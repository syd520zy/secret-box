import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
const collection = JSON.parse(
  readFileSync(
    new URL('../node_modules/@phosphor-icons/web/src/regular/selection.json', import.meta.url),
    'utf8',
  ),
)
const names = {
  insurance: 'shield-plus',
  account: 'key',
  document: 'identification-card',
  card: 'credit-card',
  anniversary: 'calendar-heart',
  contract: 'file-text',
  note: 'note-pencil',
  matter: 'squares-four',
  phone: 'sim-card',
  exchange: 'currency-btc',
  address: 'map-pin',
  wallet: 'wallet',
  vps: 'hard-drives',
}
const icons = Object.fromEntries(
  Object.entries(names).map(([k, v]) => [
    k,
    collection.icons.find((i) => i.properties.name === v).icon.paths.join(' '),
  ]),
)
export default defineConfig({
  define: { __ICONS__: JSON.stringify(icons) },
  root: 'offline',
  base: './',
  plugins: [vue()],
  build: { outDir: '../dist/offline', emptyOutDir: true, target: 'es2020' },
})
