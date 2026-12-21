#!/usr/bin/env bash
set -euo pipefail

# Keep scan results inside the workspace for the read-only report step.
dir=$(mktemp -d .kimun-XXXXXXXX)
scan() {
  local key=$1 command=$2 root=$3 file="$dir/$index-$1.json"
  if (cd "$root" && timeout 10 "$KM" "$command" "$source" --format json) > "$file" &&
    jq -e 'if type == "array" then length > 0 else .files_analyzed > 0 and (.score | type == "number") end' "$file" >/dev/null; then
    component=$(jq -c --arg key "$key" --arg file "$file" '.[$key]=$file' <<< "$component")
  else
    echo "::warning::Kimün $key unavailable for component $index"
    component=$(jq -c --arg key "$key" '.unavailable += [$key]' <<< "$component")
  fi
}

count=$(jq -er 'arrays | length | select(. > 0 and . <= 40)' <<< "$COMPONENTS")
for ((index=0; index<count; index++)); do
  component=$(jq -c ".[$index]" <<< "$COMPONENTS")
  source=$(jq -er '.source | strings | select(length > 0 and (startswith("-") | not))' <<< "$component")
  scan health score .
  scan complexity cycom .
  if [[ -n "$BASE" ]]; then
    if jq -e '.health' <<< "$component" >/dev/null; then scan base-health score "$BASE"; fi
    if jq -e '.complexity' <<< "$component" >/dev/null; then scan base-complexity cycom "$BASE"; fi
  fi
  echo "$component" >> "$dir/components.jsonl"
done
echo "components=$(jq -cs . "$dir/components.jsonl")" >> "$GITHUB_OUTPUT"
