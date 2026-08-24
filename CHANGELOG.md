# Change Log

All notable changes to the "git-blame-inline" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Fixed
- `git blame` now runs from the file's directory instead of the workspace folder, so nested and sibling repositories work. Previously any workspace whose root was not itself a git repository showed `No commit found` on every line.

## [Unreleased]

- Initial release