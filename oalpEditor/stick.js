// The Stick page: shows a 1app Linux stick, updates it, and edits 1APPCFG.TXT.
"use strict";

// ---- 1APPCFG.TXT. Same rules as cfg() in rootfs/usr/local/bin/1app-launch:
// the last "KEY = value" line counts, and quotes around the value are removed. ----
const StickConfig = {
  line: key => new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(.*)$`, "i"),

  read(text, key) {
    const found = text.replace(/^\ufeff/, "").split(/\r?\n/).map(l => StickConfig.line(key).exec(l)).filter(Boolean).pop();
    if (!found) return "";
    return found[1].replace(/\s+$/, "").replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  },

  // Changes only the lines of the given settings, so comments stay.
  write(text, values) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = text.split(/\r?\n/);
    for (const [key, raw] of Object.entries(values)) {
      if (StickConfig.read(text, key) === raw) continue;
      const value = raw.replace(/[\r\n]+/g, " ");
      // Quotes keep spaces at the ends, and quotes that belong to the value.
      const quote = /^'.*'$/.test(value) ? "'" : /^\s|\s$|^".*"$/.test(value) ? '"' : "";
      const entry = key + "=" + quote + value + quote;
      const at = lines.map((l, i) => (StickConfig.line(key).test(l.replace(/^\ufeff/, "")) ? i : -1)).filter(i => i >= 0).pop();
      if (at !== undefined) lines[at] = entry;
      else if (lines[lines.length - 1] === "") lines.splice(-1, 0, entry);
      else lines.push(entry);
    }
    return lines.join(eol);
  },
};
if (typeof module !== "undefined") module.exports = StickConfig;

const StickPage = typeof document === "undefined" ? null : (() => {
  const KEYBOARDS = { us: "English (US)", gb: "English (UK)", at: "German (Austria)", de: "German (Germany)", ch: "German (Switzerland)",
    fr: "French", be: "Belgian", nl: "Dutch", it: "Italian", es: "Spanish", pt: "Portuguese", br: "Portuguese (Brazil)", dk: "Danish",
    no: "Norwegian", se: "Swedish", fi: "Finnish", pl: "Polish", cz: "Czech", sk: "Slovak", hu: "Hungarian", si: "Slovenian",
    hr: "Croatian", ro: "Romanian", tr: "Turkish", gr: "Greek", ua: "Ukrainian", ru: "Russian", jp: "Japanese" };
  const KEYS = ["APP", "ARGS", "ONEXIT", "KEYBOARD", "TIMEZONE", "WIFI_SSID", "WIFI_PASSWORD"];
  let sticks = null, latest = null, looking = false, problem = "", current = 0, inputs = {}, message = "", failed = false;

  const stick = () => sticks && sticks[current];
  const values = () => Object.fromEntries(KEYS.map(k => [k, inputs[k].value]));
  const edited = () => Boolean(stick() && inputs.APP && KEYS.some(k => inputs[k].value !== inputs[k].saved));

  function row(key, label, input, hint) {
    input.id = "cfg-" + key;
    input.value = input.saved = StickConfig.read(stick().config, key);
    input.addEventListener("input", refresh);
    inputs[key] = input;
    return el("div.field", {}, el("label", { htmlFor: input.id }, label), input, hint ? el("small", {}, hint) : null);
  }
  // The current value always gets an entry, even if it is not in the list.
  function select(key, options) {
    const now = StickConfig.read(stick().config, key);
    const match = options.find(([v]) => v.toLowerCase() === now.toLowerCase());
    if (match) match[0] = now; else options.push([now, now]);
    return el("select", {}, ...options.map(([v, l]) => el("option", { value: v }, l)));
  }
  const textField = (type = "text") => {
    const i = el("input", { type, spellcheck: false, autocomplete: "off" });
    i.setAttribute("autocorrect", "off");
    i.setAttribute("autocapitalize", "off");
    return i;
  };

  function versionPart() {
    const s = stick(), known = latest && latest.version;
    const status = looking ? "Looking for the newest version on GitHub…"
      : !known ? problem || "The newest version could not be looked up on GitHub."
      : known === s.version ? `This is the newest version.` : `Version ${known} is available on GitHub (${Math.round(latest.size / 1e6)} MB).`;
    const newer = known && known !== s.version;
    return el("section", {}, el("h2", {}, "System"),
      el("p", {}, s.version ? `1app Linux ${s.version}` : "1app Linux, a version before 1.1", el("br"), status),
      el("div.buttons", {},
        known ? el("button" + (newer ? ".primary" : ""), { onclick: () => update(false) }, newer ? `Update to ${known}` : "Install again") : null,
        !known && !looking ? el("button", { onclick: () => { look(false); drawVersion(); } }, "Try again") : null,
        el("button", { onclick: () => update(true) }, "Update from a file…")),
      el("small", {}, "An update replaces only the system. Your settings, programs and saved files stay."));
  }

  function settingsPart() {
    const s = stick();
    const programs = s.files.filter(f => /\.(sh|appimage|oalp)$/i.test(f)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    const zones = typeof Intl.supportedValuesOf === "function" ? ["UTC", ...Intl.supportedValuesOf("timeZone").filter(z => z !== "UTC")] : ["UTC", "Europe/Vienna", "Europe/Berlin"];
    return el("section", {}, el("h2", {}, "Settings (1APPCFG.TXT)"),
      row("APP", "Program to start", select("APP", [...programs.map(p => [p, p]), ["FIRSTAPPIMG", "The first AppImage"], ["FIRSTSH", "The first .sh file"], ["", "The only program on the stick"]])),
      row("ARGS", "Arguments", textField(), "Only for .sh and .AppImage files"),
      row("ONEXIT", "When the program is closed", select("ONEXIT", [["poweroff", "Shut down the PC"], ["restart", "Start the program again"]])),
      row("KEYBOARD", "Keyboard", select("KEYBOARD", Object.entries(KEYBOARDS).map(([v, l]) => [v, l]))),
      row("TIMEZONE", "Time zone", select("TIMEZONE", zones.map(z => [z, z.replace(/_/g, " ")]))),
      row("WIFI_SSID", "Wi-Fi name", textField(), "Not needed with a network cable"),
      row("WIFI_PASSWORD", "Wi-Fi password", textField("password"), "Saved on the stick as plain text. Anyone with the stick can read it."),
      el("div.buttons", {}, el("button.primary", { id: "stick-save", onclick: save }, "Save settings"),
        el("button", { id: "stick-undo", onclick: draw }, "Undo changes"),
        el("span", { id: "stick-message" })));
  }

  function draw() {
    const page = $("stick-page"), body = $("stick-body");
    if (page.hidden) return;
    inputs = {};
    if (!sticks) body.replaceChildren(el("p", {}, "Looking for sticks…"));
    else if (!sticks.length) body.replaceChildren(el("section", {}, el("h2", {}, "No stick found"),
      el("p", {}, "Plug in a 1app Linux stick and wait until it appears in the Finder. Then click Refresh.")));
    else {
      const which = sticks.length > 1 ? el("select", { onchange: e => {
        if (!mayLeave()) { e.target.value = current; return; }
        current = Number(e.target.value); message = ""; draw();
      } }, ...sticks.map((s, i) => el("option", { value: i, selected: i === current }, s.name))) : null;
      if (which) which.setAttribute("aria-label", "Stick");
      body.replaceChildren(el("div.title", {}, which || el("h1", {}, stick().name)), settingsPart(), versionPart());
    }
    refresh();
  }

  function refresh() {
    if (!inputs.APP) return;
    const dirty = edited();
    $("stick-save").disabled = $("stick-undo").disabled = !dirty;
    $("stick-message").textContent = dirty ? "" : message;
    $("stick-message").className = failed ? "failed" : "";
  }
  const mayLeave = () => !edited() || confirm("Discard the changed settings?");

  function save() {
    const s = stick();
    // Send the change, not the file: the app reads the file again before writing.
    host.postMessage({ t: "stickSave", path: s.path, before: s.config, config: StickConfig.write(s.config, values()) });
  }
  function update(fromFile) {
    if (!mayLeave()) return;
    message = "";
    host.postMessage({ t: "stickUpdate", path: stick().path, file: fromFile });
  }
  function look(sticksToo = true) {
    message = ""; looking = true;
    if (host) host.postMessage({ t: sticksToo ? "stick" : "stickLatest" });
  }
  // Redraws only this part, so settings that are being typed stay.
  function drawVersion() {
    const part = $("stick-body").querySelectorAll("section")[1];
    if (stick() && part) part.replaceWith(versionPart());
  }

  return {
    open() { if (!$("stick-page").hidden) return; $("stick-page").hidden = false; sticks = null; current = 0; draw(); look(); $("stick-close").focus(); },
    close() { if (!mayLeave()) return; inputs = {}; $("stick-page").hidden = true; $("stick").focus(); },
    refresh() { if (mayLeave()) look(); },
    // From the Mac app:
    show(list) {
      const path = stick() && stick().path;
      sticks = list;
      current = Math.max(0, list.findIndex(s => s.path === path));
      draw();
    },
    showLatest(release, why) {
      latest = release; problem = why || ""; looking = false;
      drawVersion();
    },
    saved(error, config) {
      failed = Boolean(error);
      message = error || "Saved.";
      if (!error) { stick().config = config; for (const k of KEYS) inputs[k].saved = inputs[k].value; }
      refresh();
      if (error) $("stick-message").textContent = error;
    },
  };
})();
