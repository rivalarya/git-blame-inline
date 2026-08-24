# Change Log

All notable changes to the "git-blame-inline" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Fixed
- `git blame` now runs from the file's directory instead of the workspace folder, so nested and sibling repositories work. Previously any workspace whose root was not itself a git repository showed `No commit found` on every line.

### Added
- Commit subject appended to the annotation (`showCommitSummary`, `summaryMaxLength`).
- Origin-branch prefix for commits not yet merged into the main branch (`showOriginBranch`, `mainBranch`). Not shown once merged, as git does not record a commit's branch.
- Mainline is detected per repository from `origin/HEAD`, so `mainBranch` only needs setting when a team's mainline differs from the remote's default branch.

## [0.0.1]

- Initial release