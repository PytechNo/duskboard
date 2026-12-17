// The desktop app's installers: npm run dist. Only the shell is packed, bundled into out/app by electron/build.mjs;
// the board itself comes from the server. Signing comes from environment variables, so a build without them works
// but is unsigned, or ad hoc signed on macOS (see "Signing" in .github/workflows/release.yml).
// .cjs, not .js: npm runs scripts with cmd.exe on Windows, which looks for a command in the current folder first and
// counts .js as a program (PATHEXT). An electron-builder.js here was run by Windows Script Host in place of
// electron-builder, which then built nothing, said nothing and exited 0.
module.exports = {
  appId: 'io.github.pytechno.duskboard',
  productName: 'Duskboard',
  directories: { app: 'out/app', output: 'out/installers', buildResources: 'electron' },
  // The bundle has no dependencies to install or rebuild. Without this, finding none in out/app, electron-builder
  // would pack the repo's own node_modules instead.
  beforeBuild: async () => false,
  // AI apps run the MCP server with the app's own executable, which can't read inside app.asar from another program.
  asarUnpack: ['mcp.mjs'],
  // Installed apps look for updates at DUSKBOARD_UPDATE_URL (electron/updates.js): a public folder, such as
  // https://download.example.com/desktop, that holds each platform's installer and the latest*.yml naming it. The
  // address is fixed into every copy built, so choose one you'll keep. Built without it, the app doesn't update itself.
  // electron-builder only writes the files here: the release workflow uploads them.
  publish: process.env.DUSKBOARD_UPDATE_URL ? { provider: 'generic', url: process.env.DUSKBOARD_UPDATE_URL } : null,

  win: { target: 'nsis', icon: 'electron/icon.ico' },
  // One click, for this user only, with no administrator prompt: what updates install over silently.
  nsis: { oneClick: true, perMachine: false, artifactName: '${productName}-Setup-${version}.${ext}' },

  mac: {
    // Updates download the zip.
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }, { target: 'zip', arch: ['arm64', 'x64'] }],
    icon: 'electron/icon.icns',
    category: 'public.app-category.productivity',
    // Without a Developer ID certificate (CSC_LINK, or CSC_NAME for one in the keychain), sign ad hoc: electron-builder
    // otherwise skips signing, after renaming Electron and editing its Info.plist, and Gatekeeper finds the signature
    // broken. Ad hoc, the app is only unidentified, and opens once allowed in System Settings → Privacy & Security.
    // Hardened runtime is for notarizing, and with an ad hoc signature it would stop the app loading its own frameworks.
    ...(!process.env.CSC_LINK && !process.env.CSC_NAME && { identity: '-', hardenedRuntime: false }),
  },

  linux: { target: 'AppImage', icon: 'electron/icon.png', category: 'Office' },
  // No version in the name, so an update replaces the file where it is and AI apps keep finding it.
  appImage: { artifactName: '${productName}-${arch}.${ext}' },
}
