![Version](https://vsmarketplacebadges.dev/version-short/rivalarya.git-blame-inline.svg)
![Installs](https://vsmarketplacebadges.dev/installs-short/rivalarya.git-blame-inline.svg)
![Rating](https://vsmarketplacebadges.dev/rating-short/rivalarya.git-blame-inline.svg)

# Git Blame Inline

A lightweight VS Code extension that shows git blame information inline in your code editor without cluttering your interface.

## Features

- Shows git blame information (author, time, and commit hash) directly inline at the end of the current line
- Supports both automatic display when selecting lines and manual triggering via command
- Configurable display duration (temporary or permanent)
- Non-intrusive UI that doesn't interfere with your coding workflow

![Git Blame Inline Demo](https://raw.githubusercontent.com/rivalarya/git-blame-inline/main/images/git-blame-inline-demo.gif)

## Installation

1. Open VS Code
2. Go to Extensions view (Ctrl+Shift+X / Cmd+Shift+X)
3. Search for "Git Blame Inline"
4. Click Install

## Usage

### Automatic Mode

By default, the extension will automatically show git blame information whenever you select a line in your editor.

### Manual Mode

You can also manually trigger git blame for the current line:
- Via Command Palette (Ctrl+Shift+P / Cmd+Shift+P): `Show Git Blame Inline`
- Default keyboard shortcut: None (you can assign your own in keyboard shortcuts settings)

## Configuration

This extension provides the following settings:

| Setting | Description | Default |
|---------|-------------|---------|
| `gitBlameInline.displayDuration` | How long to display the blame information in milliseconds (0 for permanent display) | 5000 |
| `gitBlameInline.autoShowOnSelect` | Automatically show blame information when selecting a line | true |

You can modify these settings in your VS Code settings.json file:

```json
{
  "gitBlameInline.displayDuration": 10000,  // 10 seconds
  "gitBlameInline.autoShowOnSelect": false  // Disable automatic display
}
```

## Requirements

- Git must be installed and available in your PATH
- The file must be part of a Git repository

## Known Issues


## Release Notes

### 0.0.3

- Enhanced security by replacing shell execution with `execFile` to prevent command injection
- Standardized output parsing using the `--line-porcelain` flag
- Added logo
- Improved observability by adding `[Git Blame Inline]` prefixed logs for debugging

### 0.0.2

- Fix the issue where the extension does not run after installation
- Only show git blame when the user moves the cursor up or down, making it more lightweight

### 0.0.1

- Initial release of Git Blame Inline
- Basic functionality with automatic and manual modes
- Configurable display duration

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch: `git checkout -b my-new-feature`
3. Commit your changes: `git commit -am 'Add some feature'`
4. Push to the branch: `git push origin my-new-feature`
5. Submit a pull request

### If you find this extension useful, consider leaving a review on the VS Code Marketplace.

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## How the annotation is built

### Repository resolution

`git blame` runs `git blame` with the **workspace folder** as the working directory. Since git discovers a repository by walking up from the working directory, blame fails with `fatal: not a git repository` whenever the workspace root is not itself a repo — a container directory holding several clones, or any repo nested below the root. The annotation silently became `// No commit found`.

Blame now runs from the **file's own directory**, so nested and sibling repositories both work, at any depth.

### Commit subject

The subject line is appended to the annotation. `--line-porcelain` already returns it as `summary`, so this costs no extra git call.

```
// Kevin Chen, 4 months ago - aec1d235 · feat(auth): authority resolution helpers
```

Controlled by `showCommitSummary` and `summaryMaxLength`.

### Origin branch (best effort)

When a commit has not yet reached the main branch, the branch it came from is prefixed:

```
// [AUTH-1010] Kevin Chen, 2 hours ago - 1a9d45ef · fix(auth): stop masking lookup errors
```

**This is deliberately limited, and cannot be otherwise.** Git stores no branch on a commit — a branch is just a moving pointer. While a commit is unmerged, the set of branches containing it is small enough to identify it. Once merged, that set grows without bound and the origin is genuinely unrecoverable, so no prefix is shown rather than a wrong one. Above `MAX_BRANCH_CANDIDATES` (3) matches, the lookup declines to guess.

The mainline is detected from `origin/HEAD`, which git records at clone time, so no configuration is normally needed. If your team's mainline is not the remote's default branch, point origin/HEAD at it once per clone — a purely local change that other git tooling respects too:

```bash
git remote set-head origin dist-beta   # undo with: git remote set-head origin -a
```

Or set `gitBlameInline.mainBranch` explicitly, which overrides detection. If neither is available the merged check is skipped and attribution falls back to the candidate-count guard alone.

Results are cached per commit hash, and the expensive `git branch --contains` runs only for unmerged commits, gated behind a cheap `merge-base --is-ancestor` check.

Controlled by `showOriginBranch` and `mainBranch`.
