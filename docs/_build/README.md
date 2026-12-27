# OpenDeskMate website

Run from the repository root with Node 22.

Use `pnpm sync:main` to fetch tags, fast-forward main and rebuild the preview, including when there are no new commits. Use `pnpm website:refresh` after a manual pull or to refresh just the website. Both install the locked website dependencies and check the new pages against GitHub before replacing the local preview. Plain Git commands do not run the refresh.

For a public Windows release, first verify and push the release tag. Use `pnpm release:github vX.Y.Z <installer-path> <portable-path> --title "OpenDeskMate vX.Y.Z" --notes-file <notes-path> --prerelease` with the actual tag and paths. Omit `--prerelease` for stable releases. This runs GitHub CLI release creation followed by local regeneration and strict verification. For an existing release or a failed post-publication check, run **only** `pnpm release:verify`. It requires the newest published tag and both Windows assets to match the root and desktop versions. Ordinary sync allows unpublished development versions.

For offline previews using a saved release list or for individual build steps, use the commands below. The automated commands above always use live GitHub release data.

```sh
npm --prefix docs/_build ci --ignore-scripts
npm --prefix docs/_build run build
npm --prefix docs/_build test
python -m http.server 8080 --directory docs/_site --bind 127.0.0.1
```

Open http://127.0.0.1:8080/ to preview. The build recreates only `docs/_site`. Serve that folder at the domain root. Keep the homepage main and footer IDs intact because the generator shares the header, footer and image viewer across pages.

Edit `docs/_articles` and register guides in `library.mjs`. Some pages reuse Markdown from desktop help or the repository. The generator reads connector catalogs directly from TypeScript. Check the setup prompts in `connectors.mjs` when adding a provider.

The Website workflow builds main after website or catalog updates and release events. Only the checked static output is published. Downloads use the newest published release with both Windows x64 files, including prereleases. Run Website manually if files are added after publication. For offline development, set `RELEASES_FILE` to the absolute path of a saved GitHub releases API JSON array.

To revert a site change, revert its source commit on main and let Website rebuild. The custom domain and HTTPS are configured in repository Pages settings.
