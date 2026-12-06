#!/usr/bin/env bash
#
# Build the WebAssembly package + JS glue for cadrs-wasm.
#
# Output goes to ./pkg (web target: the glue's initSync takes the module's bytes):
#   cadrs_wasm.js / cadrs_wasm.d.ts / cadrs_wasm_bg.wasm
#
# The base64 payload in ts/cadrs-wasm-binary.ts is generated from pkg/cadrs_wasm_bg.wasm;
# this script regenerates it, so the two never drift apart.
#
# Requirements: rustup with the wasm32-unknown-unknown target, wasm-pack, a C compiler for
# cargo's build scripts, and the kernel sources (./fetch-kernel.sh).

set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d vendor/cadrs/crates/cadrs_kernel ]; then
    ./fetch-kernel.sh
fi

wasm-pack build --target web --release --out-dir pkg "$@"

# Keep the generated glue tracked; a nested manifest inside a package confuses npm.
rm -f pkg/.gitignore pkg/package.json pkg/README.md pkg/LICENSE pkg/LICENSE-cadrs-MIT

# ts/index.ts passes the module itself (pkg/cadrs_wasm_bg.wasm by its own URL, else the
# base64 below), so the glue's default URL to a sibling .wasm goes: bundlers would emit, or
# fail to find, a second copy.
node -e '
const fs = require("node:fs");
const file = "pkg/cadrs_wasm.js";
const from = "    if (module_or_path === undefined) {\n        module_or_path = new URL(\x27cadrs_wasm_bg.wasm\x27, import.meta.url);\n    }";
const to = [
    "    // PATCHED by build.sh: the wasm-pack default URL to a sibling .wasm is removed. ts/index.ts",
    "    // always passes the module (the .wasm via its own URL, or the inlined base64), and a second",
    "    // URL here would make bundlers emit, or fail to find, another copy.",
    "    if (module_or_path === undefined) {",
    "        throw new Error(\x27cadrs-wasm: no module given. Use init() from @archiyou/cadrs-wasm instead of the raw glue.\x27);",
    "    }",
].join("\n");
const glue = fs.readFileSync(file, "utf8");
if (!glue.includes(from)) { throw new Error("build.sh: the glue default URL to patch was not found in " + file); }
fs.writeFileSync(file, glue.replace(from, to));
'

# The fallback for when the .wasm file cannot be fetched (Node, file: URLs, a host that does
# not serve it): the same bytes inlined as base64, one exported template string.
node -e '
const fs = require("node:fs");
const wasm = fs.readFileSync("pkg/cadrs_wasm_bg.wasm");
fs.writeFileSync("ts/cadrs-wasm-binary.ts", "export const CADRS_WASM_BASE64 = `" + wasm.toString("base64") + "`;");
console.log("inlined " + (wasm.length / 1024 / 1024).toFixed(2) + " MB into ts/cadrs-wasm-binary.ts");
'

echo "Built pkg/ and ts/cadrs-wasm-binary.ts. Import the wrapper from ./ts/index.ts"
