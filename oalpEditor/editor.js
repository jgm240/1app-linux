// oalpEditor: text view, block view, mistakes and the Run preview.
"use strict";
const $ = id => document.getElementById(id);
const host = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.host;
const SAMPLE = `picker(appimage;exit) {
  if exit do exit(poweroff)
  if appimage do cmd(chmod +x App.AppImage)  launch App.AppImage
}
exit(poweroff)
`;

let text = "";            // the program; both views edit this
let body = [];            // its nodes, while the block view is open
let view = "text";
let fileName = "";
let files = null;         // names next to the file, if the Mac app told us
let selected = null;      // selected node in the block view
let undo = [], redo = []; // texts, for the block view

// Small DOM helper: el("div.class", {props}, ...children)
function el(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const e = Object.assign(document.createElement(name), props);
  if (classes.length) e.className = classes.join(" ");
  e.append(...children.filter(c => c !== null));
  return e;
}

// ---- Mistakes ----
function walk(nodes, visit) {
  for (const n of nodes) { visit(n); for (const k of ["body", "else"]) if (n[k]) walk(n[k], visit); }
}

function check() {
  const result = OALP.parse(text), warnings = [];
  if (files) walk(result.body, n => {
    const file = n.t === "launch" && n.src.words ? n.src.words[0] : "";
    if (file && !/[{}\/\\]/.test(file) && !files.some(f => f.toLowerCase() === file.toLowerCase()))
      warnings.push({ line: n.line, message: `${file} is not in the same folder as this file`, warn: true });
  });
  const list = [...result.errors, ...warnings].sort((a, b) => a.line - b.line);
  $("problems").replaceChildren(...(list.length
    ? list.map(p => el("button" + (p.warn ? ".warn" : ""), { onclick: () => goTo(p.line) }, el("b", {}, `Line ${p.line}`), p.message))
    : [el("p", {}, "No mistakes found.")]));
  return result;
}

function goTo(line) {
  if (view === "text") {
    const lines = text.split("\n"), start = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    $("source").focus();
    $("source").setSelectionRange(start, start + (lines[line - 1] || "").length);
    $("source").scrollTop = Math.max(0, (line - 4) * 21);
  } else {
    const block = [...document.querySelectorAll("#canvas .block")].filter(b => b.node.line <= line).pop();
    if (block) { select(block.node); block.scrollIntoView({ block: "center" }); }
  }
}

function changed() {
  if (host) host.postMessage({ t: "text", text });
  else sessionStorage.setItem("oalp", text);
}

// ---- Text view ----
const WORDS = new RegExp(`^(?:${[...OALP.RESERVED, ...OALP.COMMANDS].join("|")})$`, "i");
function colorize(source) {
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let out = "", depth = 0;
  for (const m of source.matchAll(/"(?:\\.|[^"\\\n])*"?|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|#[^\n]*|[^]/g)) {
    const t = m[0], span = c => `<span class="${c}">${esc(t)}</span>`;
    if (t === "\n") depth = 0;
    if (t[0] === "#" && depth === 0) { out += span("com"); continue; }
    if (t === "(") depth++;
    if (t === ")") depth = Math.max(0, depth - 1);
    out += t[0] === '"' ? span("str") : /^\d/.test(t) ? span("num") : WORDS.test(t) ? span("kw") : esc(t);
  }
  return out;
}

function drawText() {
  const { errors } = check(), bad = new Set(errors.map(e => e.line));
  $("colors").innerHTML = colorize(text).split("\n")
    .map((row, i) => `<span class="row${bad.has(i + 1) ? " badline" : ""}">${row || " "}</span>`).join("\n") + "\n";
  $("gutter").replaceChildren(...text.split("\n").map((_, i) => el("div" + (bad.has(i + 1) ? ".bad" : ""), {}, String(i + 1))));
  syncScroll();
}

function syncScroll() {
  $("colors").scrollTop = $("gutter").scrollTop = $("source").scrollTop;
  $("colors").scrollLeft = $("source").scrollLeft;
}

$("source").addEventListener("scroll", syncScroll);
$("source").addEventListener("input", () => { text = $("source").value; drawText(); changed(); });
$("source").addEventListener("keydown", e => {
  const s = $("source");
  const insert = t => { e.preventDefault(); document.execCommand("insertText", false, t); };
  if (e.key === "Tab" && !e.shiftKey) insert("  ");
  if (e.key === "Enter" && !e.metaKey) {
    const before = s.value.slice(0, s.selectionStart), row = before.slice(before.lastIndexOf("\n") + 1);
    insert("\n" + /^[ \t]*/.exec(row)[0] + (/\{\s*$/.test(row) ? "  " : ""));
  }
});

// ---- Block view ----
const node = (t, more = {}) => ({ t, line: 0, src: {}, ...more });
const PALETTE = [
  ["Screen", "screen", [
    ["Menu", () => node("picker", { options: ["Option 1", "Option 2"], body: [] })],
    ["Window", () => node("window", { src: { text: "Hello" }, buttons: ["OK"], exit: false, body: [] })],
    ["Ask for text", () => node("input", { name: "answer", src: { text: "What is your name?" }, number: false, hidden: false })],
    ["Slider", () => node("slider", { name: "amount", src: { text: "How much?", from: "0", to: "100" } })],
    ["Checkbox", () => node("checkbox", { name: "yes", src: { text: "Yes, please" } })],
    ["Choose a file", () => node("file", { name: "game", src: { text: "Choose a program" }, type: "appimage" })],
    ["Short message", () => node("notify", { src: { text: "One moment…", seconds: "3" } })]]],
  ["Logic", "logic", [
    ["If", () => node("if", { negate: false, src: { cond: "" }, body: [], else: null })],
    ["If not", () => node("if", { negate: true, src: { cond: "" }, body: [], else: null })],
    ["If … else", () => node("if", { negate: false, src: { cond: "" }, body: [], else: [] })],
    ["Set a variable", () => node("set", { name: "number", src: { value: "50*10" } })]]],
  ["Loops and jumps", "loop", [
    ["Repeat", () => node("repeat", { src: { word: "loop", do: true, times: "3" }, body: [] })],
    ["Repeat while", () => node("while", { src: { do: true, cond: "true" }, body: [] })],
    ["Leave the loop", () => node("break")],
    ["Breakpoint", () => node("breakpoint", { name: "menu" })],
    ["Go to breakpoint", () => node("gotobp", { name: "menu" })],
    ["Wait", () => node("wait", { src: { seconds: "1" } })]]],
  ["Data", "data", [
    ["Get the time", () => node("time", { name: "time", format: "24h" })],
    ["Get the date", () => node("date", { name: "date", format: "DMY" })],
    ["Save for next time", () => node("save", { name: "number" })],
    ["Load saved value", () => node("load", { name: "number", src: { default: "0" } })],
    ["Check for a file", () => node("exists", { name: "found", src: { text: "App.AppImage" } })],
    ["Read a command's output", () => node("output", { name: "result", command: "uname -r" })]]],
  ["Actions", "action", [
    ["Launch a program", () => node("launch", { src: { words: ["App.AppImage"] } })],
    ["Run a command", () => node("cmd", { command: "echo hello" })],
    ["Drop to console", () => node("droptoconsole")],
    ["Shut down", () => node("exit", { how: "poweroff" })]]],
  ["Notes", "note", [["Comment", () => node("comment", { src: { text: "Note" } })]]],
];
const KIND = { picker: "screen", window: "screen", input: "screen", slider: "screen", checkbox: "screen", file: "screen",
  notify: "screen", if: "logic", set: "logic", repeat: "loop", while: "loop", break: "loop", wait: "loop", breakpoint: "loop", gotobp: "loop",
  time: "data", date: "data", save: "data", load: "data", exists: "data", output: "data",
  launch: "action", cmd: "action", droptoconsole: "action", exit: "action", comment: "note" };

// Text fields show \" as ", everything else as it is in the program.
const toField = raw => raw.replace(/\\(.)/g, (m, c) => (c === '"' ? '"' : m));
const toRaw = s => s.replace(/\\[^]|"|\\$/g, m => (m === '"' ? '\\"' : m === "\\" ? "\\\\" : m));

// Writes the blocks into the text. redraw: the shape changed, not just a field.
function commit(redraw) {
  const next = OALP.generate(body);
  if (next !== text) { undo.push(text); redo = []; text = next; changed(); }
  if (redraw) drawBlocks(); else markBad();
}

function markBad() {
  const bad = new Set(check().errors.map(e => e.line));
  for (const b of document.querySelectorAll("#canvas .block")) b.classList.toggle("bad", bad.has(b.node.line));
}

function sized(input) {
  const fit = () => { input.style.width = Math.min(46, Math.max(input.value.length, input.placeholder.length, 2)) + 2.5 + "ch"; };
  input.addEventListener("input", fit);
  fit();
  return input;
}

function field(label, value, set, { code = false, placeholder = "", done = null } = {}) {
  const input = el("input" + (code ? ".code" : ""), { type: "text", value: value || "", placeholder, spellcheck: false });
  input.setAttribute("aria-label", label);
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocapitalize", "off");
  input.addEventListener("input", () => { set(input.value.replace(/\n/g, " ")); commit(false); });
  if (done) input.addEventListener("change", done);
  return sized(input);
}
const words = s => el("span", {}, s);
const tick = (label, on, set) => el("label", {}, el("input", { type: "checkbox", checked: on, onchange: e => { set(e.target.checked); commit(true); } }), label);
const mini = (label, title, onclick) => { const b = el("button.mini", { type: "button", title, onclick }, label); b.setAttribute("aria-label", title); return b; };
function choice(label, value, options, set) {
  const s = el("select", { onchange: () => { set(s.value); commit(true); } }, ...options.map(([v, l]) => el("option", { value: v, selected: v === value }, l)));
  s.setAttribute("aria-label", label);
  return s;
}

// Renaming an option also renames it in the "if" blocks that use it.
function renameOption(nodes, from, to) {
  for (const n of nodes) {
    if (n.t === "if") { if (n.src.cond === from) n.src.cond = to; renameOption([...n.body, ...(n.else || [])], from, to); }
    else if (n.t === "repeat" || n.t === "while") renameOption(n.body, from, to);
  }
}

function optionList(n, key, what) {
  const list = n[key];
  return [...list.map((o, i) => el("span.option", {},
    field(`${what} ${i + 1}`, o, v => {
      const clean = v.replace(key === "options" ? /;/g : /"/g, "");
      if (list.filter(x => x === list[i]).length === 1) renameOption(n.body, list[i], clean);
      list[i] = clean;
    }, { done: () => commit(true) }),
    list.length > 1 ? mini("×", `Remove ${o}`, () => { list.splice(i, 1); commit(true); }) : null)),
  mini("+", `Add ${what.toLowerCase()}`, () => {
    let k = list.length + 1;
    while (list.includes(`${what} ${k}`)) k++;
    list.push(`${what} ${k}`);
    commit(true);
  })];
}

function condition(n, options) {
  const set = v => { n.src.cond = v; };
  if (!options || (n.src.cond && !options.includes(n.src.cond)) || n.asValue)
    return [field("Condition", n.src.cond, set, { code: true, placeholder: "number > 5" }),
      options ? mini("use an option", "Compare with an option instead", () => { n.asValue = false; set(options[0]); commit(true); }) : null];
  if (!n.src.cond) set(options[0]);
  return [choice("Option", n.src.cond, [...options.map(o => [o, o]), ["\0", "a condition…"]], v => {
    if (v === "\0") { n.asValue = true; set("true"); } else set(v);
  }), words("was chosen")];
}

function parts(n, options) {
  const s = n.src;
  const value = (label, key, placeholder) => field(label, s[key], v => { s[key] = v.trim(); }, { code: true, placeholder });
  const say = label => field(label, toField(s.text), v => { s.text = toRaw(v); });
  const name = (label = "Variable name") => field(label, n.name, v => { n.name = v.trim(); }, { code: true });
  switch (n.t) {
    case "picker": return [words("Menu"), ...optionList(n, "options", "Option")];
    case "window": return [words("Window"), say("Text"), words("buttons"), ...optionList(n, "buttons", "Button"),
      tick("Exit button", n.exit, v => { n.exit = v; })];
    case "input": return [words("Ask"), say("Question"), words("save as"), name(), words("suggest"), value("Suggested answer", "default", '"text"'),
      tick("number", n.number, v => { n.number = v; }), tick("hidden", n.hidden, v => { n.hidden = v; })];
    case "slider": return [words("Slider"), say("Text"), words("from"), value("From", "from", "0"), words("to"), value("To", "to", "100"),
      words("start at"), value("Start", "default", "0"), words("save as"), name()];
    case "checkbox": return [words("Checkbox"), say("Text"), words("ticked"), value("Ticked at first", "default", "false"), words("save as"), name()];
    case "file": return [words("Choose"), choice("Kind of file", n.type, [["appimage", "an AppImage"], ["sh", "a .sh file"], ["all", "any file"]], v => { n.type = v; }),
      say("Text"), words("save as"), name()];
    case "notify": return [words("Show"), say("Text"), words("for"), value("Seconds", "seconds", "3"), words("seconds")];
    case "set": return [words("Set"), name(), words("="), value("Value", "value", "50*10")];
    case "if": return [choice("If or if not", n.negate ? "ifnot" : "if", [["if", "If"], ["ifnot", "If not"]], v => { n.negate = v === "ifnot"; }),
      ...condition(n, options),
      n.else ? null : mini("+ else", "Add an else part", () => { n.else = []; commit(true); })];
    case "repeat": return [words("Repeat"), value("Times", "times", "3"), words("times")];
    case "while": return [words("Repeat while"), value("Condition", "cond", "true")];
    case "break": return [words("Leave the loop")];
    case "wait": return [words("Wait"), value("Seconds", "seconds", "1"), words("seconds")];
    case "launch": return [words("Launch"),
      field("File", s.words[0], v => { s.words[0] = v.trim(); }, { placeholder: "App.AppImage" }),
      words("with"), field("Arguments", s.words.slice(1).map(w => (/^[^\s"'\\]+$/.test(w) ? w : `"${w.replace(/[\\"]/g, "\\$&")}"`)).join(" "),
        v => { s.words = [s.words[0], ...(OALP.shellSplit(v) || [v])]; }, { code: true, placeholder: "no arguments" })];
    case "cmd": return [words("Run command"), field("Command", n.command, v => { n.command = v.trim(); }, { code: true })];
    case "breakpoint": return [words("Breakpoint"), name("Breakpoint name")];
    case "gotobp": return [words("Go to breakpoint"), name("Breakpoint name")];
    case "time": return [words("Save the time as"), name(), choice("Format", n.format, [["24h", "24h (14:05)"], ["12h", "12h (2:05 PM)"]], v => { n.format = v; })];
    case "date": return [words("Save the date as"), name(), choice("Format", n.format, [["DMY", "31.12.2026"], ["MDY", "12/31/2026"], ["YMD", "2026-12-31"]], v => { n.format = v; })];
    case "save": return [words("Save"), name(), words("for next time")];
    case "load": return [words("Load saved"), name(), words("or use"), value("Value if nothing is saved", "default", '""')];
    case "exists": return [words("Check if"), say("File"), words("exists, save as"), name()];
    case "output": return [words("Run command"), field("Command", n.command, v => { n.command = v.trim(); }, { code: true }), words("save output as"), name()];
    case "droptoconsole": return [words("Drop to console")];
    case "exit": return [choice("What to do", n.how, [["poweroff", "Shut down the PC"], ["restart", "Start this program again"]], v => { n.how = v; })];
    case "comment": return [words("#"), field("Comment", s.text, v => { s.text = v; })];
  }
}

function stack(list, options) {
  const e = el("div.stack", {}, ...list.map(n => block(n, options)));
  e.list = list;
  e.options = options;
  if (!list.length) e.append(el("span.empty", {}, "Drag blocks here"));
  return e;
}

function block(n, options) {
  const inner = n.t === "picker" ? n.options : n.t === "window" ? [...n.buttons, ...(n.exit ? ["exit"] : [])] : options;
  const e = el(`div.block.${KIND[n.t]}`, {}, el("div.head", {}, ...parts(n, options)));
  e.node = n;
  if (n.body) e.append(stack(n.body, inner));
  if (n.else) e.append(el("div.head", {}, words("else"), mini("remove", "Remove the else part", () => { n.else = null; commit(true); })), stack(n.else, options));
  if (n.body) e.append(el("div.foot"));
  if (n === selected) e.classList.add("selected");
  return e;
}

function drawBlocks() {
  const top = $("canvas").scrollTop;
  $("canvas").replaceChildren(stack(body, null));
  $("canvas").scrollTop = top;
  // Filling in an empty "if" may have changed the program.
  const next = OALP.generate(body);
  if (next !== text) { text = next; changed(); }
  markBad();
}

function select(n) {
  selected = n;
  for (const b of document.querySelectorAll("#canvas .block")) b.classList.toggle("selected", b.node === n);
}

const contains = (n, list) => [n.body, n.else].some(l => l && (l === list || l.some(c => contains(c, list))));
function listOf(n, list = body) {
  if (list.includes(n)) return list;
  for (const c of list) for (const l of [c.body, c.else]) { const found = l && listOf(n, l); if (found) return found; }
  return null;
}
function remove(n) {
  const list = listOf(n);
  if (list) list.splice(list.indexOf(n), 1);
  if (selected === n) selected = null;
}

// Dragging works with pointer events, from the palette and inside the canvas.
function startDrag(e, make, source) {
  if (e.button || e.target.closest("input, select, .mini")) return;
  const x0 = e.clientX, y0 = e.clientY;
  let ghost = null, target = null;
  const n = source ? source.node : null;
  const marker = el("div", { id: "marker" });
  const move = ev => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      const from = source || e.target.closest("button");
      ghost = from.cloneNode(true);
      ghost.id = "ghost";
      ghost.style.width = from.offsetWidth + "px";
      if (!source) { ghost.style.background = getComputedStyle(from).backgroundColor; ghost.style.color = "#fff"; }
      document.body.append(ghost);
      if (source) { source.classList.add("dragging"); $("palette").classList.add("trash"); }
    }
    ev.preventDefault();
    ghost.style.left = ev.clientX - Math.min(x0 - (source || e.target).getBoundingClientRect().left, 30) + "px";
    ghost.style.top = ev.clientY - 14 + "px";
    const box = $("canvas").getBoundingClientRect();
    if (ev.clientY < box.top + 30) $("canvas").scrollTop -= 12;
    if (ev.clientY > box.bottom - 30) $("canvas").scrollTop += 12;
    marker.remove();
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const place = under && under.closest(".stack");
    target = under && under.closest("#palette") && n ? "trash" : null;
    if (place && !(n && (contains(n, place.list)))) {
      const blocks = [...place.children].filter(c => c.classList.contains("block"));
      const next = blocks.find(b => { const r = b.getBoundingClientRect(); return ev.clientY < r.top + Math.min(r.height / 2, 30); });
      target = { list: place.list, before: next ? next.node : null };
      if (next) next.before(marker); else if (blocks.length) blocks[blocks.length - 1].after(marker); else place.prepend(marker);
    }
  };
  const end = ev => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    marker.remove();
    $("palette").classList.remove("trash");
    if (source) source.classList.remove("dragging");
    if (!ghost) { if (n && ev.type === "pointerup") select(n); return; }
    ghost.remove();
    if (!source) addEventListener("click", c => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true, signal: AbortSignal.timeout(50) });
    if (ev.type === "pointercancel" || !target) return;
    if (target === "trash") remove(n);
    else if (target.before !== n || !n) {
      const added = n || make();
      if (n) remove(n);
      target.list.splice(target.before ? target.list.indexOf(target.before) : target.list.length, 0, added);
      selected = added;
    }
    commit(true);
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

for (const [title, kind, items] of PALETTE) {
  $("palette").append(el("h2", {}, title));
  for (const [label, make] of items) {
    const b = el("button." + kind, { type: "button", title: "Drag it into the program, or click to add it" }, label);
    b.style.setProperty("--c", `var(--${kind})`);
    b.addEventListener("pointerdown", e => startDrag(e, make, null));
    b.addEventListener("click", () => {   // below the selected block, or at the end
      const list = (selected && listOf(selected)) || body, n = make();
      list.splice(selected && list.includes(selected) ? list.indexOf(selected) + 1 : list.length, 0, n);
      selected = n;
      commit(true);
      const added = [...document.querySelectorAll("#canvas .block")].find(x => x.node === n);
      if (added) added.scrollIntoView({ block: "nearest" });
    });
    $("palette").append(b);
  }
}
$("canvas").addEventListener("pointerdown", e => {
  const source = e.target.closest(".block");
  if (source) { if (!e.target.closest("input, select")) { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); } startDrag(e, null, source); }
  else select(null);
});

function step(from, to) {
  if (!from.length) return;
  to.push(text);
  text = from.pop();
  body = OALP.parse(text).body;
  selected = null;
  changed();
  drawBlocks();
}

// ---- Switching views, opening and saving ----
function show(next) {
  if (next === "blocks") {
    const result = OALP.parse(text);
    if (view !== "blocks" && result.errors.length) {
      // Blocks can only show a program that can be read completely.
      check();
      $("problems").prepend(el("p", {}, "Fix these mistakes in the text first, then you can switch to blocks:"));
      return;
    }
    body = result.body;
    selected = null; undo = []; redo = [];
  }
  view = next;
  $("text-view").hidden = view !== "text";
  $("blocks-view").hidden = view !== "blocks";
  $("tab-text").setAttribute("aria-selected", view === "text");
  $("tab-blocks").setAttribute("aria-selected", view === "blocks");
  if (view === "text") { $("source").value = text; drawText(); } else drawBlocks();
}

const App = {
  // Called by the Mac app, too.
  open(content, name, folder) {
    text = content.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
    App.saved(name, folder);
    const wanted = view;
    view = "text";
    show("text");
    if (wanted === "blocks") show("blocks");
  },
  saved(name, folder) {
    fileName = name || "";
    files = folder || null;
    $("name").textContent = fileName || "Untitled.OALP";
    check();
  },
  sample: () => SAMPLE,
  view: show,
  undo() { if (view === "blocks" && !(document.activeElement || document.body).matches("input")) step(undo, redo); else document.execCommand("undo"); },
  redo() { if (view === "blocks" && !(document.activeElement || document.body).matches("input")) step(redo, undo); else document.execCommand("redo"); },
  run: () => preview(),
  stick: StickPage,
};
window.App = App;

document.querySelector(".files").addEventListener("click", e => {
  const what = e.target.dataset.do;
  if (what === "new" && (!text.trim() || confirm("Start a new program? The current one is discarded."))) App.open(SAMPLE, "");
  if (what === "open") $("picker-file").click();
  if (what === "save") {
    const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: fileName || "MENU.OALP" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
});
$("picker-file").addEventListener("change", async e => {
  const f = e.target.files[0];
  if (f) App.open(await f.text(), f.name);
  e.target.value = "";
});
$("tab-text").onclick = () => show("text");
$("tab-blocks").onclick = () => show("blocks");
$("run").onclick = () => preview();
$("stick").onclick = () => StickPage.open();
$("stick-refresh").onclick = () => StickPage.refresh();
$("stick-close").onclick = () => StickPage.close();

addEventListener("keydown", e => {
  const command = e.metaKey || e.ctrlKey, typing = e.target.matches("input, textarea, select");
  if (!$("stick-page").hidden) { if (e.key === "Escape") StickPage.close(); return; }
  if (!$("runner").hidden) { if (e.key === "Escape") closePreview(); return; }
  if (!host && command && e.key === "s") { e.preventDefault(); document.querySelector("[data-do=save]").click(); }
  if (!host && command && e.key === "r") { e.preventDefault(); preview(); }
  if (view !== "blocks" || typing) return;
  if (!host && command && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) App.redo(); else App.undo(); }
  if ((e.key === "Delete" || e.key === "Backspace") && selected) { e.preventDefault(); remove(selected); commit(true); }
});

// What the preview saved, for as long as the editor is open.
const savedValues = new Map();

// ---- Run preview: shows the program's windows, but starts nothing for real ----
let cancel = null;   // stops the running preview
const STOPPED = Symbol("stopped");

function closePreview() {
  if (cancel) cancel();
  $("runner").hidden = true;
  $("run").focus();
}
$("stop").onclick = closePreview;
$("again").onclick = () => preview();

async function preview() {
  if (cancel) cancel();
  if (OALP.parse(text).errors.length) { check(); $("problems").firstChild.focus(); return; }
  let stopped = false, reject = null;
  const mine = cancel = () => { stopped = true; if (reject) reject(STOPPED); };
  const screen = $("screen"), program = text, lines = text.split("\n");
  $("runner").hidden = false;
  $("log").replaceChildren();
  const log = s => { $("log").append(el("li", {}, s)); $("log").lastChild.scrollIntoView({ block: "nearest" }); };
  const end = (s, failed) => { screen.replaceChildren(el("div.end" + (failed ? ".failed" : ""), {}, s)); log(s); $("run-line").textContent = ""; };
  // Shows something and waits until it calls done(value).
  const ask = make => new Promise((resolve, no) => {
    reject = no;
    if (stopped) return no(STOPPED);
    screen.replaceChildren(make(resolve));
    const first = screen.querySelector("input, button");
    if (first) first.focus();
  }).then(v => { screen.replaceChildren(); return v; });
  const pause = ms => new Promise((resolve, no) => {
    reject = no;
    if (stopped) no(STOPPED); else setTimeout(resolve, ms);
  });
  const dialog = (message, ...more) => el("div.dialog", {}, message ? el("p", {}, message) : null, ...more);
  const form = (message, input, read) => ask(done => {
    const f = el("form.dialog", { onsubmit: e => { e.preventDefault(); const v = read(input); if (v !== undefined) done(v); } },
      message ? el("p", {}, message) : null, input, el("button", {}, "OK"));
    return f;
  });
  const menu = (options, title, note) => ask(done => el("div.full", {}, title ? el("p", {}, title) : null,
    ...options.map(o => el("button", { onclick: () => done(o) }, o)), note ? el("small", {}, note) : null));
  let steps = 0;
  const ui = {
    async step(n, names) {
      if (stopped) throw STOPPED;
      if (++steps % 200 && ["set", "if", "break"].includes(n.t)) return;
      $("run-line").textContent = `Line ${n.line}: ${lines[n.line - 1].trim()}`;
      $("vars").replaceChildren(...[...names].map(([k, v]) => el("tr", {}, el("td", {}, k), el("td", {}, OALP.show(v)))));
      if (steps % 200 === 0) await pause(0);   // keeps endless loops stoppable
    },
    async pick(options) { const c = await menu(options); log(`Chosen: ${c}`); return c; },
    async window(message, buttons, exit) {
      const c = await ask(done => dialog(message, el("div.row", {}, ...buttons.map(b => el("button", { onclick: () => done(b) }, b)),
        exit ? el("button", { onclick: () => done("exit") }, "Exit") : null)));
      log(`Clicked: ${c === "exit" && exit ? "Exit" : c}`);
      return c;
    },
    input: (message, value, number, hidden) => form(message, el("input", { type: hidden ? "password" : "text", value }), i => {
      if (!number) return i.value;
      if (/^\s*-?\d+(\.\d+)?\s*$/.test(i.value)) return Number(i.value);
      i.setCustomValidity("Please enter a number"); i.reportValidity(); i.oninput = () => i.setCustomValidity("");
    }),
    slider(message, min, max, value) {
      const step = Number.isInteger(min) && Number.isInteger(max) && max - min > 1 ? 1 : (max - min) / 100;
      const shown = el("output", {}, OALP.show(value));
      const range = el("input", { type: "range", min, max, step });
      range.value = value;
      range.oninput = () => { shown.textContent = OALP.show(Number(range.value)); };
      const both = el("div.row", {}, range, shown);
      return form(message, both, () => Number(range.value));
    },
    checkbox(message, checked) {
      const box = el("input", { type: "checkbox", checked });
      return form("", el("label.row", {}, box, message), () => box.checked);
    },
    async file(message, type) {
      const fits = f => type === "all" || f.toLowerCase().endsWith("." + type);
      const real = (files || []).filter(fits).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
      const example = type === "sh" ? ["Example.sh"] : ["Example.AppImage"];
      const c = await menu(real.length ? real : example, message, real.length ? "" : "On the PC, this lists the files on the USB stick.");
      log(`File: ${c}`);
      return c;
    },
    async notify(message, seconds) {
      screen.replaceChildren(dialog(message));
      await pause(seconds * 1000);
      screen.replaceChildren();
    },
    async wait(seconds) { log(`Wait ${OALP.show(seconds)} s`); await pause(seconds * 1000); },
    async cmd(command) { log(`Command (not run here): ${command}`); },
    save(name, value) { savedValues.set(name, value); log(`Saved: ${name} = ${OALP.show(value)}`); },
    load: name => savedValues.get(name),
    async exists(file) {
      if (files && !/[\\/]/.test(file)) return files.some(f => f.toLowerCase() === file.toLowerCase());
      return await menu(["Yes", "No"], `Does ${file} exist?`, "On the PC, this looks on the USB stick.") === "Yes";
    },
    output(command) {
      log(`Command (not run here): ${command}`);
      return form(`What should this command answer?\n${command}`, el("input", { type: "text" }), i => i.value);
    },
    console() {
      log("Console opened");
      return ask(done => dialog("On the PC, a Linux console opens here.", el("button", { onclick: () => done() }, "Close it (exit)")));
    },
    launch(command) {
      log(`Launch: ${command.join(" ")}`);
      return ask(done => dialog(`${command[0]} would be running now.`, el("div.row", {},
        el("button", { onclick: () => done("") }, "Close it"),
        el("button", { onclick: () => done("stopped with error 1") }, "Let it fail"))));
    },
  };
  try {
    for (;;) {
      const result = await OALP.run(program, ui);
      if (result === "poweroff") return end("The PC shuts down.");
      if (result === "end") return end("End of the program. ONEXIT in 1APPCFG.TXT decides: the PC shuts down (poweroff) or the program starts again (restart).");
      log("The program starts again.");
      await pause(600);
    }
  } catch (e) {
    if (e === STOPPED) return;
    if (!(e instanceof OALP.OalpError)) throw e;
    end(`Line ${e.line}: ${e.message}`, true);
  } finally {
    if (cancel === mine) cancel = null;
  }
}

document.body.classList.toggle("native", Boolean(host));
App.open(host ? "" : sessionStorage.getItem("oalp") || SAMPLE, "");
if (host) host.postMessage({ t: "ready" });
