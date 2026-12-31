// The OALP language for the editor: parser, text generator and evaluator.
// rootfs/usr/local/bin/1app-oalp is the reference; tests/test_editor.py checks
// that both agree. Unlike the reference, this parser
//   - collects all mistakes instead of stopping at the first,
//   - keeps comments as nodes {t: "comment"},
//   - keeps the source of every value in node.src, for the block editor.
"use strict";
const OALP = (() => {
  const EXITS = ["poweroff", "restart"];
  const FORMATS = { time: ["24h", "12h"], date: ["YMD", "DMY", "MDY"] };   // the first is the default
  const COMMANDS = ("picker window input slider checkbox file notify set if ifnot else " +
    "repeat while break wait cmd launch dropToConsole exit").toLowerCase().split(" ");
  const RESERVED = new Set([...COMMANDS, "do", "and", "or", "not", "true", "false", "random"]);
  // Not reserved, so that time(time) works.
  COMMANDS.push(..."time date exists output save load breakpoint gotobp loop".split(" "));
  const STRING = '"((?:\\\\.|[^"\\\\\\n])*)"';
  const NAME = "[A-Za-z_][A-Za-z0-9_]*";
  const COMMAND = new RegExp("(" + [...COMMANDS].sort((a, b) => b.length - a.length).join("|") + ")\\b", "iy");
  const ANY = Symbol("options of a broken picker");
  const cache = new Map();
  const sticky = p => cache.get(p) || cache.set(p, new RegExp(p, "iy")).get(p);
  const full = (p, s) => new RegExp("^(?:" + p + ")$").exec(s);

  class OalpError extends Error {
    constructor(line, message) { super(message); this.line = line; }
  }

  class Parser {
    constructor(text, parent, line) {
      this.s = text.replace(/^\ufeff+/, "").replace(/\r\n?/g, "\n");
      this.i = 0;
      this.parentLine = line || 0;
      this.names = parent ? parent.names : new Set();
      this.uses = parent ? parent.uses : [];
      this.errors = [];
    }
    line() {
      if (this.parentLine) return this.parentLine;
      let n = 1;
      for (let j = this.s.indexOf("\n"); j >= 0 && j < this.i; j = this.s.indexOf("\n", j + 1)) n++;
      return n;
    }
    fail(message, line) { throw new OalpError(line || this.line(), message); }
    match(pattern) {
      const re = typeof pattern === "string" ? sticky(pattern) : pattern;
      re.lastIndex = this.i;
      const m = re.exec(this.s);
      if (m) this.i = re.lastIndex;
      return m;
    }
    program() {
      const body = this.block(null, false);
      while (this.i < this.s.length) {
        this.errors.push(new OalpError(this.line(), '"}" without a matching "{"'));
        this.i++;
        body.push(...this.block(null, false));
      }
      for (const [name, line, message] of this.uses)
        if (!this.names.has(name)) this.errors.push(new OalpError(line, message));
      // Lines with mistakes are missing from the tree, so jumps can only be checked without any.
      if (!this.errors.length) this.checkJumps(body);
      return { body, errors: this.errors };
    }

    // gotobp can jump inside its own block and to the blocks around it.
    checkJumps(body) {
      const seen = new Set();
      const report = (message, line) => this.errors.push(new OalpError(line, message));
      const collect = nodes => {
        for (const n of nodes) {
          if (n.t === "breakpoint") {
            if (seen.has(n.name)) report(`there are two breakpoints called "${n.name}"`, n.line);
            seen.add(n.name);
          }
          collect(n.body || []);
          collect(n.else || []);
        }
      };
      const check = (nodes, around) => {
        const reachable = new Set([...around, ...nodes.filter(n => n.t === "breakpoint").map(n => n.name)]);
        for (const n of nodes) {
          if (n.t === "gotobp" && !reachable.has(n.name))
            report(seen.has(n.name) ? `breakpoint "${n.name}" is inside a { } that gotobp cannot jump into`
              : `there is no breakpoint "${n.name}"`, n.line);
          check(n.body || [], reachable);
          check(n.else || [], reachable);
        }
      };
      collect(body);
      check(body, []);
    }

    // ---- Blocks and statements ----
    block(options, loop, oneLine) {
      const out = [];
      for (;;) {
        this.match(oneLine ? "[ \\t]*" : "\\s*");
        const comment = this.match("#([^\\n]*)");
        if (comment) { out.push({ t: "comment", line: this.line(), src: { text: comment[1].trim() } }); continue; }
        if (this.i >= this.s.length || "}\n".includes(this.s[this.i])) return out;
        const line = this.line(), start = this.i;
        try {
          if (this.match("else\\b")) {
            const real = out.filter(n => n.t !== "comment"), last = real[real.length - 1];
            if (!last || last.t !== "if" || last.else !== null) {
              if (oneLine && real.length) { this.i = start; return out; }
              this.fail('"else" must come right after an "if" or "ifnot"', line);
            }
            if (!this.match("[ \\t]+do\\b")) this.fail('"else" must look like: else do ...', line);
            last.else = this.afterDo(options, loop, line);
          } else out.push(this.statement(options, loop, line));
        } catch (e) {
          if (!(e instanceof OalpError)) throw e;
          this.errors.push(e);
          this.recover(start, loop, line);
        }
      }
    }
    // After a mistake: skip the rest of the line. If it opens a "{", read that
    // block too, so its "}" is not reported as a second mistake.
    recover(start, loop, line) {
      const sameLine = this.s.slice(start, Math.max(start, this.i)).includes("\n");
      if (sameLine) return;
      const end = this.s.indexOf("\n", start) < 0 ? this.s.length : this.s.indexOf("\n", start);
      this.i = end;
      if (/\{\s*(#.*)?$/.test(this.s.slice(start, end))) {
        this.block(ANY, true);
        if (!this.match("\\}")) this.errors.push(new OalpError(line, 'a "{" on this line is missing its closing "}"'));
      }
    }
    braces(word, options, loop, line) {
      if (!this.match("\\s*\\{")) this.fail(`${word}(...) must be followed by "{"`, line);
      return this.close(word, options, loop, line);
    }
    close(word, options, loop, line) {
      const body = this.block(options, loop);
      if (!this.match("\\}")) this.fail(`this ${word} is missing its closing "}"`, line);
      return body;
    }
    afterDo(options, loop, line) {
      if (this.match("[ \\t]*\\{")) return this.close('"do {"', options, loop, line);
      const before = this.errors.length;
      const body = this.block(options, loop, true);
      if (!body.some(n => n.t !== "comment") && this.errors.length === before) this.fail('nothing to do after "do"', line);
      return body;
    }
    statement(options, loop, line) {
      const m = this.match(COMMAND);
      if (!m) this.fail(`"${/^(?:\S|\ufeff)+/.exec(this.s.slice(this.i))[0]}" is not a command`);
      const word = m[1].toLowerCase(), node = { t: word, line, src: {} };
      this["do_" + word](node, options, loop, line);
      return node;
    }
    do_picker(n, options, loop, line) {
      const names = this.parens("picker").split(";").map(x => x.trim());
      if (names.some(x => !x)) this.fail("picker has an empty option", line);
      n.options = names;
      n.body = this.braces("picker", names, loop, line);
    }
    do_window(n, options, loop, line) {
      const [text, set] = this.args(n, "window", line, false, { buttons: "Name1 Name2", exitButtonShown: "true" });
      n.text = text; n.buttons = ["OK"];
      if ("buttons" in set) {
        n.buttons = [...set.buttons.matchAll(/"([^"]+)"|([^\s"]+)/g)].map(m => m[1] || m[2]);
        if (!n.buttons.length) this.fail("buttons: needs at least one name", line);
      }
      n.exit = this.flag(set, "exitButtonShown", line);
      if (n.exit && n.buttons.includes("exit")) this.fail('a button cannot be called "exit" when exitButtonShown is true', line);
      n.body = this.match("\\s*\\{") ? this.close("window", n.exit ? [...n.buttons, "exit"] : n.buttons, loop, line) : [];
    }
    do_input(n, options, loop, line) {
      const [name, text, set] = this.args(n, "input", line, true, { default: '"text"', number: "true", hidden: "true" });
      n.name = name; n.text = text; n.default = this.setting(n, set, "default", line);
      n.number = this.flag(set, "number", line); n.hidden = this.flag(set, "hidden", line);
    }
    do_slider(n, options, loop, line) {
      const [name, text, set] = this.args(n, "slider", line, true, { from: "0", to: "100", default: "50" });
      n.name = name; n.text = text;
      for (const k of ["from", "to", "default"]) n[k] = this.setting(n, set, k, line);
    }
    do_checkbox(n, options, loop, line) {
      const [name, text, set] = this.args(n, "checkbox", line, true, { default: "true" });
      n.name = name; n.text = text; n.default = this.setting(n, set, "default", line);
    }
    do_file(n, options, loop, line) {
      const [name, text, set] = this.args(n, "file", line, true, { type: "AppImage" });
      n.name = name; n.text = text; n.type = ("type" in set ? set.type : "all").toLowerCase();
      if (!["appimage", "sh", "all"].includes(n.type)) this.fail("type: must be AppImage, sh or all", line);
    }
    do_notify(n, options, loop, line) {
      const [text, set] = this.args(n, "notify", line, false, { seconds: "3" });
      n.text = text; n.seconds = this.setting(n, set, "seconds", line);
    }
    do_set(n, options, loop, line) {
      const m = this.match("[ \\t]+([^\\s=]+)[ \\t]*=(?!=)");
      if (!m) this.fail('"set" must look like: set name = value', line);
      n.name = this.variable(m[1], line);
      const start = this.i;
      n.value = this.expression();
      n.src.value = this.s.slice(start, this.i).trim();
    }
    do_if(n, options, loop, line, word = "if") {
      this.match("[ \\t]+");
      const start = this.i;
      n.t = "if"; n.negate = word === "ifnot"; n.cond = this.condition(options, line, word);
      n.src.cond = this.s.slice(start, this.i).replace(/[ \t]*do$/i, "");
      n.body = this.afterDo(options, loop, line);
      n.else = null;
    }
    do_ifnot(n, options, loop, line) { this.do_if(n, options, loop, line, "ifnot"); }
    do_repeat(n, options, loop, line, word = "repeat") {
      n.t = "repeat";
      this.looped(n, "times", word, options, line);
    }
    do_loop(n, options, loop, line) { this.do_repeat(n, options, loop, line, "loop"); }
    do_while(n, options, loop, line) { this.looped(n, "cond", "while", options, line); }
    // Reads "word(value) { ... }" or "word value do ...". src.word and src.do
    // remember how it was written.
    looped(n, key, word, options, line) {
      const start = this.i;
      n.src.word = word;
      if (this.match("[ \\t]*(?=\\()")) {
        const value = this.parens(word, '"');
        if (this.match("\\s*(?=\\{)") || !this.match("(?=[^\\n]*\\bdo\\b)")) {
          n[key] = this.whole(n.src[key] = value, word, line);
          n.body = this.braces(word, options, true, line);
          return;
        }
        this.i = start;   // the brackets were only part of the value
      }
      this.match("[ \\t]+");
      const from = this.i;
      n[key] = this.condition(null, line, word);
      n.src[key] = this.s.slice(from, this.i).replace(/[ \t]*do$/i, "");
      n.src.do = true;
      n.body = this.afterDo(options, true, line);
    }
    do_break(n, options, loop, line) { if (!loop) this.fail('"break" only works inside repeat or while', line); }
    do_wait(n, options, loop, line) { n.seconds = this.inside(n, "seconds", "wait", line); }
    do_cmd(n) { n.command = this.parens("cmd", "\"'"); }
    do_launch(n, options, loop, line) {
      let words;
      if (this.match("[ \\t]*(?=\\()")) {
        words = shellSplit(this.parens("launch", "\"'"));
        if (!words) this.fail("launch has an unfinished quote", line);
      } else {
        const m = this.match('[ \\t]+(?:"([^"\\n]+)"|((?:\\{[^{}\\n]*\\}|[^\\s"{}])+))');
        words = m ? [m[1] || m[2]] : [];
      }
      if (!words.length) this.fail("launch needs a file name", line);
      if (!words[0].includes("{") && !isProgram(words[0])) this.fail(`launch needs a .sh or .AppImage file, not ${words[0]}`, line);
      n.words = words.map(w => this.text(w, line));
      n.src.words = words;
    }
    do_time(n, options, loop, line) {
      const word = n.t, [name, form] = this.halves(this.parens(word));
      if (!name) this.fail(`${word} needs a variable name first: ${word}(name; ${FORMATS[word][0]})`, line);
      const format = form ? FORMATS[word].find(f => f.toLowerCase() === form.toLowerCase()) : FORMATS[word][0];
      if (!format) this.fail(`${word} does not know "${form}", use ${FORMATS[word].join(" or ")}`, line);
      n.name = this.variable(name, line); n.format = format;
    }
    do_date(...a) { this.do_time(...a); }
    do_exists(n, options, loop, line) { [n.name, n.text] = this.args(n, "exists", line, true, {}); }
    do_output(n, options, loop, line) {
      const [name, command] = this.halves(this.parens("output", "\"'"));
      if (!name || !command) this.fail("output must look like: output(name; command)", line);
      n.name = this.variable(name, line); n.command = command;
    }
    do_save(n, options, loop, line) {
      const name = this.parens("save");
      if (!full(NAME, name)) this.fail("save needs a variable name: save(name)", line);
      this.uses.push([name, line, `"${name}" is not set anywhere, use: set ${name} = ...`]);
      n.name = name;
    }
    do_load(n, options, loop, line) {
      const [name, set] = this.args(n, "load", line, true, { default: "0" }, false);
      n.name = name; n.default = this.setting(n, set, "default", line);
    }
    do_breakpoint(n, options, loop, line) {
      const m = this.match(`[ \\t]+(${NAME})(?=[\\s#}]|$)`);
      if (!m) this.fail(`"${n.t}" needs a name of letters, digits and _: ${n.t} menu`, line);
      n.name = m[1];
    }
    do_gotobp(...a) { this.do_breakpoint(...a); }
    do_droptoconsole() { this.match("[ \\t]*\\([ \\t]*\\)"); }
    do_exit(n, options, loop, line) {
      n.how = this.parens("exit").toLowerCase();
      if (!EXITS.includes(n.how)) this.fail(`exit(${n.how}) is unknown, use exit(poweroff) or exit(restart)`, line);
    }

    // ---- Pieces of statements ----
    parens(word, quotes = "") {
      if (!this.match("[ \\t]*\\(")) this.fail(`"${word}" needs brackets, for example ${word}(...)`);
      const start = this.i;
      let depth = 1, quote = null;
      for (; this.i < this.s.length && this.s[this.i] !== "\n"; this.i++) {
        const c = this.s[this.i];
        if (quote) {
          if (c === "\\" && quote === '"') this.i++;
          else if (c === quote) quote = null;
        } else if (quotes.includes(c)) quote = c;
        else if (quotes && c === "\\") this.i++;
        else if (c === "(") depth++;
        else if (c === ")" && --depth === 0) return this.s.slice(start, this.i++).trim();
      }
      this.i = start;
      this.fail(`"${word}(" is missing its closing ")"`);
    }
    halves(s) {
      const at = s.indexOf(";");
      return at < 0 ? [s.trim(), ""] : [s.slice(0, at).trim(), s.slice(at + 1).trim()];
    }
    args(n, word, line, named, allowed, texted = true) {
      const parts = (this.parens(word, '"').match(/(?:"(?:\\[^]|[^"\\])*"|[^;"])+/g) || []).map(p => p.trim());
      const out = [], example = `${word}(${[named && "name", texted && '"Hello"'].filter(Boolean).join("; ")})`;
      if (named) {
        if (!parts.length || !full(NAME, parts[0])) this.fail(`${word} needs a variable name first: ${example}`, line);
        out.push(this.variable(parts.shift(), line));
      }
      if (texted) {
        const m = parts.length ? full(STRING, parts.shift()) : null;
        if (!m) this.fail(`${word} needs its text in straight quotes: ${example}`, line);
        out.push(this.text(m[1], line));
        n.src.text = m[1];
      }
      const settings = {};
      for (const part of parts) {
        const at = part.indexOf(":"), given = (at < 0 ? part : part.slice(0, at)).trim();
        const key = Object.keys(allowed).find(k => k.toLowerCase() === given.toLowerCase());
        if (key && at >= 0) settings[key] = part.slice(at + 1).trim();
        else if (part) this.fail(`${word} does not understand "${part}"` + (Object.keys(allowed).length ? ", use " : "") +
          Object.entries(allowed).map(([k, v]) => `${k}:${v}`).join(" or "), line);
      }
      return [...out, settings];
    }
    flag(settings, key, line) {
      const value = (key in settings ? settings[key] : "false").toLowerCase();
      if (value !== "true" && value !== "false") this.fail(`${key}: must be true or false`, line);
      return value === "true";
    }
    setting(n, settings, key, line) {
      if (!(key in settings)) return null;
      n.src[key] = settings[key];
      return this.whole(settings[key], key + ":", line);
    }
    inside(n, key, word, line) { return this.whole(n.src[key] = this.parens(word, '"'), word, line); }
    whole(source, what, line) {
      if (!source) this.fail(`${what} needs a value`, line);
      const p = new Parser(source, this, line), value = p.expression();
      p.match("[ \\t]+");
      if (p.i < p.s.length) p.fail(`cannot understand "${p.s.slice(p.i)}"`);
      return value;
    }
    variable(name, line) {
      if (!full(NAME, name)) this.fail(`"${name}" cannot be a variable name, use letters, digits and _`, line);
      if (RESERVED.has(name.toLowerCase())) this.fail(`"${name}" is part of the language and cannot be a variable name`, line);
      this.names.add(name);
      return name;
    }
    text(raw, line) {
      const parts = [];
      let plain = "";
      for (let i = 0; i < raw.length;) {
        if (raw[i] === "\\" && i + 1 < raw.length) { plain += raw[i + 1] === "n" ? "\n" : raw[i + 1]; i += 2; }
        else if (raw[i] === "{") {
          const end = raw.indexOf("}", i);
          if (end < 0) this.fail('"{" in a text needs a closing "}", or write \\{', line);
          if (plain) parts.push(plain);
          parts.push(this.whole(raw.slice(i + 1, end).trim(), "{ }", line));
          plain = ""; i = end + 1;
        } else plain += raw[i++];
      }
      if (plain) parts.push(plain);
      return { t: "text", parts };
    }
    condition(options, line, word) {
      const start = this.i, broken = options === ANY;
      const list = broken ? [] : options || [];
      for (const option of [...list].sort((a, b) => b.length - a.length))
        if (this.s.startsWith(option, start)) {
          this.i = start + option.length;
          if (this.match("[ \\t]+do\\b")) return { t: "option", name: option };
        }
      this.i = start;
      const m = this.match("([^\\n]+?)[ \\t]+do\\b");
      if (!m) this.fail(`"${word}" must look like: ${word} ${word === "loop" || word === "repeat" ? "3" : "something"} do ...`, line);
      if (broken) return { t: "option", name: m[1] };
      const unknown = list.length ? `"${m[1]}" is not one of the options here (${list.join("; ")})` : null;
      this.i = start;
      const uses = this.uses.length;
      let value;
      try {
        value = this.expression();
        if (!this.match("[ \\t]*do\\b")) this.fail(`cannot understand "${m[1]}"`, line);
      } catch (e) {
        if (!(e instanceof OalpError)) throw e;
        this.uses.length = uses;
        if (unknown) this.fail(unknown, line);
        throw e;
      }
      if (value.t === "var" && unknown) this.uses.splice(uses, Infinity, [value.name, line, unknown]);
      return value;
    }

    // ---- Expressions, from loosest to tightest ----
    chain(next, pattern) {
      let a = this[next](), m;
      while ((m = this.match(pattern))) a = { t: "op", op: m[1].toLowerCase(), a, b: this[next]() };
      return a;
    }
    expression() { return this.chain("both", "[ \\t]*(or)\\b"); }
    both() { return this.chain("negation", "[ \\t]*(and)\\b"); }
    negation() {
      if (this.match("[ \\t]*not\\b")) return { t: "not", a: this.negation() };
      const a = this.sum(), m = this.match("[ \\t]*(==|=|!=|<=|>=|<|>)");
      return m ? { t: "op", op: m[1] === "==" ? "=" : m[1], a, b: this.sum() } : a;
    }
    sum() { return this.chain("product", "[ \\t]*([+-])"); }
    product() { return this.chain("value", "[ \\t]*([*/%])"); }
    value() {
      this.match("[ \\t]+");
      const line = this.line();
      let m;
      if (this.match("-")) return { t: "neg", a: this.value() };
      if ((m = this.match("\\d+(?:\\.\\d+)?"))) return { t: "num", v: Number(m[0]) };
      if ((m = this.match(STRING))) return this.text(m[1], line);
      if (this.match("\\(")) {
        const a = this.expression();
        if (!this.match("[ \\t]*\\)")) this.fail('a "(" is missing its closing ")"', line);
        return a;
      }
      if (this.match("random\\b")) {
        if (this.match("[ \\t]*\\(")) {
          const a = this.expression();
          if (this.match("[ \\t]*;")) {
            const b = this.expression();
            if (this.match("[ \\t]*\\)")) return { t: "random", a, b };
          }
        }
        this.fail("random must look like: random(1;6)", line);
      }
      if ((m = this.match("(true|false)\\b"))) return { t: "bool", v: m[1].toLowerCase() === "true" };
      const start = this.i;
      if ((m = this.match(NAME)) && !RESERVED.has(m[0].toLowerCase())) {
        this.uses.push([m[0], line, `"${m[0]}" is not set anywhere, use: set ${m[0]} = ...`]);
        return { t: "var", name: m[0] };
      }
      this.i = start;
      const rest = /^(?:\S|\ufeff)*/.exec(this.s.slice(start))[0];
      this.fail('expected a number, "text" or variable' + (rest ? `, not "${rest}"` : ""), line);
    }
  }

  const isProgram = name => /\.(sh|appimage)$/i.test(name);

  // Same rules as Python's shlex.split. Returns null for an unfinished quote.
  function shellSplit(s) {
    const out = [];
    let word = null, quote = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quote) {
        if (c === quote) quote = null;
        else if (c === "\\" && quote === '"' && i + 1 < s.length) {
          const next = s[++i];
          word += next === '"' || next === "\\" ? next : "\\" + next;
        } else word += c;
      } else if (c === '"' || c === "'") { quote = c; word = word || ""; }
      else if (c === "\\") { if (++i >= s.length) return null; word = (word || "") + s[i]; }
      else if (/\s/.test(c)) { if (word !== null) out.push(word); word = null; }
      else word = (word || "") + c;
    }
    if (quote) return null;
    if (word !== null) out.push(word);
    return out;
  }

  // Returns {body, errors: [{line, message}]}, the errors sorted by line.
  // errors[0] before sorting is what the real interpreter reports.
  function parse(text) {
    const { body, errors } = new Parser(text).program();
    const first = errors[0] || null;
    errors.sort((a, b) => a.line - b.line);
    return { body, errors: errors.map(e => ({ line: e.line, message: e.message })),
             first: first && { line: first.line, message: first.message } };
  }

  // ---- Nodes back to text ----
  const plainWord = w => /^[^\s"'\\(){}#;]+$/.test(w.replace(/\{[^{}\n]*\}/g, "x"));
  const button = b => (/^[^\s";()]+$/.test(b) ? b : `"${b.replace(/"/g, "")}"`);
  const isBlock = n => ["picker", "window", "repeat", "while", "if", "comment"].includes(n.t);

  function head(n) {
    const s = n.src, extra = keys => keys.filter(k => s[k]).map(k => `; ${k}:${s[k]}`).join("");
    switch (n.t) {
      case "comment": return "# " + s.text;
      case "picker": return `picker(${n.options.join(";")})`;
      case "window": return `window("${s.text}"; buttons:${n.buttons.map(button).join(" ")}${n.exit ? "; exitButtonShown:true" : ""})`;
      case "input": return `input(${n.name}; "${s.text}"${extra(["default"])}${n.number ? "; number:true" : ""}${n.hidden ? "; hidden:true" : ""})`;
      case "slider": return `slider(${n.name}; "${s.text}"${extra(["from", "to", "default"])})`;
      case "checkbox": return `checkbox(${n.name}; "${s.text}"${extra(["default"])})`;
      case "file": return `file(${n.name}; "${s.text}"; type:${{ appimage: "AppImage" }[n.type] || n.type})`;
      case "notify": return `notify("${s.text}"${extra(["seconds"])})`;
      case "set": return `set ${n.name} = ${s.value}`;
      case "if": return `${n.negate ? "ifnot" : "if"} ${s.cond} do`;
      case "repeat": case "while": {
        const word = s.word || n.t, value = n.t === "while" ? s.cond : s.times;
        return s.do ? `${word} ${value} do` : `${word}(${value})`;
      }
      case "wait": return `wait(${s.seconds})`;
      case "cmd": return `cmd(${n.command})`;
      case "launch": {
        if (s.words.length === 1 && plainWord(s.words[0])) return "launch " + s.words[0];
        return `launch(${s.words.map(w => (plainWord(w) ? w : '"' + w.replace(/[\\"]/g, "\\$&") + '"')).join(" ")})`;
      }
      case "time": case "date": return `${n.t}(${n.name}; ${n.format})`;
      case "exists": return `exists(${n.name}; "${s.text}")`;
      case "output": return `output(${n.name}; ${n.command})`;
      case "save": return `save(${n.name})`;
      case "load": return `load(${n.name}${extra(["default"])})`;
      case "breakpoint": case "gotobp": return `${n.t} ${n.name}`;
      case "droptoconsole": return "dropToConsole";
      case "exit": return `exit(${n.how})`;
      default: return n.t;
    }
  }

  // Also sets every node's line to where it ends up in the text.
  function generate(body, indent = "", at = { line: 1 }) {
    let out = "";
    const inner = nodes => {
      at.line++;
      return `{\n${generate(nodes, indent + "  ", at)}${indent}}`;
    };
    const after = nodes => {
      if (!nodes.length || nodes.some(isBlock)) return inner(nodes);
      for (const n of nodes) n.line = at.line;
      return nodes.map(head).join("  ");
    };
    for (const n of body) {
      n.line = at.line;
      out += indent + head(n);
      if (n.t === "if") {
        out += " " + after(n.body);
        if (n.else) { at.line++; out += `\n${indent}else do ` + after(n.else); }
      } else if (n.src.do) out += " " + after(n.body);
      else if (n.t === "window" ? n.body.length : n.body) out += " " + inner(n.body);
      out += "\n";
      at.line++;
    }
    return out;
  }

  // ---- Values: numbers, strings and booleans ----
  const show = v => typeof v === "number" ? String(Number(v.toPrecision(10))) : String(v);
  const truth = v => typeof v === "string" ? v !== "" && v !== "false" : Boolean(v);
  function number(v, line) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
    throw new OalpError(line, `"${show(v)}" is not a number`);
  }
  function evaluate(e, names, line) {
    const get = x => evaluate(x, names, line);
    switch (e.t) {
      case "num": case "bool": return e.v;
      case "text": return e.parts.map(p => typeof p === "string" ? p : show(get(p))).join("");
      case "var":
        if (!names.has(e.name)) throw new OalpError(line, `"${e.name}" has no value yet`);
        return names.get(e.name);
      case "not": return !truth(get(e.a));
      case "neg": return -number(get(e.a), line);
    }
    const a = get(e.a);
    if (e.op === "and" || e.op === "or") return truth(a) === (e.op === "or") ? truth(a) : truth(get(e.b));
    const b = get(e.b);
    if (e.t === "random") {
      const [low, high] = [Math.trunc(number(a, line)), Math.trunc(number(b, line))].sort((x, y) => x - y);
      return low + Math.floor(Math.random() * (high - low + 1));
    }
    if (e.op === "+" && !(typeof a === "number" && typeof b === "number")) return show(a) + show(b);
    if (e.op === "=" || e.op === "!=") {
      let same;
      try { same = number(a, line) === number(b, line); } catch { same = show(a) === show(b); }
      return same === (e.op === "=");
    }
    const x = number(a, line), y = number(b, line);
    if ((e.op === "/" || e.op === "%") && y === 0) throw new OalpError(line, "cannot divide by 0");
    switch (e.op) {
      case "+": return x + y;
      case "-": return x - y;
      case "*": return x * y;
      case "/": return x / y;
      case "%": return ((x % y) + y) % y;
      case "<": return x < y;
      case ">": return x > y;
      case "<=": return x <= y;
      default: return x >= y;
    }
  }

  function clock(kind, format, now = new Date()) {
    const two = n => String(n).padStart(2, "0"), h = now.getHours();
    if (kind === "time") return format === "24h" ? `${two(h)}:${two(now.getMinutes())}` : `${h % 12 || 12}:${two(now.getMinutes())} ${h < 12 ? "AM" : "PM"}`;
    const y = now.getFullYear(), m = two(now.getMonth() + 1), d = two(now.getDate());
    return { YMD: `${y}-${m}-${d}`, DMY: `${d}.${m}.${y}`, MDY: `${m}/${d}/${y}` }[format];
  }

  // ---- Running. ui supplies the screen, so the editor can show a preview. ----
  // Ends with "poweroff", "restart" or "end".
  async function run(text, ui) {
    const { body, first } = parse(text);
    if (first) throw new OalpError(first.line, first.message);
    const names = new Map();
    // Returns null, "break", how the program ends, or {goto: name}.
    const walk = async (nodes, choice) => {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.t === "comment") continue;
        await ui.step(n, names);
        const line = n.line, get = e => evaluate(e, names, line);
        const num = (e, d) => (e === null ? d : number(get(e), line));
        let status = null;
        switch (n.t) {
          case "picker": status = await walk(n.body, await ui.pick(n.options)); break;
          case "window": {
            const clicked = await ui.window(get(n.text), n.buttons, n.exit);
            status = await walk(n.body, clicked);
            if (status === null && n.exit && clicked === "exit") status = "end";
            break;
          }
          case "input": names.set(n.name, await ui.input(get(n.text), n.default === null ? "" : show(get(n.default)), n.number, n.hidden)); break;
          case "slider": {
            const low = num(n.from, 0), high = num(n.to, 100);
            if (low >= high) throw new OalpError(line, "slider needs from: to be smaller than to:");
            names.set(n.name, await ui.slider(get(n.text), low, high, Math.min(Math.max(num(n.default, low), low), high)));
            break;
          }
          case "checkbox": names.set(n.name, await ui.checkbox(get(n.text), n.default !== null && truth(get(n.default)))); break;
          case "file": names.set(n.name, await ui.file(get(n.text), n.type)); break;
          case "notify": await ui.notify(get(n.text), Math.max(0, num(n.seconds, 3))); break;
          case "set": names.set(n.name, get(n.value)); break;
          case "if": {
            const yes = n.cond.t === "option" ? choice === n.cond.name : truth(get(n.cond));
            status = await walk(yes !== n.negate ? n.body : n.else || [], choice);
            break;
          }
          case "repeat":
            for (let left = Math.max(0, Math.trunc(num(n.times, 0))); left > 0 && status === null; left--) {
              await ui.step(n, names);
              status = await walk(n.body, choice);
            }
            if (status === "break") status = null;
            break;
          case "while":
            while (status === null && truth(get(n.cond))) {
              await ui.step(n, names);
              status = await walk(n.body, choice);
            }
            if (status === "break") status = null;
            break;
          case "break": status = "break"; break;
          case "wait": await ui.wait(Math.max(0, num(n.seconds, 0))); break;
          case "cmd": await ui.cmd(n.command, names); break;
          case "launch": {
            const words = n.words.map(get);
            if (!isProgram(words[0])) throw new OalpError(line, `launch needs a .sh or .AppImage file, not ${words[0]}`);
            const failed = await ui.launch(words);
            if (failed) throw new OalpError(line, `${words[0]} ${failed}`);
            break;
          }
          case "time": case "date": names.set(n.name, clock(n.t, n.format)); break;
          case "exists": names.set(n.name, await ui.exists(get(n.text))); break;
          case "output": names.set(n.name, await ui.output(n.command, names)); break;
          case "save":
            if (!names.has(n.name)) throw new OalpError(line, `"${n.name}" has no value yet`);
            ui.save(n.name, names.get(n.name));
            break;
          case "load": {
            const saved = ui.load(n.name);
            names.set(n.name, saved !== undefined ? saved : n.default === null ? "" : get(n.default));
            break;
          }
          case "gotobp": status = { goto: n.name }; break;
          case "droptoconsole": await ui.console(); break;
          case "exit": status = n.how; break;
        }
        if (status !== null && status.goto) {
          const target = nodes.findIndex(x => x.t === "breakpoint" && x.name === status.goto);
          if (target < 0) return status;
          i = target;
        } else if (status !== null) return status;
      }
      return null;
    };
    return (await walk(body, null)) || "end";
  }

  return { parse, generate, head, shellSplit, evaluate, show, run, clock, isProgram, COMMANDS, RESERVED, NAME, OalpError };
})();
if (typeof module !== "undefined") module.exports = OALP;
