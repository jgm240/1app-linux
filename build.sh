#!/bin/bash
# Builds out/1app-linux.img.gz and out/1app-update.zip. Needs Docker.
# SIZE_MB=14000 PERS_MB=4095 ./build.sh  makes a bigger image with more room
# for your app and for saved files (PERS_MB can be at most 4095).
set -euo pipefail
cd "$(dirname "$0")"
docker buildx build --build-arg SIZE_MB="${SIZE_MB:-6144}" --build-arg PERS_MB="${PERS_MB:-3072}" --output type=local,dest=out "$@" .
ls -lh out
