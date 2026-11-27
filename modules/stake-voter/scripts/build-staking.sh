#!/usr/bin/env bash
# Builds the staking program for the DAO tests, without touching target/deploy.
#
#   build-staking.sh mainnet-constants   UNSTAKE_DELAY_DAYS is 7, as on mainnet
#   build-staking.sh default-constants   UNSTAKE_DELAY_DAYS is 0, the default
#
# The default build makes double voting possible, so tests on it prove nothing
# about that attack. It exists here as the control for the double vote test.
# Both builds keep the local program ID.
set -euo pipefail

variant="${1:-}"
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"

case "$variant" in
  mainnet-constants)
    feature_arguments=(--features effect-common/mainnet)
    ;;
  default-constants)
    feature_arguments=()
    ;;
  *)
    echo "Usage: build-staking.sh mainnet-constants|default-constants" >&2
    exit 1
    ;;
esac

output_directory="$repository_root/target/deploy-$variant"

cargo build-sbf \
  --manifest-path "$repository_root/modules/staking/program/Cargo.toml" \
  "${feature_arguments[@]}" \
  --sbf-out-dir "$output_directory"

sha256sum "$output_directory/effect_staking.so"
