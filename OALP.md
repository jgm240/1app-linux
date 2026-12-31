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
| `repeat(5) { ... }` | Runs the lines 5 times. |
| `while(X) { ... }` | Runs the lines as long as X is true. |
| `break` | Leaves the loop. |
| `wait(2)` | Waits 2 seconds. |

X is an option of the picker or window around it, or a condition such as `age > 17`.

For more than one line, use brackets: `if X do {` ... `}`.

**Values:** numbers (`50`, `1.5`), `"text"`, `true`, `false`, variables and `random(1;6)`.

| | |
|---|---|
| Math | `+` `-` `*` `/` `%` (remainder) and `( )` |
| Compare | `=` `!=` `<` `>` `<=` `>=` |
| Combine | `and` `or` `not` |

`+` joins if one side is text: `"Level " + 3`.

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
