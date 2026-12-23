#!/usr/bin/env bash
#
# Fetch the cadrs kernel sources at the pinned commit into ./vendor/cadrs and apply ./patches.
#
# cadrs (https://github.com/netrondev/cadrs, MIT OR Apache-2.0) is not vendored in this
# repository: this script fetches it. The patches are small (see patches/*.patch):
#   0001  widens what the kernel's shape layer exposes to a binding
#   0002  fixes booleans with screw threads of many turns, and their drawing (bugs in the kernel,
#         to report there)
#   0003  makes the box of a flat curve quick (to report there)

set -euo pipefail
cd "$(dirname "$0")"

REPO="https://github.com/netrondev/cadrs.git"
REV="457433cffc6eca1363a77ef722b16e26282d2638"

if [ ! -d vendor/cadrs/.git ]; then
    mkdir -p vendor
    git init -q vendor/cadrs
    git -C vendor/cadrs remote add origin "$REPO"
fi

git -C vendor/cadrs fetch -q --depth 1 origin "$REV"
git -C vendor/cadrs checkout -q --force FETCH_HEAD

for patch in patches/*.patch; do
    git -C vendor/cadrs apply "../../$patch"
    echo "applied $patch"
done

echo "cadrs at $REV in vendor/cadrs"
