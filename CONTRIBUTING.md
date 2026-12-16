# Contributing

## Setup

```sh
npm install
```

Open the folder in VS Code and press **F5** to start an Extension Development Host. The
`npm: watch` task rebuilds on save.

## Checks

```sh
npm run check-types   # TypeScript
npm run lint          # ESLint (strict, type-checked)
npm run format:check  # Prettier
npm test              # unit tests, then integration tests in a VS Code instance
npm run test:unit     # unit tests only (after npm run compile-tests)
```

CI runs all of them on every pull request.

## Layout

| Path                    | Contents                                                                    |
| ----------------------- | --------------------------------------------------------------------------- |
| `src/waydroid/`         | Waydroid client (D-Bus via `busctl`, the `waydroid` CLI) and output parsers |
| `src/adb/`              | adb client, device-shell quoting, logcat parsing and streaming              |
| `src/controller.ts`     | Session and adb state, polling, starting and stopping sessions              |
| `src/commands/`         | Command handlers                                                            |
| `src/views/`            | Status bar and tree views                                                   |
| `src/debug/`            | The `waydroid` launch type                                                  |
| `src/test/unit/`        | Tests for modules that do not import `vscode`                               |
| `src/test/integration/` | Tests that run inside VS Code                                               |

Modules under `src/waydroid/` and `src/adb/` do not import `vscode`, so they can be unit-tested
with plain Mocha. Keep it that way.

## Releasing

1. Update `version` in `package.json` and move the changelog entries under a version heading.
2. Commit, then tag: `git tag v0.1.0 && git push --tags`.
3. The release workflow attaches the Linux `.vsix` packages to a GitHub release. It also publishes
   to the Visual Studio Marketplace and Open VSX when the `VSCE_PAT` and `OVSX_PAT` repository
   secrets are set; without them those steps are skipped.
