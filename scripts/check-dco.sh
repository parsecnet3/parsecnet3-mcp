#!/usr/bin/env bash
# Verifies that every non-merge commit in BASE..HEAD carries a valid sign-off in the closing trailer block of its message.
# Usage: scripts/check-dco.sh [BASE [HEAD]]   (defaults when an argument is not passed: origin/main, HEAD)
#
# A valid sign-off is a line `Signed-off-by: Name <local@domain>` in the last paragraph of the message, which must come after a blank line (the subject is not
# a trailer block) and must consist of trailer lines only (`Key: value`, an indented continuation, or a `(cherry picked from commit ...)` line); other trailers
# such as `Co-authored-by` may stand beside it. The name is not empty (several words are fine); the address has no whitespace, no `<`, `>` or a second `@`.
# A `Signed-off-by` line in the body, in an indented example, or in a paragraph that also holds prose is not a sign-off.
#
# Exit codes: 0 all signed off; 1 a commit has no valid sign-off; 2 the range cannot be used (an empty, option-like or unknown reference, wrong arguments).
# An unusable range is never reported as a pass. A message is read whole into a variable and checked without a pipe, so a long message cannot cut a check short.
set -euo pipefail

if [ "$#" -gt 2 ]; then
  echo "usage: scripts/check-dco.sh [BASE [HEAD]]" >&2
  exit 2
fi
if [ "$#" -ge 1 ]; then base="$1"; else base="origin/main"; fi
if [ "$#" -ge 2 ]; then head="$2"; else head="HEAD"; fi
for ref in "$base" "$head"; do
  if [ -z "$ref" ]; then
    echo "DCO: an empty reference was passed; give a branch, tag or commit" >&2
    exit 2
  fi
  case "$ref" in
    -*)
      echo "DCO: '${ref}' looks like an option, not a reference" >&2
      exit 2
      ;;
  esac
  if ! git rev-parse --verify --quiet "${ref}^{commit}" > /dev/null; then
    echo "DCO: cannot resolve the commit '${ref}'; fetch the base branch with its history (fetch-depth: 0)" >&2
    exit 2
  fi
done

cr=$'\r'
signoff_re="^Signed-off-by: ([^<>[:space:]]([^<>${cr}]*[^<>[:space:]])?)[ ]+<([^<>@[:space:]]+)@([^<>@[:space:]]+)>\$"
trailer_re='^[A-Za-z][A-Za-z0-9-]*:[[:space:]]+[^[:space:]]'
cherry_re='^\(cherry picked from commit [0-9a-f]+\)$'
blank_re='^[[:space:]]*$'
continuation_re='^[[:space:]]+[^[:space:]]'

# Returns 0 when the message in $1 ends with a trailer block that holds a valid sign-off.
has_signoff() {
  local message="$1" line
  local -a lines=()
  while IFS= read -r line; do
    line="${line%$'\r'}"                       # the line ending of CRLF only; a CR inside a line stays and breaks the address
    line="${line%"${line##*[![:space:]]}"}"   # trailing whitespace
    lines+=("$line")
  done <<< "$message"
  local end=$(( ${#lines[@]} - 1 ))
  while [ "$end" -ge 0 ] && [[ "${lines[$end]}" =~ $blank_re ]]; do end=$(( end - 1 )); done
  [ "$end" -ge 0 ] || return 1
  local start="$end"
  while [ "$start" -gt 0 ] && ! [[ "${lines[$(( start - 1 ))]}" =~ $blank_re ]]; do start=$(( start - 1 )); done
  [ "$start" -gt 0 ] || return 1   # one paragraph only: no trailer block after the subject
  local found=1 i
  for (( i = start; i <= end; i++ )); do
    line="${lines[$i]}"
    if [[ "$line" == Signed-off-by:* ]]; then
      [[ "$line" =~ $signoff_re ]] || return 1
      found=0
    elif [[ "$line" =~ $trailer_re ]] || [[ "$line" =~ $continuation_re ]] || [[ "$line" =~ $cherry_re ]]; then
      :
    else
      return 1
    fi
  done
  return "$found"
}

commits="$(git rev-list --no-merges "${base}..${head}")"
missing=0
for c in $commits; do
  message="$(git show -s --format=%B "$c")"
  if ! has_signoff "$message"; then
    echo "missing or invalid Signed-off-by: $(git show -s --format='%h %s' "$c")"
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo "Sign off commits with: git commit -s --amend  (or git rebase --signoff ${base}); the line 'Signed-off-by: Name <address>' must close the message"
  exit 1
fi
echo "DCO: all commits are signed off"
