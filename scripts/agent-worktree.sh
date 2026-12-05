#!/bin/sh
# Worktrees for agents on Windows (Git Bash). See docs/agents/worktrees.md.
#
#   sh scripts/agent-worktree.sh add <name> <branch> [<base>]   new branch <branch> from <base> (default: main)
#   sh scripts/agent-worktree.sh remove <name>                  junction, files and git record; keeps the branch
#
# The worktree lives under %TEMP%\claude\worktrees\<name>, with a short junction C:\wt<name> pointing at it:
# the VS Code integration host and `git worktree remove` both fail on the long path.
set -eu

usage() {
    sed -n '4,5p' "$0" >&2
    exit 2
}

[ $# -ge 2 ] || usage
action=$1
name=$2
case $name in
    *[!A-Za-z0-9-]* | "") echo "name: letters, digits and hyphens only" >&2; exit 2 ;;
esac

root=$(cygpath -u "$TEMP")/claude/worktrees
dir=$root/$name
junction="C:\\wt$name"

case $action in
    add)
        [ $# -ge 3 ] || usage
        mkdir -p "$root"
        git worktree add "$dir" -b "$3" "${4:-main}"
        cmd //c "mklink /J $junction $(cygpath -w "$dir")" >/dev/null
        echo "worktree: $(cygpath -w "$dir")"
        echo "run from: $junction"
        ;;
    remove)
        [ -e "/c/wt$name" ] && cmd //c "rmdir $junction"
        if [ -d "$dir" ]; then
            # robocopy /MIR from an empty folder deletes paths too long for rm and git
            empty=$(mktemp -d)
            robocopy "$(cygpath -w "$empty")" "$(cygpath -w "$dir")" //MIR //NFL //NDL //NJH //NJS >/dev/null || [ $? -lt 8 ]
            rmdir "$dir" "$empty"
        fi
        git worktree prune
        echo "removed $name (the branch is kept)"
        ;;
    *) usage ;;
esac
