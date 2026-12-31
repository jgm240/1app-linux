# syntax=docker/dockerfile:1

# ---- The system that boots ----
FROM --platform=linux/amd64 debian:trixie AS rootfs
ENV DEBIAN_FRONTEND=noninteractive
RUN sed -i 's/^Components: .*/Components: main contrib non-free non-free-firmware/' /etc/apt/sources.list.d/debian.sources \
 && apt-get update
# The cache mount keeps downloaded packages, so a repeated build does not fetch them again.
RUN --mount=type=cache,target=/var/cache/apt/archives,sharing=locked \
    echo 'Acquire::Retries "5";' >/etc/apt/apt.conf.d/80retries \
 && echo 'Binary::apt::APT::Keep-Downloaded-Packages "true"; APT::Keep-Downloaded-Packages "true";' >/etc/apt/apt.conf.d/zz-keep \
 && rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get install -y --no-install-recommends \
    # boot and base system
    linux-image-amd64 live-boot live-boot-initramfs-tools initramfs-tools zstd \
    systemd-sysv systemd-timesyncd libpam-systemd dbus-user-session polkitd udev kmod \
    sudo e2fsprogs mount ca-certificates curl wget less nano procps psmisc iproute2 iputils-ping file unzip xz-utils tzdata \
    # hardware
    firmware-linux firmware-iwlwifi firmware-realtek firmware-atheros firmware-brcm80211 \
    firmware-mediatek firmware-intel-graphics firmware-nvidia-graphics firmware-sof-signed \
    intel-microcode amd64-microcode \
    network-manager wpasupplicant \
    # X
    xserver-xorg xserver-xorg-input-libinput xinit x11-xserver-utils x11-utils x11-xkb-utils \
    xauth xterm openbox xdg-utils xdg-user-dirs xclip \
    libgl1-mesa-dri libglx-mesa0 libegl1 libgles2 libgbm1 mesa-vulkan-drivers libvulkan1 \
    # GTK, Qt and what scripts use to show windows
    libgtk2.0-0t64 libgtk-3-0t64 libgtk-4-1 libadwaita-1-0 gir1.2-gtk-3.0 gir1.2-gtk-4.0 \
    python3 python3-gi python3-tk zenity adwaita-icon-theme gsettings-desktop-schemas librsvg2-common \
    dconf-gsettings-backend libqt5widgets5t64 libqt6widgets6 qt6-qpa-plugins \
    # what AppImages expect from the host
    libfuse2t64 fuse3 libnss3 libasound2t64 libcups2t64 libxss1 libxtst6 libsecret-1-0 libnotify4 \
    libxcb-cursor0 libxcb-xinerama0 libxcb-icccm4 libxcb-keysyms1 libxcb-xkb1 libxkbcommon-x11-0 \
    libopengl0 libglu1-mesa libsdl2-2.0-0 \
    # sound and fonts
    pipewire pipewire-pulse pipewire-alsa wireplumber alsa-utils \
    fonts-dejavu fonts-liberation fonts-noto-core fonts-noto-color-emoji \
 && rm -f /usr/sbin/policy-rc.d /etc/apt/apt.conf.d/zz-keep
RUN useradd -m -s /bin/bash -G video,audio,input,render,netdev,plugdev app \
 && sed -i -e 's/^PRETTY_NAME=.*/PRETTY_NAME="1app Linux"/' -e 's/^NAME=.*/NAME="1app Linux"/' /usr/lib/os-release \
 && systemctl set-default multi-user.target \
 && systemctl mask NetworkManager-wait-online.service apt-daily.timer apt-daily-upgrade.timer \
      sleep.target suspend.target hibernate.target \
 && mkdir -p /out && cp /boot/vmlinuz-* /out/vmlinuz && cp /boot/initrd.img-* /out/initrd.img
COPY rootfs/ /
RUN systemctl enable 1app-persist.service && chown root:root /etc/sudoers.d/app && visudo -cq

# ---- Compress it (native speed) ----
FROM debian:trixie AS squash
RUN apt-get update && apt-get install -y --no-install-recommends squashfs-tools
RUN --mount=type=bind,from=rootfs,target=/rootfs \
    mksquashfs /rootfs /filesystem.squashfs -comp zstd -Xcompression-level 15 -no-progress \
      -e /rootfs/out /rootfs/.dockerenv /rootfs/boot /rootfs/var/lib/apt/lists

# ---- Put the USB stick together ----
FROM --platform=linux/amd64 debian:trixie AS image
RUN apt-get update && apt-get install -y --no-install-recommends \
    syslinux syslinux-common mtools dosfstools e2fsprogs fdisk gzip zip shim-signed grub-efi-amd64-signed
COPY stick/ /stick/
COPY --from=rootfs /out/ /stick/1app/
COPY --from=squash /filesystem.squashfs /stick/1app/
COPY boot/grub.cfg /stick/EFI/debian/grub.cfg
COPY boot/syslinux.cfg /stick/syslinux.cfg
COPY boot/make-image.sh VERSION /
ARG SIZE_MB=6144
ARG PERS_MB=3072
RUN mkdir -p /stick/EFI/BOOT \
 && cp /usr/lib/shim/shimx64.efi.signed /stick/EFI/BOOT/BOOTX64.EFI \
 && cp /usr/lib/grub/x86_64-efi-signed/grubx64.efi.signed /stick/EFI/BOOT/grubx64.efi \
 && cp /usr/lib/shim/mmx64.efi.signed /stick/EFI/BOOT/mmx64.efi \
 && printf 'VERSION=%s\r\n' "$(cat /VERSION)" >/stick/1APPL.VER \
 && mkdir /export && cd /stick \
 && find 1app EFI syslinux.cfg 1APPL.VER -type f | sort | xargs sha256sum >/SHA256SUMS \
 && zip -q0 /export/1app-update.zip $(find 1app EFI syslinux.cfg 1APPL.VER -type f | sort) && zip -qj0 /export/1app-update.zip /SHA256SUMS \
 && /make-image.sh "$SIZE_MB" "$PERS_MB" /tmp/i.img \
 && gzip -1 </tmp/i.img >/export/1app-linux.img.gz && rm /tmp/i.img

FROM scratch
COPY --from=image /export/ /
