import * as vscode from 'vscode';
import * as child_process from 'child_process';
import * as path from 'path';

// Track decorations to clear previous ones
let activeDecorations: vscode.TextEditorDecorationType[] = [];
// Track timeout IDs for clearing decorations
let activeTimeouts: NodeJS.Timeout[] = [];

interface GitBlameInlineConfig {
    displayDuration: number; // Duration in milliseconds, 0 for permanent display
    autoShowOnSelect: boolean;
    showCommitSummary: boolean;
    summaryMaxLength: number;
    showOriginBranch: boolean;
    mainBranch: string;
}

// Branch names that are never a commit's point of origin.
const MAINLINE_BRANCHES = ['main', 'master', 'develop', 'dist-prod'];

// Above this many candidate branches we cannot attribute confidently, so we
// show nothing rather than guess. See resolveOriginBranch().
const MAX_BRANCH_CANDIDATES = 3;

// Origin branch per full commit hash. A commit's branch never changes, so this
// is cached for the session to keep cursor movement free of repeated git calls.
const originBranchCache = new Map<string, string>();

// Detected mainline per directory. Cheap, but there is no reason to re-ask git
// the same question on every cursor movement.
const mainBranchCache = new Map<string, string>();

export function activate(context: vscode.ExtensionContext) {
    console.log('[Git Blame Inline] Congratulations, your extension "git-blame-inline" is now active!');

    // Register the manual command
    let disposable = vscode.commands.registerCommand('git-blame-inline.showBlame', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showInformationMessage('No active editor found.');
            return;
        }

        showBlameForLine(editor, editor.selection.active.line);
    });

    // Register event for cursor position change
    context.subscriptions.push(
        vscode.window.onDidChangeTextEditorSelection(event => {
            const config = getConfig();
            if (!config.autoShowOnSelect) {
                return;
            }

            const editor = event.textEditor;
            if (editor && event.selections.length > 0) {
                const currentSelection = event.selections[0];

                // Check if the movement is vertical (up/down)
                if (isVerticalMovement(event)) {
                    // Clear previous decorations
                    clearDecorations();

                    // Show blame for the current line
                    showBlameForLine(editor, currentSelection.active.line);
                }
            }
        })
    );

    // Helper function to detect vertical cursor movement
    let previousLine: number | undefined;
    function isVerticalMovement(event: vscode.TextEditorSelectionChangeEvent): boolean {
        const currentLine = event.selections[0].active.line;

        if (previousLine === undefined) {
            previousLine = currentLine;
            return false;
        }

        const moved = currentLine !== previousLine;
        if (moved) {
            console.log(`[Git Blame Inline] Cursor moved ${currentLine > previousLine ? 'down' : 'up'}`);
            previousLine = currentLine;
            return true;
        }

        console.log('[Git Blame Inline] Cursor moved horizontally');
        previousLine = currentLine;
        return false;
    }

    // Register configuration change listener
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration('gitBlameInline')) {
                // Clear existing decorations when configuration changes
                clearDecorations();
            }
        })
    );

    context.subscriptions.push(disposable);
}

function getConfig(): GitBlameInlineConfig {
    const config = vscode.workspace.getConfiguration('gitBlameInline');
    return {
        displayDuration: config.get<number>('displayDuration', 5000),
        autoShowOnSelect: config.get<boolean>('autoShowOnSelect', true),
        showCommitSummary: config.get<boolean>('showCommitSummary', true),
        summaryMaxLength: config.get<number>('summaryMaxLength', 60),
        showOriginBranch: config.get<boolean>('showOriginBranch', true),
        mainBranch: config.get<string>('mainBranch', '')
    };
}

async function showBlameForLine(editor: vscode.TextEditor, line: number) {
    const filePath = editor.document.fileName;
    const lineNumber = line + 1; // git blame uses 1-based index

    try {
        const blame = await getGitBlame(filePath, lineNumber);
        if (blame) {
            displayBlame(editor, line, blame);
        }
    } catch (error) {
        console.error('[Git Blame Inline] Error running git blame:', JSON.stringify(error));
        displayBlame(editor, line, 'No commit found');
    }
}

function clearDecorations() {
    // Clear all active decorations
    activeDecorations.forEach(decoration => {
        decoration.dispose();
    });
    activeDecorations = [];

    // Clear all active timeouts
    activeTimeouts.forEach(timeout => {
        clearTimeout(timeout);
    });
    activeTimeouts = [];
}

/** Runs a git command, resolving to its stdout and whether it exited cleanly. */
function execGit(args: string[], cwd: string): Promise<{ ok: boolean; stdout: string; stderr: string }> {
    return new Promise(resolve => {
        child_process.execFile('git', args, { cwd }, (error, stdout, stderr) => {
            resolve({ ok: !error, stdout: stdout ?? '', stderr: stderr ?? '' });
        });
    });
}

/**
 * Best-effort recovery of the branch a commit came from.
 *
 * Git stores no branch on a commit, so this is only knowable while the commit
 * has not yet reached the mainline: until then the set of branches containing
 * it is small enough to identify. Once merged, that set grows without bound and
 * we return '' rather than report a branch that may not be the true origin.
 */
/**
 * The branch this repository treats as its mainline.
 *
 * Defaults to whatever `origin/HEAD` points at, which git records at clone
 * time, so no per-repository configuration is normally needed. When a team's
 * mainline is not the remote's default branch, either point origin/HEAD at it
 * (`git remote set-head origin <branch>`, a purely local change) or set
 * `gitBlameInline.mainBranch` explicitly.
 *
 * Returns '' when it cannot be determined, in which case the merged check is
 * skipped and attribution relies on the candidate-count guard alone.
 */
async function detectMainBranch(cwd: string, configured: string): Promise<string> {
    if (configured) {
        return configured;
    }

    const cached = mainBranchCache.get(cwd);
    if (cached !== undefined) {
        return cached;
    }

    const head = await execGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], cwd);
    const detected = head.ok ? head.stdout.trim().replace(/^origin\//, '') : '';

    mainBranchCache.set(cwd, detected);
    return detected;
}

async function resolveOriginBranch(cwd: string, commitHash: string, mainBranch: string): Promise<string> {
    const cached = originBranchCache.get(commitHash);
    if (cached !== undefined) {
        return cached;
    }

    let originBranch = '';

    // Cheap gate first: merged commits are unattributable, and this avoids the
    // much more expensive `branch --contains` for the overwhelming majority.
    // With no known mainline we cannot run it, and fall back to the guard below.
    let isMerged = false;
    if (mainBranch) {
        const merged = await execGit(['merge-base', '--is-ancestor', commitHash, `origin/${mainBranch}`], cwd);
        isMerged = merged.ok;
    }

    if (!isMerged) {
        const contains = await execGit(['branch', '-r', '--contains', commitHash], cwd);
        if (contains.ok) {
            const candidates = contains.stdout
                .split('\n')
                .map(branch => branch.trim().replace(/^origin\//, ''))
                .filter(branch =>
                    branch &&
                    !branch.includes('->') &&
                    branch !== mainBranch &&
                    !MAINLINE_BRANCHES.includes(branch)
                );

            if (candidates.length > 0 && candidates.length <= MAX_BRANCH_CANDIDATES) {
                // Prefer an issue-tracker key (AUTH-1010, agent/auth-1588) when present,
                // otherwise the shortest name, which is the least decorated.
                const ticket = candidates
                    .map(branch => branch.match(/[A-Za-z]{2,10}-\d+/)?.[0])
                    .find(Boolean);
                originBranch = ticket ?? candidates.sort((a, b) => a.length - b.length)[0];
            }
        }
    }

    originBranchCache.set(commitHash, originBranch);
    return originBranch;
}

async function getGitBlame(filePath: string, lineNumber: number): Promise<string | null> {
    if (!path.isAbsolute(filePath)) {
        throw new Error('File has no path on disk.');
    }

    // Resolve the repository from the file's own directory rather than the
    // workspace root, so nested and sibling repositories both work. Git walks
    // up from here to find .git; the workspace root may not be a repo at all.
    const cwd = path.dirname(filePath);
    const config = getConfig();

    console.log(
        `[Git Blame Inline] Running git blame --line-porcelain -L ${lineNumber},${lineNumber} "${filePath}"`
    );

    const blame = await execGit(
        ['blame', '--line-porcelain', '-L', `${lineNumber},${lineNumber}`, filePath],
        cwd
    );

    if (!blame.ok) {
        throw new Error(blame.stderr || 'git blame failed');
    }

    console.log('[Git Blame Inline] STDOUT:', JSON.stringify(blame.stdout));

    /*
      Example --line-porcelain output:
      <commit-hash>
      author Rival Arya
      author-time 1769649906
      author-tz +0700
      summary the commit subject line
    */

    const commitMatch = blame.stdout.match(/^([a-f0-9]{7,40})/m);
    const authorMatch = blame.stdout.match(/^author (.+)$/m);
    const timeMatch = blame.stdout.match(/^author-time (\d+)$/m);
    const summaryMatch = blame.stdout.match(/^summary (.+)$/m);

    const fullHash = commitMatch?.[1];
    const commitHash = fullHash?.slice(0, 8);
    const author = authorMatch?.[1];
    const authorTime = timeMatch ? Number(timeMatch[1]) * 1000 : null;

    const isUncommitted =
        !commitHash ||
        commitHash.startsWith('00000000') ||
        !authorTime ||
        authorTime === 0;

    if (isUncommitted) {
        return 'Not Committed Yet';
    }

    let prefix = '';
    if (config.showOriginBranch && fullHash) {
        const mainBranch = await detectMainBranch(cwd, config.mainBranch);
        const originBranch = await resolveOriginBranch(cwd, fullHash, mainBranch);
        if (originBranch) {
            prefix = `[${originBranch}] `;
        }
    }

    let suffix = '';
    const summary = summaryMatch?.[1].trim();
    if (config.showCommitSummary && summary) {
        const max = config.summaryMaxLength;
        suffix = ` \u00b7 ${summary.length > max ? `${summary.slice(0, max)}\u2026` : summary}`;
    }

    const timeAgo = formatTimeAgo(new Date(authorTime));
    return `${prefix}${author}, ${timeAgo} - ${commitHash}${suffix}`;
}

function formatTimeAgo(date: Date): string {
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);
    const diffWeek = Math.floor(diffDay / 7);
    const diffMonth = Math.floor(diffDay / 30);
    const diffYear = Math.floor(diffDay / 365);

    if (diffSec < 60) {
        return `${diffSec} seconds ago`;
    } else if (diffMin < 60) {
        return diffMin === 1 ? '1 minute ago' : `${diffMin} minutes ago`;
    } else if (diffHour < 24) {
        return diffHour === 1 ? '1 hour ago' : `${diffHour} hours ago`;
    } else if (diffDay < 7) {
        return diffDay === 1 ? '1 day ago' : `${diffDay} days ago`;
    } else if (diffWeek < 4) {
        return diffWeek === 1 ? '1 week ago' : `${diffWeek} weeks ago`;
    } else if (diffMonth < 12) {
        return diffMonth === 1 ? '1 month ago' : `${diffMonth} months ago`;
    } else {
        return diffYear === 1 ? '1 year ago' : `${diffYear} years ago`;
    }
}

function displayBlame(editor: vscode.TextEditor, line: number, blame: string) {
    // Create a new decoration type
    const decorationType = vscode.window.createTextEditorDecorationType({
        after: {
            contentText: ` // ${blame}`,
            color: '#888888',
            margin: '0 0 0 1em',
        }
    });

    // Store it for cleanup
    activeDecorations.push(decorationType);

    // Display at the end of the line
    const range = new vscode.Range(
        line,
        editor.document.lineAt(line).range.end.character,
        line,
        editor.document.lineAt(line).range.end.character
    );

    editor.setDecorations(decorationType, [range]);

    // Get display duration from configuration
    const config = getConfig();
    if (config.displayDuration > 0) {
        // Only set timeout if duration is greater than 0
        const timeout = setTimeout(() => {
            const index = activeDecorations.indexOf(decorationType);
            if (index > -1) {
                decorationType.dispose();
                activeDecorations.splice(index, 1);

                // Also remove from active timeouts
                const timeoutIndex = activeTimeouts.indexOf(timeout);
                if (timeoutIndex > -1) {
                    activeTimeouts.splice(timeoutIndex, 1);
                }
            }
        }, config.displayDuration);

        // Store the timeout ID for cleanup
        activeTimeouts.push(timeout);
    }
}

export function deactivate() {
    // Clean up when deactivated
    clearDecorations();
}
