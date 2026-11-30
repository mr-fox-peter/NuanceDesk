# Nuance Desk

A Windows desktop companion for Nuance Live. It includes editable Sam/Sonia/Mira persona prompts, encrypted local API-key storage, live voice conversations, a transcript, and optional desktop/window capture.

Nuance Desk is an independent community project and is not affiliated with Nuance Labs.

## Download the app

Go to [Releases](../../releases/latest) and download **Nuance Desk Setup** for the Windows installer. Each release also includes a portable application archive when available. The `Source code` downloads on the same release page are the corresponding source snapshot.

The installer is currently unsigned. Windows SmartScreen may show an unknown-publisher warning, and antivirus vendors make their own reputation-based decisions. The project does not use obfuscation or bundling intended to hide its behavior. A trusted code-signing certificate is required to sign Windows builds and may reduce warnings, but cannot guarantee that every security product will accept a download.

## Build from source

Requirements: Windows 10/11 and Node.js 20 LTS or newer.

```powershell
npm install
npm start
```

To create a local installer:

```powershell
npm run dist
```

The installer is written to `release/`. To publish downloadable builds, push a version tag such as `v1.0.1`; the GitHub Actions release workflow builds the Windows installer and portable archive and attaches them to a GitHub Release. The repository itself contains source code, not generated binaries or `node_modules`.

## Configure Nuance

Open **Settings** in the app and paste your Nuance API key (starts with `nk_`). Electron's main process encrypts it with `safeStorage` and stores it in the current Windows user profile. Never put a real key in `.env`, `.env.example`, source code, an issue, or a screenshot. `.env.example` is documentation only and is not loaded by the app.

## Security and compatibility

- The local Express server listens on `127.0.0.1` using a random port.
- The API key is not exposed to renderer code; short-lived session tokens are used for conversations.
- Screen sharing is an experimental compatibility path: Nuance's public interface documentation does not define a dedicated screen-share source. Audio conversation remains available if a deployment does not consume the video track.
- Nuance preview APIs and event formats can change. Review the [developer guide](./DEVELOPER_GUIDE.md) before modifying the integration.

## Contributing

Contributions and forks are welcome under the MIT License. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the lightweight contribution process. Do not submit API keys, session tokens, encrypted user settings, or personal screen captures.

## License

This project is licensed under the [MIT License](./LICENSE). The app also depends on third-party software; see the notices bundled in the Windows build for their licenses.

Developed by **MR FOX**.
