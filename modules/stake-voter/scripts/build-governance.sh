#!/usr/bin/env bash
# Builds SPL Governance v3.1.3 from the pinned upstream commit into
# target/deploy-governance. This is a plain local build for tests and local
# validators. It is not a verified build and must not be deployed to mainnet.
set -euo pipefail

GOVERNANCE_REPOSITORY="https://github.com/Mythic-Project/spl-governance-v3.1.3"
GOVERNANCE_COMMIT="${GOVERNANCE_COMMIT:-00fa982b1555abc80f7ce1a22dbd14c4d3d0fe8d}"

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
source_directory="$repository_root/target/spl-governance-source"
output_directory="$repository_root/target/deploy-governance"

if [ ! -d "$source_directory/.git" ]; then
  git clone --quiet "$GOVERNANCE_REPOSITORY" "$source_directory"
fi

git -C "$source_directory" fetch --quiet origin
git -C "$source_directory" checkout --quiet --detach "$GOVERNANCE_COMMIT"

checked_out_commit="$(git -C "$source_directory" rev-parse HEAD)"
if [ "$checked_out_commit" != "$GOVERNANCE_COMMIT" ]; then
  echo "Expected commit $GOVERNANCE_COMMIT but checked out $checked_out_commit" >&2
  exit 1
fi

if [ -n "$(git -C "$source_directory" status --porcelain)" ]; then
  echo "The governance source tree has local changes. Refusing to build." >&2
  exit 1
fi

cargo build-sbf \
  --manifest-path "$source_directory/governance/program/Cargo.toml" \
  --sbf-out-dir "$output_directory"

echo "Built SPL Governance at commit $checked_out_commit"
sha256sum "$output_directory/spl_governance.so"
