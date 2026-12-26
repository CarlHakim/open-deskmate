# Contributing to OpenDeskMate

OpenDeskMate is a Windows desktop assistant. A useful contribution might be a reproducible bug report, a clearer setup guide, an accessibility fix or a regression test. You can also propose translations, designs and connector improvements. Aim to keep users in control of their data, permissions and model costs.

## Choose a starting point

- **New here?** Browse [good first issues](https://github.com/CarlHakim/open-deskmate/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) or [help wanted](https://github.com/CarlHakim/open-deskmate/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22). Check for an existing pull request before starting.
- **Questions and early ideas** belong in [Discussions](https://github.com/CarlHakim/open-deskmate/discussions). Discuss large changes, new permissions and breaking changes before investing in an implementation.
- **Bugs and concrete proposals** belong in [Issues](https://github.com/CarlHakim/open-deskmate/issues/new/choose). Include the version, Windows build, installation type, minimal reproduction and expected and actual results. For a feature, describe the user, workflow, alternatives and a way to verify success.
- **Security concerns** go through [private reporting](./SECURITY.md). Remove keys, conversation content, account details and private paths from examples, logs and images.
- Follow the [code of conduct](./CODE_OF_CONDUCT.md). For contribution questions you can also email [opendeskmate@renewai.nl](mailto:opendeskmate@renewai.nl).

Small corrections can go straight to a pull request. You can edit Markdown in GitHub without installing the desktop app.

## Prepare a branch

[Fork the repository](https://github.com/CarlHakim/open-deskmate/fork). In PowerShell, replace YOUR-USERNAME with your GitHub username.

```powershell
git clone https://github.com/YOUR-USERNAME/open-deskmate.git
Set-Location open-deskmate
git remote add upstream https://github.com/CarlHakim/open-deskmate.git
git fetch upstream
git switch -c fix/describe-the-change upstream/main
```

For later contributions, fetch upstream again and start a fresh branch with a different name. Push explicitly to your fork.

## Run the desktop app

Use Windows x64, Git, Node.js matching [`.node-version`](./.node-version) (currently 22.23.5) and pnpm 9.15.0. Install Visual Studio 2022 Build Tools with **Desktop development with C++** and the Windows SDK. If you see MSB8040, install the Spectre-mitigated libraries for your MSVC toolset.

From the repository root, confirm the versions and install dependencies.

```powershell
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm dev
```

Close the development app before running Electron tests. For a native module version mismatch, try `pnpm -F @accomplish/desktop exec electron-rebuild`. Use a disposable workspace and test accounts when trying real integrations. Live model calls can incur charges. Avoid `dev:clean` on a profile you want to keep.

### Windows integration test dependencies

Windows postinstall normally skips individual tool dependencies. To match CI, install these before the integration suite.

```powershell
foreach ($tool in 'ask-user-question','memory-tools','node-tools','tool-discovery','build-runtime-tools') {
    npm ci --prefix "apps/desktop/skills/$tool" --omit=dev
    if ($LASTEXITCODE -ne 0) { throw "Install failed for $tool" }
}
```

## Find the right code

| Location | Responsibility |
| --- | --- |
| `apps/desktop/src/main` | Electron lifecycle, OpenCode, permissions, storage and IPC handlers |
| `apps/desktop/src/preload` | Typed bridge between the renderer and main process |
| `apps/desktop/src/renderer` | React views, components and Zustand stores |
| `packages/shared/src/types` | Contracts shared across processes |
| `apps/desktop/skills` | Tool servers and their npm lockfiles |
| `apps/desktop/resources/help-defaults` | In-app help |
| `docs/_build` and `docs/_articles` | Website generator and articles |

Read [AGENTS.md](./AGENTS.md) for project conventions. Use TypeScript for application logic, follow nearby naming and formatting, and keep changes focused. Import renderer images through modules so packaged builds can load them. Keep IPC handlers, preload APIs and shared types in sync. Validate inputs in the main process and preserve workspace boundaries, permission prompts and secure credential storage.

Explain new dependencies and update the appropriate lockfile. Use pnpm at the root and npm in independently managed tool and website directories. Avoid unrelated lockfile churn. Keep generated builds, installer binaries, private data and test profiles out of commits.

If you use an AI assistant, review every change, verify behaviour and check that you have the right to submit the result. Do not send secrets or private conversations to a model. You are responsible for the code and tests you submit.

## Test what changed

| Change | Suggested checks from the root |
| --- | --- |
| Documentation only | Preview Markdown, check links and verify examples |
| Application logic | `pnpm typecheck` and `pnpm -F @accomplish/desktop test:unit` |
| IPC, persistence, connectors or tools | Also run `pnpm -F @accomplish/desktop test:integration` |
| Desktop UI or user flows | Run `pnpm -F @accomplish/desktop build` then `pnpm -F @accomplish/desktop test:e2e` |
| Windows packaging | Run `pnpm build:desktop` and describe installer and portable verification |
| Website or shared help | Follow the [website instructions](./docs/_build/README.md) below |

For a bug fix, include a regression test when practical. For interface changes check keyboard use, light and dark themes, narrow windows and both chat modes where applicable. Explain checks you could not run. Documentation contributors can skip Windows packaging.

Use an isolated temporary directory for scratch scripts, logs, screenshots and browser profiles. Close processes and remove disposable output in a finally block, including on failure. Preserve intentional evidence separately and redact it before sharing. Check `git status --short` before committing.

### Website preview

Run these commands from the root with Node 22. Preview the generated site with the optional Python command and stop the server with Ctrl+C.

```powershell
npm --prefix docs/_build ci --ignore-scripts
npm --prefix docs/_build run build
npm --prefix docs/_build test
python -m http.server 8080 --directory docs/_site --bind 127.0.0.1
```

Edit source files and leave `docs/_site` uncommitted. Check desktop and mobile layouts. Update help, screenshots and README examples when the corresponding behaviour changes.

## Submit a pull request

1. Inspect `git diff`, stage the intended files and review `git diff --cached`.
2. Commit and push your branch with `git push -u origin HEAD`.
3. Open a pull request from your fork into `CarlHakim/open-deskmate` on **main**. Complete the template and link any related issue or discussion.
4. Use a title such as `fix: preserve the selected provider model` or `docs(website): clarify Windows setup`. The automated title check accepts `feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `perf`, `ci`, `build` and `style`. The scope in parentheses is optional.
5. Check the Actions results. A maintainer may need to approve a first-time contributor's workflow run. Address review feedback by pushing to the same branch and resolve conversations once addressed.

The website is validated on pull requests without deployment. Desktop changes run unit, integration, type, Windows package and Electron checks. Selected installer and harness changes also run clean-install and upgrade checks. A maintainer reviews changes before merging. Version bumps, release tags and publication are handled by the maintainer.

By contributing you confirm that you have permission to submit your changes under the project's [MIT licence](./LICENSE).
