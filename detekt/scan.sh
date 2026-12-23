#!/usr/bin/env bash
set -euo pipefail

version=1.23.8
checksum=3afe89a11120303c73c9bdda3d8fe558dd9070a6937d27819ddc04b275381245

# This Detekt runs on Java 21 at most, so prefer the runner's own copy to the project's Java.
java=java
if [[ -n "${JAVA_HOME_21_X64:-}" ]]; then java="$JAVA_HOME_21_X64/bin/java"; fi

jar=$(mktemp -d "$RUNNER_TEMP/detekt-XXXXXXXX")/detekt.jar
if ! { curl -fsSL --max-time 60 "https://maven-central.storage-download.googleapis.com/maven2/io/gitlab/arturbosch/detekt/detekt-cli/$version/detekt-cli-$version-all.jar" -o "$jar" &&
  echo "$checksum  $jar" | sha256sum -c - >&2; }; then
  rm -f "$jar"
  echo "::warning::Could not install Detekt $version"
fi

# Keep scan results inside the workspace for the read-only report step.
dir=$(mktemp -d .detekt-XXXXXXXX)
scan() {
  local key=$1 sources=$2 file="$dir/$index-$1.sarif" status=0
  local options=(--build-upon-default-config -i "$sources" -r "sarif:$file")
  if [[ -n "$CONFIG" ]]; then options+=(-c "$CONFIG"); fi
  if [[ -f "$jar" ]]; then timeout 60 "$java" -jar "$jar" "${options[@]}" >&2 || status=$?; else status=1; fi
  # Exit 2 means findings.
  if [[ "$status" =~ ^[02]$ && -s "$file" ]]; then
    component=$(jq -c --arg key "$key" --arg file "$file" '.[$key]=$file' <<< "$component")
  else
    echo "::warning::Detekt $key unavailable for component $index"
    component=$(jq -c --arg key "$key" '.unavailable += [$key]' <<< "$component")
  fi
}

count=$(jq -er 'arrays | length | select(. > 0 and . <= 40)' <<< "$COMPONENTS")
for ((index=0; index<count; index++)); do
  component=$(jq -c ".[$index]" <<< "$COMPONENTS")
  source=$(jq -er '.source | strings | select(length > 0 and (startswith("-") | not))' <<< "$component")
  scan detekt "$source"
  if [[ -n "$BASE" ]] && jq -e '.detekt' <<< "$component" >/dev/null; then
    # The base can lack a directory that the change adds.
    base=()
    IFS=, read -ra paths <<< "$source"
    for path in "${paths[@]}"; do
      if [[ -e "$BASE/$path" ]]; then base+=("$BASE/$path"); fi
    done
    if ((${#base[@]})); then scan base-detekt "$(IFS=,; echo "${base[*]}")"; fi
  fi
  echo "$component" >> "$dir/components.jsonl"
done
echo "components=$(jq -cs . "$dir/components.jsonl")" >> "$GITHUB_OUTPUT"
