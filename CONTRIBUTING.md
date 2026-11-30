# Contributing to Nuance Desk

Thank you for helping improve Nuance Desk. Bug reports, documentation updates, and focused code contributions are welcome. This is an independent community project, not an official Nuance Labs product.

## Get started

Use Windows 10/11 and Node.js 20 LTS or newer. From the project directory, install the locked dependencies and launch the app:

```powershell
npm ci
npm start
```

For code changes, first read [README.md](./README.md) and [DEVELOPER_GUIDE.md](./DEVELOPER_GUIDE.md), then inspect the relevant implementation. Keep changes focused and follow existing patterns.

## Check your changes

There is currently no automated test or lint script in `package.json`. Before opening a pull request:

1. Run `npm start` and manually check the affected behavior when practical.
2. For changes to packaging or the app build, run `npm run pack:dir` or `npm run dist` on Windows and check the output in `release/`.
3. Report which checks you ran and any checks you could not run. Do not claim a feature or integration works unless you verified it.

## Source code and compiled builds

Pull requests should contain the source changes needed to review and reproduce the work. Do not commit `node_modules/`, files from `release/`, installers, portable archives, or other generated build output. These files are ignored by Git.

To build locally:

```powershell
npm run pack:dir
npm run dist
```

`pack:dir` creates an unpacked Windows app; `dist` creates the Windows installer. Outputs go to `release/`. For a published release, maintainers push a version tag such as `v1.2.0`; GitHub Actions builds the installer, creates a portable ZIP and SHA-256 checksums, and attaches them to the GitHub Release. Keep compiled downloads on the Releases page rather than in source pull requests.

## Pull requests and issue reports

- Use a descriptive title and explain the problem or motivation.
- Summarize the change, user-visible effects, and any relevant limitations.
- Link related issues and include clear reproduction steps for bug fixes.
- Include screenshots only when they help explain a UI change; remove personal or sensitive information first.
- Keep each pull request focused. Update the developer guide or README when the change affects documented behavior, setup, security, or packaging.

## Security and privacy

- Never include API keys, session tokens, passwords, private user settings such as `settings.enc`, or personal screen captures in source, commits, issues, or pull requests.
- Do not add credentials to `.env.example`; it is documentation only.
- Keep the Nuance API key in the Electron main process and preserve the existing secure-storage boundary.
- Report suspected security vulnerabilities privately to the repository maintainer rather than filing a public issue with exploit details.

## Using ChatGPT and other AI tools

ChatGPT-assisted contributions are welcome. You can use ChatGPT or another AI assistant to understand the code, draft changes, or review a diff. The contributor remains responsible for the submitted work: review the generated changes, verify technical claims against the implementation and current official documentation, and run the relevant checks. Do not provide AI tools with API keys, session tokens, private settings, personal screen captures, or other confidential data. Mention AI assistance in the pull request when it materially contributed, especially if reviewers would benefit from knowing what was generated or independently verified.

## License

By submitting a contribution, you agree that it may be distributed under this repository's [MIT License](./LICENSE).
