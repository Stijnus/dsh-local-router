# Releasing

> **Shared release pipeline (current).** `.github/workflows/release.yml` is a
> thin caller of the reusable workflow in
> [`Stijnus/dsh-plugin-workflows`](https://github.com/Stijnus/dsh-plugin-workflows).
> A `v*` tag validates the tag, installs, typechecks/builds/tests, publishes to
> npm with provenance, creates the GitHub Release with the exact npm tarball and
> SHA-256, records the publish time in `market-index.json` (this repository and
> the suite index) and purges jsDelivr. **The market-index update is automatic**
> — no manual edit or commit is needed after npm confirms the version.
> `workflow_dispatch` is a dry run; set `sync_index=true` to refresh the indexes
> for an already published version. Trusted-publishing setup and the release
> steps below remain valid unless they mention a separate `github-release.yml`
> or a manual market-index update.

Releases are tag-driven. Pushing a `vX.Y.Z` tag runs the shared reusable
release workflow, which:

1. checks that the tag matches `package.json` `version`,
2. installs with pnpm, runs typecheck, builds `lib/`, runs the tests and lint,
3. skips publishing when that version already exists on the registry,
4. publishes with `npm publish --provenance --access public`,
5. waits until the registry exposes the new version,
6. creates the GitHub Release with the verified npm tarball and checksum, and
   records the publish time in the market indexes.

The workflow authenticates with npm **trusted publishing** (OIDC), so no
`NPM_TOKEN` secret is stored in GitHub.

## The 0.1.0 bootstrap exception

Trusted publishing can only be configured for a package that already exists in
the registry, so the first version is published by hand:

```sh
npm login --auth-type=web     # 2FA, in a real terminal
# The sandboxed npm cache lives outside the workspace; point it inside so the
# publish does not fail with EPERM on ~/.npm/_cacache.
npm_config_cache="$PWD/.tmp/npm-cache" npm_config_logs_dir="$PWD/.tmp/npm-logs"   npm publish --access public   # builds lib/ via the prepare script
npm trust github dsh-local-router \
  --file release.yml \
  --repo Stijnus/dsh-local-router \
  --allow-publish
npm trust list dsh-local-router
```

`0.1.0` is that bootstrap publish: it has **no provenance attestation**.
The registry staged the first upload: `npm publish` returned `202`, the
package existed only as a `0.0.0-stage` name claim, `npm stage list` showed
nothing, and a re-publish returned
`409 Cannot publish over previously staged version "0.1.0"`. Approving the
pending release through the browser published it. Expect this once per new
package name. Every
later version is published by the workflow and carries one. Pushing `v0.1.0`
afterwards is still correct — the workflow sees the version in the registry,
skips the publish, and only verifies it.

## Release status

`0.1.0` — registry shasum `eb17c7bb36c782c1b40332ffb90f31f296bebc60`, no provenance
(bootstrap publish).

## Verifying a release

```sh
npm view dsh-local-router@<version> dist.attestations
curl -s "https://registry.npmjs.org/-/npm/v1/attestations/dsh-local-router@<version>" \
  | jq '.attestations[].predicateType'
```

A SLSA provenance predicate must name this repository and `release.yml`. A 404
means the version did not come from the workflow — report it as suspect.
