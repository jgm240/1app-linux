"""Checks that oalpEditor/oalp.js agrees with the real interpreter.
Run with: python3 tests/test_editor.py   (needs node)"""
import ast, importlib.util, json, os, random, subprocess, sys
from importlib.machinery import SourceFileLoader

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
loader = SourceFileLoader("oalp", os.path.join(HERE, "../rootfs/usr/local/bin/1app-oalp"))
oalp = importlib.util.module_from_spec(importlib.util.spec_from_loader("oalp", loader))
loader.exec_module(oalp)

# Every OALP-looking string in the language tests, plus random damage to them.
tree = ast.parse(open(os.path.join(HERE, "test_oalp.py"), encoding="utf-8").read())
texts = {n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str)}
texts |= {"set r = " + t for t in texts if len(t) < 40}
texts |= {
    'set n = 1\npicker(Play now;b c) {\n# hi\nif Play now do launch("a b.sh" "x {n}" y) # yo\nifnot b c do {\nrepeat(2) {\nbreak\n}\n}\nelse do wait(1)\n}',
    'breakpoint top # x\ntime(time; 12h) date(date;mdy)\nload(a; default:"x") save(a)\npicker(a;b) {\nif a do gotobp top\nif b do output(o; echo "a;b") exists(e; "{o}.sh")\n}\ngotobp end\nbreakpoint end\nset t = time + date',
    'input(a; "A?"; default:"x;y"; number:true; hidden:true)\nslider(b; "B"; from:-1; to:10*2; default:3)\ncheckbox(c; "C"; default:true)\n'
    'file(d; "D"; type:AppImage)\nnotify("{a} \\"q\\" \\{ {b*2}"; seconds:1.5)\nwhile(c and not b > 3) {\nset b = b + 1\n}\nlaunch {d}\n'
    'window("x"; buttons:"Play now" No; exitButtonShown:true) {\nif exit do exit(restart)\nif Play now do cmd(echo "$(date)" \')\')\n}',
}
rng, base = random.Random(1), sorted(t for t in texts if len(t) > 12)
for _ in range(4000):
    t = rng.choice(base)
    i = rng.randrange(len(t) + 1)
    j = min(len(t), i + rng.choice((0, 0, 1, 1, 2, 6)))
    texts.add(t[:i] + rng.choice(("", "", '"', "(", ")", "{", "}", ";", "\n", " ", "#", "do", " else do ", "=", "-", "\\")) + t[j:])
texts = sorted(texts)

NODE = r"""
const O = require(process.argv[1]), texts = JSON.parse(require("fs").readFileSync(0, "utf8"));
const clean = v => Array.isArray(v) ? v.filter(x => !(x && x.t === "comment")).map(clean)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "src").map(([k, x]) => [k, clean(x)])) : v;
const noLines = v => JSON.stringify(v, (k, x) => k === "line" ? undefined : x);
console.log(JSON.stringify(texts.map(t => {
  const p = O.parse(t), out = {body: clean(p.body), first: p.first};
  if (!p.first) {
    const g = O.generate(p.body), q = O.parse(g);
    out.round = !q.first && noLines(clean(q.body)) === noLines(out.body) && O.generate(q.body) === g;
    out.generated = g;
  }
  return out;
})));
"""
result = subprocess.run(["node", "-e", NODE, os.path.join(HERE, "../oalpEditor/oalp.js")],
                        input=json.dumps(texts), capture_output=True, text=True)
assert result.returncode == 0, result.stderr
valid = bad = 0
for text, js in zip(texts, json.loads(result.stdout)):
    try:
        want, error = oalp.Parser(text).program(), None
    except oalp.OalpError as e:
        want, error = None, str(e)
    got = js["first"] and f'line {js["first"]["line"]}: {js["first"]["message"]}'
    problem = None
    if got != error:
        problem = f"mistake differs:\n  real:   {error}\n  editor: {got}"
    elif not error and js["body"] != want:
        problem = f"meaning differs:\n  real:   {want}\n  editor: {js['body']}"
    elif not error and not js["round"]:
        problem = f"blocks do not survive the way to text and back:\n{js['generated']}"
    valid += not error
    if problem:
        bad += 1
        if bad <= 6:
            print(f"--- {text!r}\n{problem}")
print(f"{len(texts)} programs compared, {valid} valid, {bad} differences")
sys.exit(bool(bad))
