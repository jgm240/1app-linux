# 1app Linux

A small Linux (Debian 13, 64-bit PC) that boots from a USB stick and starts one program: the `.sh`, `.AppImage` or `.OALP` file named in `1APPCFG.TXT` on that stick.

## Make a stick

1. Download `1app-linux.img.gz` from the [latest release](https://github.com/jgm240/1app-linux/releases/latest).
2. Write that file to a USB stick of 8 GB or more with [balenaEtcher](https://etcher.balena.io). This erases the stick.
3. Plug the stick in again. It shows up as `1APPLINUX` on Windows, macOS and Linux.
4. Copy your `.sh` or `.AppImage` file onto it and set `APP=` in `1APPCFG.TXT`.
5. Boot the PC from the stick.

The image is 6 GB, whatever the size of the stick. For more room, build your own with `SIZE_MB=14000 PERS_MB=4095 ./build.sh`.

## Update a stick

`1APPL.VER` on the stick shows its version. To update, plug the stick into a Mac and click **Stick…** in oalpEditor. It gets the newest version from GitHub. Your settings, programs and saved files stay.

Without oalpEditor: download `1app-update.zip` and run `oalpEditor/update-stick.sh 1app-update.zip /Volumes/1APPLINUX`. The stick needs about 900 MB of free space for the update.

## Saved files: 1APPL.PERS

Everything the program stores in its home folder (`/home/app`) is kept, for example the Minecraft files a launcher downloads into `~/.minecraft`. Everything outside the home folder is reset at shutdown.

- The files are inside `1APPL.PERS/home.img`, a Linux (ext4) disk file, because FAT32 cannot store symlinks and permissions. Windows and macOS show only that one file. Copy it to make a backup.
- It holds 3 GB by default. `PERS_MB` changes that, up to 4095 (the FAT32 file limit).
- To start fresh, delete `home.img`. A new one is made at the next boot, which can take a few minutes.
- To save nothing, delete the whole `1APPL.PERS` folder.

## 1APPCFG.TXT

Edit this file with any text editor, or as a form in oalpEditor (**Stick…**).

| Setting | Meaning |
|---|---|
| `APP` | Program to start. If empty, the only `.sh`/`.AppImage`/`.OALP` at the top level of the stick is used. |
| `APP=FIRSTSH` | Starts the first `.sh` file at the top level, by name (A to Z). |
| `APP=FIRSTAPPIMG` | The same for `.AppImage` files. |
| `ARGS` | Arguments for a `.sh` or `.AppImage`. Quotes work. |
| `ONEXIT` | `poweroff` (default) or `restart` when the program is closed. |
| `KEYBOARD` | Keyboard layout, e.g. `de`. |
| `TIMEZONE` | e.g. `Europe/Berlin`. |
| `WIFI_SSID`, `WIFI_PASSWORD` | Wi-Fi to join. Wired network needs no setup. |

## .OALP files

`.OALP` is a small language for start menus and simple programs. Set `APP=MENU.OALP` to start one. [OALP.md](OALP.md) explains all commands.

**oalpEditor** is a Mac app for writing them, as text or with blocks. Download `oalpEditor.zip` from the [latest release](https://github.com/jgm240/1app-linux/releases/latest).

## Good to know

- The first time you open oalpEditor, macOS may block it because it is not notarized by Apple. Allow it in System Settings > Privacy & Security.
- Shut down by closing the program rather than pulling the stick, or the last saved files may be lost.
- The program runs as user `app`, which can use `sudo` without a password. Only run programs you trust.
- A `.sh` file should wait for the program it starts. When the script ends, the PC shuts down.
- AppImages must be the x86_64 version.
- If the program fails, its last messages are shown on screen. The full log is `/tmp/1app.log`.
- Known issue: in virtual machines, and possibly on PCs without a supported graphics driver, a new window can stay invisible until you move the mouse.
- If the screen stays black, press Esc (UEFI) or hold Shift (older BIOS) at startup and choose safe graphics.

## Build it yourself

| Command | Result |
|---|---|
| `./build.sh` (needs Docker) | `out/1app-linux.img.gz` and `out/1app-update.zip` |
| `oalpEditor/build-app.sh` (needs Xcode or its command line tools) | `out/oalpEditor.app` |
| `python3 tests/test_oalp.py` | Tests the OALP language |
| `python3 tests/test_editor.py` (needs Node) | Tests that oalpEditor and the real language agree |
| `tests/test_update.sh` (macOS) | Tests the stick updater |
| `tests/test_config.sh` (needs Node and Docker) | Tests that oalpEditor and 1app Linux read the same settings |

The version number is in `VERSION`. The image contains Debian 13 packages, which keep their own licenses.
