// Bundles the desktop app's shell into out/app, which electron-builder packs (electron-builder.cjs). From a checkout,
// Electron runs electron/main.js as it is: its Node strips the types from src/*.ts. The installed app gets three
// bundled files instead, so it carries no node_modules or sources, and mcp.mjs runs on its own outside app.asar.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const out = path.join(root, 'out', 'app')
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })

const shared = {
  bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron'], logLevel: 'warning',
  // Bundled CommonJS packages (electron-updater, ajv) still call require, which an ES module doesn't have.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
}
await build({ ...shared, entryPoints: [path.join(root, 'electron', 'main.js')], outfile: path.join(out, 'main.js') })
// .mjs: AI apps run it from app.asar.unpacked, where no package.json says it is an ES module.
await build({ ...shared, entryPoints: [path.join(root, 'electron', 'mcp.js')], outfile: path.join(out, 'mcp.mjs') })
for (const file of ['preload.cjs', 'icon.png', 'icon.ico']) copyFileSync(path.join(root, 'electron', file), path.join(out, file))

// The app's own package.json: its name, version and entry point, and no dependencies for electron-builder to copy.
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const fields = ['name', 'productName', 'version', 'description', 'homepage', 'license', 'author', 'repository']
writeFileSync(path.join(out, 'package.json'), JSON.stringify({
  ...Object.fromEntries(fields.filter(field => pkg[field]).map(field => [field, pkg[field]])),
  type: 'module', main: 'main.js',
}, null, 2))
console.log(`Bundled the desktop app ${pkg.version} into ${path.relative(root, out)}`)
