# The OALP language

A `.OALP` file is a text file on the 1app Linux stick. Set `APP=MENU.OALP` in `1APPCFG.TXT` to start it.

```
picker(appimage;exit) {
if exit do exit(poweroff)
if appimage do cmd(chmod +x App.AppImage)  launch App.AppImage
} exit(poweroff)
```

## On the screen

| Command | What it does |
|---|---|
| `picker(a;b;c) { ... }` | Full-screen menu with one button per option. |
| `window("Text"; buttons:A B; exitButtonShown:true) { ... }` | Message box. The `{ }` part is optional. |
| `input(name; "Question?")` | Asks for text and saves it in the variable `name`. Settings: `default:"Jo"`, `number:true` (only accepts numbers), `hidden:true` (for passwords). |
| `slider(name; "Text"; from:0; to:100; default:50)` | Saves the chosen number. |
| `checkbox(name; "Text"; default:true)` | Saves `true` or `false`. |
| `file(name; "Choose a game"; type:AppImage)` | Lets you choose a file next to the `.OALP` file. `type:` is `AppImage`, `sh` or `all`. |
| `notify("Text"; seconds:3)` | Shows a message that disappears by itself. |

- Texts need straight quotes (`"`). `\n` starts a new line, `\"` is a quote and `\{` is a bracket.
- `{ }` inside a text shows a value: `window("Hello {name}, that makes {50*10}")`.
- Buttons are separated by spaces. Names with spaces need quotes: `buttons:"Play now" No`. Without `buttons:` there is one OK button.
- The Exit button ends the program. Use `if exit do ...` in the `{ }` to do something else.

## Logic

| Command | What it does |
|---|---|
| `if X do ...` | Runs the rest of the line if X is true. |
| `ifnot X do ...` | Runs it if X is not true. |
| `else do ...` | Directly after an `if` or `ifnot`: runs in the other case. |
| `set name = value` | Saves a value in a variable. |
| `loop 3 do ...` | Runs the rest of the line 3 times. |
| `while X do ...` | Runs the rest of the line as long as X is true. |
| `break` | Leaves the loop. |
| `wait(2)` | Waits 2 seconds. |
| `breakpoint menu` | Marks a place in the program with a name. |
| `gotobp menu` | Jumps to that breakpoint, forwards or back. |

X is an option of the picker or window around it, or a condition such as `age > 17`.

For more than one line, use brackets: `if X do {` ... `}`. This also works for `else`, `loop` and `while`. The older forms `repeat(3) { ... }` and `while(X) { ... }` do the same.

`gotobp` works from inside any `{ }`, but it cannot jump into a `{ }` it is not already in. Every breakpoint needs its own name.

**Values:** numbers (`50`, `1.5`), `"text"`, `true`, `false`, variables and `random(1;6)`.

| | |
|---|---|
| Math | `+` `-` `*` `/` `%` (remainder) and `( )` |
| Compare | `=` `!=` `<` `>` `<=` `>=` |
| Combine | `and` `or` `not` |

`+` joins if one side is text: `"Level " + 3`.

## Data

| Command | What it does |
|---|---|
| `time(name; 24h)` | Saves the time in a variable: `24h` gives `14:05`, `12h` gives `2:05 PM`. |
| `date(name; DMY)` | Saves the date: `DMY` gives `31.12.2026`, `MDY` gives `12/31/2026`, `YMD` gives `2026-12-31`. |
| `save(name)` | Keeps the variable for the next start, in `1APPL.PERS`. Each program has its own saved values. |
| `load(name; default:0)` | Gets it back. `default:` is used if nothing was saved yet. |
| `exists(name; "App.AppImage")` | Saves `true` if the file is on the stick, otherwise `false`. |
| `output(name; command)` | Runs a shell command and saves what it prints. |

Time and date use `TIMEZONE` from `1APPCFG.TXT`.

## Actions

| Command | What it does |
|---|---|
| `launch File.AppImage` | Starts a `.sh` or `.AppImage` and waits until it is closed. `launch {game}` uses a variable. |
| `launch("My Game.AppImage" --option)` | With arguments, or with spaces in the name. |
| `cmd(...)` | Runs a shell command. Variables are available as `$name`. If it fails, the program carries on. |
| `dropToConsole` | Opens a Linux console in the folder of the `.OALP` file. Type `exit` to go back; the program then carries on. |
| `exit(poweroff)` | Shuts down the PC. |
| `exit(restart)` | Starts the `.OALP` file again. |
| `# ...` | Comment. |

If the file ends without `exit(...)`, `ONEXIT` in `1APPCFG.TXT` decides what happens. Mistakes are shown on screen with their line number, before anything runs.

## Example

```
file(game; "What do you want to play?"; type:AppImage)
input(minutes; "How many minutes until bedtime?"; number:true)
if minutes < 10 do {
  window("Only {minutes} minutes left. Play anyway?"; buttons:Yes No) {
    if No do exit(poweroff)
  }
}
launch {game}
exit(restart)
```

A menu that comes back after each program and counts the starts:

```
load(starts; default:0)
breakpoint menu
time(now; 24h)
picker(Play;Time;Shut down) {
  if Time do {
    window("It is {now}. Programs started: {starts}")
    gotobp menu
  }
  if Shut down do exit(poweroff)
}
set starts = starts + 1
save(starts)
launch App.AppImage
gotobp menu
```
