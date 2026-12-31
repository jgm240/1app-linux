#!/bin/bash
# Assembles the bootable image from /stick. Needs no root or loop devices.
set -euo pipefail
size_mb=$1 pers_mb=$2 out=$3      # pers_mb: at most 4095, the FAT32 file limit
start=2048                                   # partition start, in sectors
sectors=$(( size_mb * 2048 ))
truncate -s "${size_mb}M" "$out"
# One FAT32 partition for everything, so Windows and macOS show the files.
echo "start=$start, size=$(( sectors - start )), type=c, bootable" | sfdisk -q --label dos "$out"
mkfs.fat -F 32 -n 1APPLINUX --offset $start "$out" $(( (sectors - start) / 2 )) >/dev/null
# Empty storage for saved files; see rootfs/usr/local/bin/1app-persist
mkdir -p /stick/1APPL.PERS
truncate -s "${pers_mb}M" /stick/1APPL.PERS/home.img
mkfs.ext4 -q -F -m 0 /stick/1APPL.PERS/home.img
export MTOOLS_SKIP_CHECK=1
mcopy -s -i "$out@@$(( start * 512 ))" /stick/* ::
# Legacy BIOS boot; UEFI uses EFI/BOOT/BOOTX64.EFI.
syslinux --install --offset $(( start * 512 )) "$out"
dd if=/usr/lib/syslinux/mbr/mbr.bin of="$out" conv=notrunc bs=440 count=1 status=none
