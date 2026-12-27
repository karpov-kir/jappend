# AGENTS.md

For AI agents working in this repository. `jappend` is an npm library that appends entries to a JSON array file without loading the whole file into memory. Its API and usage: [README.md](README.md).

## Commands

Use mise for its pinned Node and Bun. `mise tasks` lists repository tasks.

| Command             | Does                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `mise run setup`    | installs every dependency; run it in every new checkout                                                             |
| `mise run check`    | lint (oxlint, oxfmt and `tsc`), build, every test level and the packed package in plain Node; green before a commit |
| `mise run check:ci` | `check` with coverage and its 80% floor, and the SonarQube reports; CI runs it                                      |

## Rules

- Name a unit test `*.unit.test.ts` and put it beside the code it covers. Fakes live in `tests/`. The integration test is `tests/jappend.integ.test.ts`.
- Preserve the public test helper import documented under [Testing Your Code](README.md#testing-your-code). The packed-package check exercises that import.
- Write each relative import with its `.js` file name, as Node needs for an ES module. `tsc` refuses one without it, and `mise run test:package` imports the packed package in plain Node.
- Record every user-facing change under `## [Unreleased]` in `CHANGELOG.md`. The release PR moves them under its version header.

## Release

Release only when the owner asks. A release PR bumps `version` in `package.json` and moves the entries from `## [Unreleased]` to a `## [X.Y.Z] - YYYY-MM-DD` section in `CHANGELOG.md`. The [release workflow](.github/workflows/release.yml) uses npm Trusted Publishing. It needs no npm token.
