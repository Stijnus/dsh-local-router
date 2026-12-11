# Releasing

Releases are tag-driven. Pushing a `vX.Y.Z` tag runs
`.github/workflows/release.yml`, which:

1. checks that the tag matches `package.json` `version`,
2. installs with pnpm and runs `pnpm run check` (typecheck + 159 tests),
3. builds `lib/` and checks that `npm pack` would ship it,
4. skips publishing when that version already exists on the registry,
5. publishes with `npm publish --provenance --access public`,
6. waits until the registry exposes the new version.

`.github/workflows/github-release.yml` then creates the GitHub Release for the
tag.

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
