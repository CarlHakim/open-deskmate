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

### Preview a saved release fixture on Windows

Use a local copy of the releases API response when the preview must work without a network request. The fixture should be a JSON array containing at least one release with a `tag_name` and an `assets` array. If the file is an object, empty, or missing those fields, the fixture is incomplete and the build should stop instead of showing a misleading download page.

```powershell
$fixture = (Resolve-Path .\tmp\releases.json).Path
$previous = $env:RELEASES_FILE
try {
  $env:RELEASES_FILE = $fixture
  $releases = Get-Content -Raw $fixture | ConvertFrom-Json
  if ($releases -isnot [array] -or $releases.Count -eq 0 -or
      [string]::IsNullOrWhiteSpace($releases[0].tag_name) -or
      $null -eq $releases[0].assets) {
    throw 'The release fixture must be a non-empty JSON array with tag_name and assets.'
  }

  npm --prefix docs/_build run build
  Start-Process python -ArgumentList '-m', 'http.server', '8080',
    '--directory', 'docs/_site', '--bind', '127.0.0.1'
  Start-Process 'http://127.0.0.1:8080/'
}
finally {
  if ($null -eq $previous) {
    Remove-Item Env:RELEASES_FILE -ErrorAction SilentlyContinue
  } else {
    $env:RELEASES_FILE = $previous
  }
}
```

Keep the fixture local. Do not commit tokens, downloaded releases, or other generated data.

To revert a site change, revert its source commit on main and let Website rebuild. The custom domain and HTTPS are configured in repository Pages settings.
