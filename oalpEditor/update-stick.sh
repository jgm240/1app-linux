#!/bin/bash
# Updates the system on a 1app Linux stick. Settings, programs and saved files stay.
# Usage: update-stick.sh 1app-update.zip /Volumes/1APPLINUX
# Prints "PROGRESS <percent>" lines and messages for oalpEditor.
set -euo pipefail
export COPYFILE_DISABLE=1
fail() { echo "$1" >&2; exit 1; }

[ $# -eq 2 ] || fail "Usage: update-stick.sh 1app-update.zip /Volumes/STICK"
zip=$1 stick=${2%/}
[ -f "$zip" ] || fail "The update file was not found."
[ -d "$stick" ] && [ "$stick" != "" ] || fail "The stick was not found."
[ -f "$stick/1APPCFG.TXT" ] && { [ -d "$stick/1app" ] || [ -d "$stick/1app.old" ]; } ||
    fail "This is not a 1app Linux stick: $stick"
list=$(/usr/bin/tar -tf "$zip" 2>/dev/null) || fail "The update file is damaged."
for f in 1APPL.VER SHA256SUMS 1app/vmlinuz 1app/initrd.img 1app/filesystem.squashfs EFI/BOOT/BOOTX64.EFI; do
    grep -qxF "$f" <<<"$list" || fail "This is not a 1app Linux update: $f is missing."
done
if grep -qE '(^|/)\.\.(/|$)|^/' <<<"$list"; then fail "The update file is not safe to unpack."; fi

# Everything is unpacked next to the old system and checked before anything is replaced.
new=$stick/1app.new
swapping=
cleanup() { [ -n "$swapping" ] || rm -rf "$new"; }
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
rm -rf "$new"
# An update that was interrupted halfway: put the old system back first.
if [ ! -d "$stick/1app" ]; then mv "$stick/1app.old" "$stick/1app"; fi
rm -rf "$stick/1app.old"

need=$(( $(stat -f %z "$zip") / 1048576 + 16 ))
free=$(df -m "$stick" | awk 'NR==2 { print $4 }')
[ "$free" -ge "$need" ] || fail "The stick needs $need MB of free space for the update, but has only $free MB."

echo "Copying the new system"
mkdir "$new"
/usr/bin/tar -xf "$zip" -C "$new" &
job=$!
while kill -0 "$job" 2>/dev/null; do
    echo "PROGRESS $(( $(du -sm "$new" 2>/dev/null | cut -f1) * 80 / need ))"
    sleep 1
done
wait "$job" || fail "The update could not be copied to the stick."
sync
echo "PROGRESS 80"
echo "Checking the copy"
(cd "$new" && shasum -a 256 -c --quiet SHA256SUMS) || fail "The copy on the stick is damaged. The old system is unchanged."
echo "PROGRESS 95"

echo "Switching to the new system"
trap '' INT TERM HUP
swapping=1
mv "$stick/1app" "$stick/1app.old"
mv "$new/1app" "$stick/1app"
mkdir -p "$stick/EFI/BOOT" "$stick/EFI/debian"
for f in EFI/BOOT/BOOTX64.EFI EFI/BOOT/grubx64.efi EFI/BOOT/mmx64.efi EFI/debian/grub.cfg syslinux.cfg 1APPL.VER; do
    [ -f "$new/$f" ] && mv -f "$new/$f" "$stick/$f"
done
sync
rm -rf "$new" "$stick/1app.old"
sync
echo "PROGRESS 100"
echo "Done: $(sed -n 's/^VERSION=/1app Linux /p' "$stick/1APPL.VER")"
