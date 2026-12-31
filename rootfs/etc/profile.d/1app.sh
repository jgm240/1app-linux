# Without a UTF-8 locale, GTK programs reject text such as umlauts.
export LANG=C.UTF-8

# tty1 logs in automatically; go straight to the app.
if [ "$USER" = app ] && [ -z "$DISPLAY" ] && [ "$(tty)" = /dev/tty1 ]; then
    startx /etc/1app-xinitrc -- vt1 -keeptty >/tmp/startx.log 2>&1
    # X only comes back here if it failed.
    clear
    echo "1app Linux could not start the graphical screen:"
    grep -E '\(EE\)' /tmp/startx.log | head -n 15
    echo "Retrying in 15 seconds. The boot menu has a safe graphics entry."
    sleep 15
    exit
fi
