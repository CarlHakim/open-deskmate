# OpenDeskMate website

Run from the repository root with Node 22.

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
