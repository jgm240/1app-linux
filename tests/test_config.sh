#!/bin/bash
# Checks that oalpEditor writes 1APPCFG.TXT the way 1app Linux reads it. Needs node and Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
t=$(mktemp -d); trap 'rm -rf "${t:?}"' EXIT
node - "$t" <<'N'
const C = require("./oalpEditor/stick.js"), fs = require("fs"), dir = process.argv[2], assert = require("assert");
const start = fs.readFileSync("stick/1APPCFG.TXT", "utf8");
const files = [start, start.replace(/\n/g, "\r\n"), "\ufeffapp = old.sh\r\nWIFI_PASSWORD='x'\nAPP=second.sh", "", "# nothing"];
const sets = [
  { APP: "My App.AppImage", ARGS: '--a "b c"', KEYBOARD: "at", TIMEZONE: "Europe/Vienna", WIFI_SSID: "Zoë's Net", WIFI_PASSWORD: ' p"a$(id)`#\\1=& ' },
  { APP: "", ONEXIT: "restart", WIFI_SSID: '"quoted"', WIFI_PASSWORD: "'q'" }, { APP: "FIRSTSH" },
];
let n = 0;
for (const f of files) for (const set of sets) {
  const out = C.write(f, set);
  for (const [k, v] of Object.entries(set)) assert.strictEqual(C.read(out, k), v);
  assert.strictEqual(C.write(out, set), out);
  assert.strictEqual(out.split(/\r?\n/).filter(l => l.startsWith("#")).join(), f.split(/\r?\n/).filter(l => l.startsWith("#")).join());
  fs.mkdirSync(`${dir}/${n}`); fs.writeFileSync(`${dir}/${n}/1APPCFG.TXT`, out);
  fs.writeFileSync(`${dir}/${n}/want`, ["APP", "ARGS", "ONEXIT", "KEYBOARD", "TIMEZONE", "WIFI_SSID", "WIFI_PASSWORD"].map(k => `${k}=[${C.read(out, k)}]\n`).join(""));
  n++;
}
N
docker run --rm -v "$t:/t:ro" -v "$PWD/rootfs/usr/local/bin/1app-launch:/l:ro" debian:trixie bash -c '
bad=0; for d in /t/*/; do STICK=${d%/}; source /l
  for k in APP ARGS ONEXIT KEYBOARD TIMEZONE WIFI_SSID WIFI_PASSWORD; do echo "$k=[$(cfg $k)]"; done | diff "$d/want" - || bad=1; done
[ $bad = 0 ] && echo "$(ls /t | wc -l) files: the editor and 1app Linux read the same settings"; exit $bad'
