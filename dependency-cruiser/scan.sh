#!/usr/bin/env bash
set -euo pipefail

action=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

# A project's own copy matches its configuration. Otherwise install the versions of the lockfile.
bin=node_modules/.bin/depcruise
if [[ ! -x "$bin" ]]; then
  install=$(mktemp -d "$RUNNER_TEMP/dependency-cruiser-XXXXXXXX")
  cp "$action/package.json" "$action/package-lock.json" "$install"
  bin="$install/node_modules/.bin/depcruise"
  if ! (cd "$install" && timeout 60 npm ci --ignore-scripts --no-audit --no-fund >&2); then
    rm -rf "$install/node_modules"
    echo "::warning::Could not install Dependency Cruiser"
  fi
fi

if [[ -z "$CONFIG" ]]; then
  CONFIG="$action/default.cjs"
  for file in .dependency-cruiser.{json,js,cjs,mjs,ts,cts,mts}; do
    if [[ -f "$file" ]]; then CONFIG=$file; break; fi
  done
fi

# Keep scan results inside the workspace for the read-only report step.
dir=$(mktemp -d .dependency-cruiser-XXXXXXXX)
count=$(jq -er 'arrays | length | select(. > 0 and . <= 40)' <<< "$COMPONENTS")
for ((index=0; index<count; index++)); do
  component=$(jq -c ".[$index]" <<< "$COMPONENTS")
  source=$(jq -er '.source | strings | select(length > 0 and (startswith("-") | not))' <<< "$component")
  file="$dir/$index-architecture.json"
  # Files it has no parser for are skipped silently, so an empty scan is a failed one.
  if [[ -x "$bin" ]] && timeout 60 "$bin" --config "$CONFIG" --output-type json "$source" > "$file" &&
    jq -e '.summary | .totalCruised > 0 and (.violations | type == "array")' "$file" >/dev/null; then
    component=$(jq -c --arg file "$file" '.architecture=$file' <<< "$component")
  else
    echo "::warning::Dependency Cruiser unavailable for component $index"
    component=$(jq -c '.unavailable += ["architecture"]' <<< "$component")
  fi
  echo "$component" >> "$dir/components.jsonl"
done
echo "components=$(jq -cs . "$dir/components.jsonl")" >> "$GITHUB_OUTPUT"
