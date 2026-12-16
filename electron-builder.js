// The desktop app's installers: npm run dist. Only the shell is packed, bundled into out/app by electron/build.mjs;
// the board itself comes from the server. Signing comes from environment variables, so a build without them works
// but is unsigned (see "Signing" in .github/workflows/release.yml).
export default {
  appId: 'io.github.pytechno.duskboard',
  productName: 'Duskboard',
  directories: { app: 'out/app', output: 'out/installers', buildResources: 'electron' },
  // The bundle has no dependencies to install or rebuild. Without this, finding none in out/app, electron-builder
  // would pack the repo's own node_modules instead.
  beforeBuild: async () => false,
  // AI apps run the MCP server with the app's own executable, which can't read inside app.asar from another program.
  asarUnpack: ['mcp.mjs'],
  // Installed apps look for updates in this repo's GitHub releases (electron/updates.js). The release workflow uploads
  // each platform to a draft and publishes it once they are all there.
  publish: { provider: 'github', owner: 'PytechNo', repo: 'duskboard', releaseType: 'draft' },

  win: { target: 'nsis', icon: 'electron/icon.ico' },
  // One click, for this user only, with no administrator prompt: what updates install over silently.
  nsis: { oneClick: true, perMachine: false, artifactName: '${productName}-Setup-${version}.${ext}' },

  mac: {
    // Updates download the zip.
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }, { target: 'zip', arch: ['arm64', 'x64'] }],
    icon: 'electron/icon.icns',
    category: 'public.app-category.productivity',
  },

  linux: { target: 'AppImage', icon: 'electron/icon.png', category: 'Office' },
  // No version in the name, so an update replaces the file where it is and AI apps keep finding it.
  appImage: { artifactName: '${productName}-${arch}.${ext}' },
}
