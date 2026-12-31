"""Run with: python3 tests/test_oalp.py"""
import contextlib, importlib.util, io, os, tempfile, unittest
from importlib.machinery import SourceFileLoader
from unittest import mock

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../rootfs/usr/local/bin/1app-oalp")
loader = SourceFileLoader("oalp", PATH)
loader.path = PATH
oalp = importlib.util.module_from_spec(importlib.util.spec_from_loader("oalp", loader))
import sys; sys.dont_write_bytecode = True
loader.exec_module(oalp)

SAMPLE = """picker(appimage;exit) {
if exit do exit(poweroff)
if appimage do cmd(chmod +x App.AppImage)  launch App.AppImage
} exit(poweroff)
"""


class Test(unittest.TestCase):
    def go(self, text, *choices, files=()):
        """Returns (exit status, stderr, lines the programs wrote)."""
        with tempfile.TemporaryDirectory() as d:
            for name, body in dict(files).items():
                with open(os.path.join(d, name), "w") as f:
                    f.write("#!/bin/bash\n" + body)
                os.chmod(f.name, 0o755)
            script = os.path.join(d, "M.OALP")
            with open(script, "wb") as f:
                f.write(text.encode())
            err, old = io.StringIO(), os.getcwd()
            with mock.patch.object(oalp, "pick", side_effect=choices), \
                 mock.patch.dict(os.environ, HOME=d), \
                 mock.patch.object(oalp, "show_window", side_effect=choices) as self.window, \
                 mock.patch.object(oalp, "ask_text", side_effect=choices), \
                 mock.patch.object(oalp, "ask_slider", side_effect=choices) as self.slider, \
                 mock.patch.object(oalp, "ask_checkbox", side_effect=choices), \
                 mock.patch.object(oalp.sys, "argv", ["x", script]), contextlib.redirect_stderr(err):
                try:
                    status = oalp.main()
                finally:
                    os.chdir(old)
            log = os.path.join(d, "log")
            lines = []
            if os.path.exists(log):
                with open(log) as f:
                    lines = f.read().splitlines()
            return status, err.getvalue(), lines

    APP = {"App.AppImage": 'echo "app:$*" >>log'}

    def test_sample(self):
        self.assertEqual(self.go(SAMPLE, "exit", files=self.APP), (100, "", []))
        self.assertEqual(self.go(SAMPLE, "appimage", files=self.APP), (100, "", ["app:"]))
        self.assertEqual(self.go(SAMPLE, None, files=self.APP), (100, "", []))

    def test_windows_file(self):
        self.assertEqual(self.go("\ufeff" + SAMPLE.replace("\n", "\r\n"), "appimage", files=self.APP)[0::2], (100, ["app:"]))

    def test_failing_cmd_carries_on(self):
        status, err, log = self.go("cmd(false) launch App.AppImage", files=self.APP)
        self.assertEqual((status, log), (0, ["app:"]))
        self.assertIn("returned 1", err)

    def test_cmd_brackets_and_quotes(self):
        self.assertEqual(self.go('cmd(echo $(echo a) ")" \')\' >>log) cmd(echo b >>log)')[2], ["a ) )", "b"])

    def test_launch_forms(self):
        files = {"My App.sh": 'echo "$#:$2" >>log'}
        self.assertEqual(self.go('launch "My App.sh"', files=files)[2], ["0:"])
        self.assertEqual(self.go('launch("My App.sh" -a "b c") # x', files=files)[2], ["2:b c"])

    def test_nested_labels_restart(self):
        text = "picker(Play it, don't wait;b) {\nif Play it, don't wait do picker(x;y) {\n if y do exit(restart)\n}\n}\nexit(poweroff)"
        self.assertEqual(self.go(text, "Play it, don't wait", "y")[0], 101)
        self.assertEqual(self.go(text, "Play it, don't wait", "x")[0], 100)
        self.assertEqual(self.go(text, "b")[0], 100)

    WINDOW = 'window("This is a window"; buttons:Option1 Option2; exitButtonShown: true)'

    def test_window(self):
        body = " {\nif Option1 do cmd(echo 1 >>log)\nif Option2 do exit(restart)\n}\ncmd(echo after >>log)"
        self.assertEqual(self.go(self.WINDOW + body, "Option1"), (0, "", ["1", "after"]))
        self.window.assert_called_once_with("This is a window", ["Option1", "Option2"], True)
        self.assertEqual(self.go(self.WINDOW + body, "Option2"), (101, "", []))
        self.assertEqual(self.go(self.WINDOW + body, "exit"), (0, "", []))
        self.assertEqual(self.go(self.WINDOW + " { if exit do exit(poweroff)\n}", "exit"), (100, "", []))

    def test_window_without_block(self):
        self.assertEqual(self.go(self.WINDOW + "\nexit(poweroff)", "Option1")[0], 100)
        self.assertEqual(self.go('window("a;b) \\"c\\"\\nd: Don\'t")', "OK")[0], 0)
        self.window.assert_called_once_with('a;b) "c"\nd: Don\'t', ["OK"], False)
        self.go('window("x"; buttons:"Play now" No)', "No")
        self.window.assert_called_once_with("x", ["Play now", "No"], False)

    def test_window_inside_picker(self):
        text = 'picker(a;b) {\nif a do window("Sure?"; buttons:Yes No) {\nif Yes do exit(restart)\n}\n} exit(poweroff)'
        tree = oalp.Parser(text).program()
        self.assertEqual(tree[0]["body"][0]["body"][0]["t"], "window")

    def test_errors(self):
        for text, want in {
            "\nfoo": 'line 2: "foo" is not a command',
            "picker(a;b) {\nif c do exit(poweroff)\n}": 'line 2: "c" is not one of',
            "picker(a;b) {": "line 1: this picker is missing",
            "picker(a;b)\nexit(poweroff)": 'followed by "{"',
            "picker(a;;b) {}": "empty option",
            "picker(a) {\nif a do\n}": "line 2: nothing to do",
            "picker(a) {\nif a exit(poweroff)\n}": "line 2",
            "if a do exit(poweroff)": '"a" is not set anywhere',
            "if (1 do exit(poweroff)": "missing its closing",
            "set if = 3": "part of the language",
            "set a-b = 3": "cannot be a variable name",
            "set a 3": "must look like",
            "set a = ": "expected a number",
            "set a = 1\nset b = a * c": 'line 2: "c" is not set anywhere',
            "else do exit(poweroff)": "must come right after",
            "break": "only works inside",
            "repeat(3)": 'followed by "{"',
            "repeat() {}": "needs a value",
            "loop(3)": 'loop(...) must be followed by "{"',
            "loop 3": "must look like: loop 3 do",
            "loop do break": "must look like: loop 3 do",
            "while": "must look like: while something do",
            "loop 3 do": "nothing to do",
            "while x do break": '"x" is not set anywhere',
            'loop "x" do break': '"x" is not a number',
            "loop 3 do {\nbreak": 'missing its closing "}"',
            "wait(1 2)": 'cannot understand "2"',
            'input("x")': "needs a variable name first",
            'input(a)': "straight quotes",
            'input(a; "x"; number:7)': "true or false",
            'file(a; "x"; type:exe)': "must be AppImage",
            'notify("{1")': 'needs a closing "}"',
            "set a = random(1)": "random must look like",
            "time()": "needs a variable name first",
            "time(t; 13h)": "use 24h or 12h",
            "date(d; x)": "use YMD or DMY or MDY",
            "time(if)": "part of the language",
            "breakpoint": "needs a name",
            "breakpoint a-b": "needs a name",
            "gotobp x": 'there is no breakpoint "x"',
            "breakpoint x\nbreakpoint x": "line 2: there are two breakpoints",
            "gotobp x\nrepeat(2) {\nbreakpoint x\n}": "line 1: breakpoint \"x\" is inside",
            "save(x)": '"x" is not set anywhere',
            "save(1)": "save needs a variable name",
            "if false do set x = 1\nsave(x)": "has no value yet",
            "load(x; y:1)": "use default:0",
            "output(x)": "must look like",
            'exists(x; "a"; b:c)': 'does not understand "b:c"',
            "set a = 1/0": "cannot divide by 0",
            'set a = "x" * 2': '"x" is not a number',
            "if false do set a = 1\nset b = a": 'line 2: "a" has no value yet',
            'set f = "x.exe"\nlaunch {f}': "not x.exe",
            "}": "without a matching",
            "cmd(echo": "missing its closing",
            "exit(now)": "exit(now) is unknown",
            "window(Hello)": "straight quotes",
            "window(\u201cHello\u201d)": "straight quotes",
            "window()": "straight quotes",
            'window("x"; colour:red)': 'does not understand "colour:red"',
            'window("x"; exitButtonShown:maybe)': "must be true or false",
            'window("x"; buttons:)': "at least one name",
            'window("x"; buttons:exit; exitButtonShown:true)': "cannot be called",
            'window("x"; buttons:A B) {\nif C do exit(poweroff)\n}': 'line 2: "C" is not one of',
            'window("x"; buttons:A) {\nif exit do exit(poweroff)\n}': 'line 2: "exit" is not one of',
            "launch": "needs a file name",
            "launch x.exe": "not x.exe",
            "launch gone.sh": "gone.sh is not on the USB stick",
        }.items():
            with self.subTest(text):
                status, err, _ = self.go(text)
                self.assertEqual(status, 1)
                self.assertIn(want, err)

    def show(self, setup, value):
        status, err, log = self.go(setup + '\nset r = ' + value + '\ncmd(echo "$r" >>log)')
        self.assertEqual((status, err), (0, ""), value)
        return log[0]

    def test_math_and_logic(self):
        for value, want in {
            "50*10": "500", "2+3*4": "14", "(2+3)*4": "20", "10/4": "2.5", "7%3": "1", "-2*-3": "6",
            "10-2-3": "5", "1.5+1.5": "3", "0.1+0.2": "0.3", '"a"+1': "a1", 'n+1': "6", 't*2': "14",
            't+1': "71", "5 = 5": "true", 't = 7': "true", '"a" != "b"': "true", "2 < 10": "true",
            "2 >= 3": "false", "not 1 = 2": "true", "true and false or true": "true",
            "true or missing": "true", '"{n*2} {t}\\{"': "10 7{", "random(3;3)": "3",
        }.items():
            with self.subTest(value):
                self.assertEqual(self.show('if false do set missing = 1\nset n = 5\nset t = "7"', value), want)

    def test_if_else(self):
        for text, want in {
            "ifnot x = 2 do cmd(echo a >>log)": ["a"],
            "if x = 2 do cmd(echo a >>log)\nelse do cmd(echo b >>log)": ["b"],
            "if x = 2 do cmd(echo a >>log) else do cmd(echo b >>log)": ["b"],
            "if x do {\n cmd(echo a >>log)\n # c\n cmd(echo b >>log)\n}\nelse do {\n}": ["a", "b"],
            "if x do if x = 2 do cmd(echo a >>log) else do cmd(echo b >>log)": ["b"],
        }.items():
            with self.subTest(text):
                self.assertEqual(self.go("set x = 1\n" + text), (0, "", want))

    def test_ifnot_option(self):
        text = "picker(a;b) {\nifnot a do cmd(echo not a >>log)\nelse do cmd(echo a >>log)\n}"
        self.assertEqual(self.go(text, "a")[2], ["a"])
        self.assertEqual(self.go(text, "b")[2], ["not a"])

    def test_loops(self):
        self.assertEqual(self.go("set i = 0\nrepeat(3) {\nset i = i + 1\ncmd(echo $i >>log)\n}")[2], ["1", "2", "3"])
        self.assertEqual(self.go("set i = 0\nwhile(true) {\nset i = i + 1\nif i = 4 do break\n}\ncmd(echo $i >>log)")[2], ["4"])
        self.assertEqual(self.go("while(true) {\npicker(a;b) {\nif b do break\n}\n}\nexit(restart)", "a", "a", "b")[0], 101)

    def test_loop_and_while_do(self):
        count = "set i = 0\n%s\ncmd(echo $i >>log)"
        for text, want in {
            "loop 3 do set i = i + 1": "3", "LOOP 2*2 do set i = i + 1": "4", "loop (1+1)*2 do set i = i + 1": "4",
            "loop (3) do set i = i + 1": "3", "loop 3 do {\nset i = i + 1\nif i = 2 do break\n}": "2", "loop(3) {\nset i = i + 1\n}": "3",
            "repeat 3 do set i = i + 1": "3", "loop 0 do set i = 9": "0", "loop 2 do loop 3 do set i = i + 1": "6",
            "while i < 5 do set i = i + 1": "5", "while (i < 5) and true do set i = i + 2": "6", "while not i = 3 do {\nset i = i + 1\n}": "3",
            "while(i < 4) {\nset i = i + 1\n}": "4", "while true do set i = i + 1 if i > 6 do break": "7",
            "if i = 1 do loop 3 do set i = 5 else do set i = 8": "8", 'while i != "x do" do set i = "x do"': "x do",
            "set loop = 2\nloop loop do set i = i + 1": "2",
        }.items():
            with self.subTest(text):
                self.assertEqual(self.go(count % text), (0, "", [want]))
        self.assertEqual(self.go("picker(a;b) {\nloop 2 do if a do cmd(echo x >>log)\n}", "a")[2], ["x", "x"])

    def test_questions(self):
        self.assertEqual(self.go('input(n; "Name?"; default:"x")\ncmd(echo "$n" >>log)', "Zoë; rm")[2], ["Zoë; rm"])
        self.assertEqual(self.go('slider(v; "Volume"; from:0; to:10*2; default:99)\nif v > 5 do cmd(echo loud >>log)', 7.0)[2], ["loud"])
        self.slider.assert_called_once_with("Volume", 0.0, 20.0, 20.0)
        self.assertEqual(self.go('checkbox(c; "Sure?")\nifnot c do cmd(echo no >>log)', False)[2], ["no"])
        self.assertEqual(self.go('file(f; "Game?"; type:AppImage)\nlaunch {f}', "App.AppImage", files=self.APP)[2], ["app:"])
        self.assertIn("no files to choose", self.go('file(f; "?"; type:sh)')[1])

    def test_time_and_date(self):
        import time
        at = lambda h, m: time.struct_time((2026, 3, 9, h, m, 0, 0, 68, 0))
        for form, h, want in (("24h", 9, "09:05"), ("12h", 9, "9:05 AM"), ("12h", 0, "12:05 AM"), ("12h", 12, "12:05 PM"), ("12h", 23, "11:05 PM")):
            self.assertEqual(oalp.clock("time", form, at(h, 5)), want)
        self.assertEqual([oalp.clock("date", f, at(1, 1)) for f in ("YMD", "DMY", "MDY")], ["2026-03-09", "09.03.2026", "03/09/2026"])
        log = self.go('time(time)\ntime(t; 12H)\ndate(date;DMY)\ncmd(echo "$time|$t|$date" >>log)')[2]
        self.assertRegex(log[0], r"^\d\d:\d\d\|\d+:\d\d [AP]M\|\d\d\.\d\d\.\d{4}$")

    def test_breakpoints(self):
        self.assertEqual(self.go("set i = 0\nbreakpoint again\nset i = i + 1\ncmd(echo $i >>log)\nif i < 3 do gotobp again\ncmd(echo end >>log)")[2], ["1", "2", "3", "end"])
        self.assertEqual(self.go("gotobp end\ncmd(echo no >>log)\nbreakpoint end")[2], [])
        menu = "breakpoint menu\npicker(a;b) {\nif a do gotobp menu\nif b do repeat(5) {\ngotobp out\n}\n}\ncmd(echo no >>log)\nbreakpoint out # x\nexit(restart)"
        self.assertEqual(self.go(menu, "a", "a", "b"), (101, "", []))
        self.assertEqual(self.go("repeat(2) {\nset x = 1\ngotobp skip\ncmd(echo no >>log)\nbreakpoint skip\ncmd(echo yes >>log)\n}")[2], ["yes", "yes"])

    def test_save_and_load(self):
        self.assertEqual(self.go('load(n; default:5)\nload(t)\nset n = n * 2\nset t = "ä"\nset b = true\nsave(n) save(t) save(b)\nset n = 0\nset t = 0\n'
                                 'load(n)\nload(t)\nload(b)\ncmd(echo "$n $t $b" >>log)')[2], ["10 ä true"])
        self.assertEqual(self.go("cmd(mkdir -p ~/.local/share/oalp; echo '{bad' > ~/.local/share/oalp/M.OALP.json)\nload(n; default:7)\nsave(n)\nload(n)\ncmd(echo $n >>log)")[2], ["7"])

    def test_output_and_exists(self):
        status, err, log = self.go('output(o; echo "a;b"; echo 5; echo oops >&2)\ncmd(echo "$o" >>log)\noutput(n; echo 20)\nset n = n + 1\nset m = n - 1\n'
                                   'exists(e; "M.OALP") exists(f; "gone{m}")\ncmd(echo "$n $e $f" >>log)')
        self.assertEqual((status, log), (0, ["a;b", "5", "201 true false"]))

    def test_console(self):
        with mock.patch.object(oalp, "console") as console:
            self.assertEqual(self.go("dropToConsole\ndroptoconsole() cmd(echo back >>log)\nexit(restart)")[0::2], (101, ["back"]))
        self.assertEqual(console.call_count, 2)

    def test_notify(self):
        self.go('set n = 2\nnotify("Wait {n} s"; seconds:n)', "exit")
        self.window.assert_called_once_with("Wait 2 s", [], seconds=2.0)

    def test_mistake_found_before_anything_runs(self):
        self.assertEqual(self.go("cmd(echo ran >>log)\nfoo")[0::2], (1, []))

    def test_failed_app(self):
        self.assertIn("line 1: b.sh stopped with error 3", self.go("launch b.sh", files={"b.sh": "exit 3"})[1])


unittest.main()
