#!/bin/bash
# Tests oalpEditor/update-stick.sh on small fake sticks (macOS only).
set -u
update=$(cd "$(dirname "$0")/.." && pwd)/oalpEditor/update-stick.sh
t=$(mktemp -d); m=$t/mnt; bad=0
trap 'hdiutil detach "$m" -force >/dev/null 2>&1; rm -rf "${t:?}"' EXIT
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; bad=1; fi; }

package() { # name, version
    rm -rf "$t/p"; mkdir -p "$t/p/1app" "$t/p/EFI/BOOT" "$t/p/EFI/debian"
    ( cd "$t/p" && for f in 1app/vmlinuz 1app/initrd.img EFI/BOOT/BOOTX64.EFI EFI/BOOT/grubx64.efi EFI/BOOT/mmx64.efi EFI/debian/grub.cfg syslinux.cfg; do echo "$2 $f" >$f; done
      dd if=/dev/urandom of=1app/filesystem.squashfs bs=1m count=12 2>/dev/null
      printf 'VERSION=%s\r\n' "$2" >1APPL.VER
      find 1app EFI syslinux.cfg 1APPL.VER -type f | xargs shasum -a 256 >../sums; mv ../sums SHA256SUMS
      rm -f "$t/$1"; zip -qr0D "$t/$1" . )
}
package good.zip 2.0
package broken.zip 3.0; ( cd "$t/p" && echo x >>1app/vmlinuz && zip -q0 "$t/broken.zip" 1app/vmlinuz )
echo nothing >"$t/x"; ( cd "$t" && zip -q other.zip x )

hdiutil create -quiet -size 60m -fs "MS-DOS FAT32" -volname TEST -layout MBRSPUD "$t/s.dmg"
hdiutil attach -quiet -nobrowse -mountpoint "$m" "$t/s.dmg" 2>/dev/null
"$update" "$t/good.zip" "$m" >/dev/null 2>&1; check "refuses a disk that is not a stick" "[ $? -ne 0 ] && [ ! -e '$m/1app' ]"
mkdir -p "$m/1app" "$m/1APPL.PERS"; echo old >"$m/1app/vmlinuz"; echo APP=MINE.sh >"$m/1APPCFG.TXT"; echo save >"$m/1APPL.PERS/home.img"; echo a >"$m/MINE.sh"
mine() { [ "$(cat "$m/1APPCFG.TXT" "$m/1APPL.PERS/home.img" "$m/MINE.sh" | tr '\n' ' ')" = "APP=MINE.sh save a " ] && [ ! -e "$m/1app.new" ] && [ ! -e "$m/1app.old" ]; }

"$update" "$t/other.zip" "$m" >/dev/null 2>&1; check "refuses a wrong zip" "[ $? -ne 0 ] && mine && grep -q old '$m/1app/vmlinuz'"
"$update" "$t/broken.zip" "$m" >/dev/null 2>&1; check "damaged update changes nothing" "[ $? -ne 0 ] && mine && grep -q old '$m/1app/vmlinuz'"
"$update" "$t/good.zip" "$m" >"$t/out" 2>&1; check "updates" "[ $? -eq 0 ] && mine && grep -q '2.0' '$m/1app/vmlinuz' && grep -q 'VERSION=2.0' '$m/1APPL.VER' && grep -q '2.0' '$m/EFI/debian/grub.cfg'"
check "reports progress" "grep -qx 'PROGRESS 100' '$t/out' && grep -q '1app Linux 2.0' '$t/out'"
mv "$m/1app" "$m/1app.old"; "$update" "$t/good.zip" "$m" >/dev/null 2>&1; check "repairs an interrupted update" "[ $? -eq 0 ] && mine && [ -f '$m/1app/vmlinuz' ]"
dd if=/dev/zero of="$m/full" bs=1m count=30 2>/dev/null
"$update" "$t/good.zip" "$m" >"$t/out" 2>&1; check "full stick changes nothing" "[ $? -ne 0 ] && mine && grep -q 'free space' '$t/out' && [ -f '$m/1app/vmlinuz' ]"
exit $bad
