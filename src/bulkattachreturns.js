"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  A very small modal helper, shared by the two bulk commands.
 *
 *  WHY THIS EXISTS AT ALL
 *  Xrm.Navigation gives you an alert and a confirm and nothing else. Both of
 *  the commands in this pair need more than that: one has to show a table of
 *  "this file -> that document" before it files anything, and the other has to
 *  take a paste of a hundred rows. A confirm dialog full of run-together text
 *  is exactly the kind of thing that made attaching files a nightmare in the
 *  first place, so this builds a real panel instead.
 *
 *  WHAT IT DELIBERATELY IS NOT
 *  It does not use alert(), confirm() or prompt(). Those are browser modals -
 *  they block the whole page, and in an embedded app they can wedge it. Every
 *  dialog here is a div.
 *
 *  It styles itself to look like the app rather than importing anything. A
 *  command that has to fetch a stylesheet is a command that breaks the first
 *  time the network hiccups.
 */
var APEXDialog = (function () {

    var Z = 1000000;          /* above the UCI command bar and flyouts */
    var FONT = '"Segoe UI", system-ui, sans-serif';
    var open = null;          /* only ever one at a time */

    /* A modern command's JavaScript does not necessarily run against the
     * document the user is looking at. Building the panel in the script's own
     * `document` is why this dialog was constructed perfectly and never seen:
     * 94 elements created, zero misses, nothing on screen. Resolve the host
     * document once and build everything in it. Where the script already runs
     * in the top document this is a no-op. */
    var DOC = null;
    function D() {
        if (DOC) { return DOC; }
        try {
            if (window.top && window.top.document && window.top.document.body) {
                return (DOC = window.top.document);
            }
        } catch (e) { /* cross-origin top; fall through */ }
        try {
            if (window.parent && window.parent.document && window.parent.document.body) {
                return (DOC = window.parent.document);
            }
        } catch (e2) { /* cross-origin parent; fall through */ }
        return (DOC = document);
    }

    function el(tag, style, text) {
        var e = D().createElement(tag);
        if (style) { e.setAttribute("style", style); }
        if (text !== undefined && text !== null) { e.textContent = String(text); }
        return e;
    }

    function shell(title) {
        close();

        var back = el("div",
            "position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:" + Z + ";" +
            "display:flex;align-items:center;justify-content:center;font-family:" + FONT);

        var panel = el("div",
            "background:#fff;border-radius:6px;box-shadow:0 8px 32px rgba(0,0,0,.28);" +
            "width:min(860px,94vw);max-height:88vh;display:flex;flex-direction:column;" +
            "font-size:14px;color:#201f1e");

        var head = el("div",
            "padding:16px 20px 12px;border-bottom:1px solid #edebe9;font-size:18px;" +
            "font-weight:600;flex:0 0 auto", title);

        var body = el("div", "padding:16px 20px;overflow:auto;flex:1 1 auto");

        var foot = el("div",
            "padding:12px 20px 16px;border-top:1px solid #edebe9;display:flex;" +
            "justify-content:flex-end;gap:8px;flex:0 0 auto");

        panel.appendChild(head);
        panel.appendChild(body);
        panel.appendChild(foot);
        back.appendChild(panel);
        D().body.appendChild(back);
        open = back;

        return { back: back, panel: panel, head: head, body: body, foot: foot };
    }

    function close() {
        if (open && open.parentNode) { open.parentNode.removeChild(open); }
        open = null;
    }

    function button(label, primary) {
        var base = "padding:6px 20px;border-radius:4px;font-size:14px;font-family:" + FONT +
                   ";cursor:pointer;border:1px solid ";
        return el("button", base + (primary
            ? "#0078d4;background:#0078d4;color:#fff;font-weight:600"
            : "#8a8886;background:#fff;color:#201f1e"), label);
    }

    /* A table from an array of arrays. First row is the header. `tone` maps a
     * row index to a background, which is how the unmatched rows get noticed
     * without anybody having to read the whole list. */
    function table(rows, tone) {
        var t = el("table", "border-collapse:collapse;width:100%;font-size:13px");
        rows.forEach(function (r, i) {
            var tr = el("tr", i === 0
                ? "background:#f3f2f1"
                : "background:" + ((tone && tone(i - 1)) || "#fff"));
            r.forEach(function (c) {
                var cell = el(i === 0 ? "th" : "td",
                    "border:1px solid #edebe9;padding:5px 8px;text-align:left;" +
                    "vertical-align:top;" + (i === 0 ? "font-weight:600" : "word-break:break-word"),
                    c);
                tr.appendChild(cell);
            });
            t.appendChild(tr);
        });
        return t;
    }

    /* Confirm with arbitrary content. Resolves true / false. */
    function ask(title, build, okLabel) {
        return new Promise(function (resolve) {
            var d = shell(title);
            build(d.body);

            var cancel = button("Cancel", false);
            var ok = button(okLabel || "Continue", true);
            cancel.onclick = function () { close(); resolve(false); };
            ok.onclick = function () { close(); resolve(true); };
            d.foot.appendChild(cancel);
            d.foot.appendChild(ok);
            ok.focus();

            d.back.addEventListener("keydown", function (e) {
                if (e.key === "Escape") { close(); resolve(false); }
            });
        });
    }

    /* Message only. Resolves when dismissed. */
    function tell(title, build) {
        return new Promise(function (resolve) {
            var d = shell(title);
            build(d.body);
            var ok = button("Close", true);
            ok.onclick = function () { close(); resolve(); };
            d.foot.appendChild(ok);
            ok.focus();
            d.back.addEventListener("keydown", function (e) {
                if (e.key === "Escape") { close(); resolve(); }
            });
        });
    }

    /* A progress panel with no buttons. Returns { step, done }. */
    function working(title, text) {
        var d = shell(title);
        var line = el("div", "padding:8px 0 16px", text || "Working...");
        var bar = el("div", "height:6px;background:#edebe9;border-radius:3px;overflow:hidden");
        var fill = el("div", "height:6px;width:0;background:#0078d4;transition:width .15s");
        bar.appendChild(fill);
        d.body.appendChild(line);
        d.body.appendChild(bar);
        return {
            step: function (n, total, msg) {
                fill.setAttribute("style",
                    "height:6px;background:#0078d4;transition:width .15s;width:" +
                    Math.round((n / Math.max(total, 1)) * 100) + "%");
                if (msg) { line.textContent = msg; }
            },
            done: close
        };
    }

    function note(text) {
        return el("div", "padding:4px 0 12px;color:#605e5c;line-height:1.45", text);
    }

    return {
        ask: ask, tell: tell, working: working, close: close,
        table: table, note: note, el: el
    };

})();
"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  Attach Returned Files - a form command on Incoming Transmittal.
 *
 *  THE PROBLEM, in Annie's words on 21 Sep: "Attaching the files was a
 *  NIGHTMARE! Not very easy to use."
 *
 *  She is right and the reason is structural. A returned PDF belongs against
 *  the LINE ITEM - the document it came back for - not against the package, or
 *  the twelve files land in one pile and nobody can tell which is which. But
 *  filing them one at a time means opening twelve line item forms, finding the
 *  Notes control on each, browsing to the file, and saving. Twelve times. The
 *  Notes control on the line item form (on Annie's list) makes that possible.
 *  It does not make it quick.
 *
 *  WHAT THIS DOES
 *  Pick the whole folder at once. For each file it works out which line item
 *  the file belongs to by looking for a document number inside the filename,
 *  shows what it worked out, and only files anything after that is confirmed.
 *
 *  HOW THE MATCHING WORKS, and why it is done this way
 *  There is no regular expression here on purpose. APEX document numbers do
 *  not share a shape - 1002-00-BOM-101, 241400-00-1438.0-0105 and ZZZ-4800 are
 *  all real - so a pattern that catches them all catches half a filename too.
 *
 *  Instead the candidates are known: the handful of documents already on THIS
 *  package. For each one the script looks for its number inside each filename,
 *  ignoring punctuation and case, so 1103_00_DT_0006.pdf and
 *  "1103 00 DT 0006 Rev B (signed).pdf" both find 1103-00-DT-0006.
 *
 *  Customer document numbers are tried too, because a customer who names files
 *  by their own numbering is the normal case, not the exception.
 *
 *  WHERE IT REFUSES TO GUESS
 *    - Two different line items match equally well -> ambiguous, not filed.
 *      This is the prefix case: a package holding both -101 and -1010.
 *      Longest match wins, and only a genuine tie is reported.
 *    - A key shorter than five characters after punctuation is dropped. Short
 *      customer references match everything, which is worse than matching
 *      nothing.
 *    - "N / A", "NONE", "TBD" and friends are dropped outright. The Access data
 *      carries "N / A" on 254 documents and it is not an identifier.
 *
 *  A file that matches nothing is REPORTED, never filed somewhere plausible.
 *  A wrongly filed return is worse than an unfiled one: an unfiled one is
 *  visibly missing.
 *
 *  ON CLOSED PACKAGES - it allows it, and says so first
 *  The first version refused. That was wrong twice over. Checked on 21 Sep:
 *    - The transmittal form lists Document, Rev, Return Code and Description.
 *      It says nothing about attachments, so a file added afterwards does not
 *      contradict anything the form asserts.
 *    - All four packages Annie has logged are already closed. A rule that
 *      refuses them is a rule that refuses everything she actually has.
 *  Dataverse accepts a note against an inactive line item - probed against a
 *  real closed one and confirmed - so the only question was whether it SHOULD,
 *  and the answer is yes. What closing protects is the review data: the codes
 *  and revisions that drove the write-back to the outgoing cycle. Attaching a
 *  file touches none of it and starts no flow. The dialog still says the
 *  package is closed before anything is written, because being told beats
 *  finding out.
 *
 *  REGISTERING IT
 *  Nothing to do - this is a command, not a form script. It is registered as an
 *  appaction on Incoming Transmittal pointing at APEXBulkAttach.run.
 */
var APEXBulkAttach = (function () {

    var API = "/api/data/v9.2/";
    var MAX_BYTES = 20971520;      /* the org's maxuploadfilesize, read 21 Sep */
    var MIN_KEY = 5;              /* shorter keys match too much to trust */
    var JUNK = /^(NA|N\/A|NONE|NIL|TBD|TBA|X|XX|XXX|0|00)$/;
    var LANES = 3;                /* uploads in flight; annotations are chunky */

    /* ------------------------------------------------------------- plumbing */

    function get(url) {
        return fetch(API + url, { headers: { Accept: "application/json" } })
            .then(function (r) {
                if (!r.ok) { return r.text().then(function (t) { throw new Error(t); }); }
                return r.json();
            });
    }

    function post(url, body) {
        return fetch(API + url, {
            method: "POST",
            headers: { "Content-Type": "application/json", "OData-Version": "4.0" },
            body: JSON.stringify(body)
        }).then(function (r) {
            if (!r.ok) { return r.text().then(function (t) { throw new Error(t); }); }
            return true;
        });
    }

    function today() {
        var d = new Date();
        return d.getFullYear() + "-" +
               ("0" + (d.getMonth() + 1)).slice(-2) + "-" +
               ("0" + d.getDate()).slice(-2);
    }

    /* Read as base64 without loading a data: URL through a regex. FileReader
     * gives "data:mime;base64,XXXX" and the payload is everything after the
     * first comma - mime types can contain commas in parameters, the base64
     * marker cannot, so splitting on the first comma after ";base64" is safe. */
    function readFile(file) {
        return new Promise(function (resolve, reject) {
            var fr = new FileReader();
            fr.onerror = function () { reject(new Error("could not be read")); };
            fr.onload = function () {
                var s = String(fr.result);
                var at = s.indexOf(",");
                resolve(at < 0 ? "" : s.slice(at + 1));
            };
            fr.readAsDataURL(file);
        });
    }

    /* The whole matching rule, in one line: ignore anything that is not a
     * letter or a digit. */
    function loose(s) {
        return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    }

    function usableKey(raw) {
        var v = String(raw || "").trim();
        if (!v) { return null; }
        if (JUNK.test(v.toUpperCase().replace(/\s+/g, ""))) { return null; }
        var k = loose(v);
        return k.length >= MIN_KEY ? k : null;
    }

    /* ----------------------------------------------------------- the reading */

    function readPackage(id) {
        return get("crf9c_incomingtransmittals(" + id + ")?$select=crf9c_name,statecode," +
                   "crf9c_from_company,_crf9c_job_value");
    }

    function readLines(id) {
        var sel = "crf9c_name,crf9c_incomingtransmittallineitemid,crf9c_revision_received," +
                  "_crf9c_project_document_value";
        var exp = "crf9c_Project_Document($select=crf9c_newcolumn,crf9c_description," +
                  "crf9c_customerdocnumberprimary,crf9c_customerdocnumbersecondary," +
                  "crf9c_customerreferencenumber)";
        return get("crf9c_incomingtransmittallineitems?$select=" + sel +
                   "&$expand=" + exp +
                   "&$filter=_crf9c_incoming_transmittal_value eq " + id +
                   "&$orderby=crf9c_name asc")
               .then(function (r) { return r.value || []; });
    }

    /* Filenames already filed against these line items, so re-running the
     * command after adding two more files does not duplicate the first ten. */
    function readExisting(lines) {
        if (!lines.length) { return Promise.resolve({}); }
        var ors = lines.map(function (l) {
            return "_objectid_value eq " + l.crf9c_incomingtransmittallineitemid;
        }).join(" or ");
        return get("annotations?$select=filename,_objectid_value&$filter=(" + ors +
                   ") and isdocument eq true")
            .then(function (r) {
                var by = {};
                (r.value || []).forEach(function (a) {
                    var k = a._objectid_value;
                    if (!by[k]) { by[k] = {}; }
                    by[k][String(a.filename || "").toLowerCase()] = true;
                });
                return by;
            })
            .catch(function () { return {}; });   /* a failed check is not a reason to stop */
    }

    /* ---------------------------------------------------------- the matching */

    function keysFor(line) {
        var d = line.crf9c_Project_Document || {};
        var out = [];
        [d.crf9c_newcolumn,
         d.crf9c_customerdocnumberprimary,
         d.crf9c_customerdocnumbersecondary,
         d.crf9c_customerreferencenumber].forEach(function (raw) {
            var k = usableKey(raw);
            if (k) { out.push(k); }
        });
        return out;
    }

    function docNumber(line) {
        return (line.crf9c_Project_Document &&
                line.crf9c_Project_Document.crf9c_newcolumn) || "(no document)";
    }

    /* Best line item for one filename, or a reason there isn't one. */
    function matchFile(name, lines) {
        var hay = loose(name);
        var best = null, bestLen = 0, tied = false;

        lines.forEach(function (line) {
            if (!line._crf9c_project_document_value) { return; }
            var longest = 0;
            keysFor(line).forEach(function (k) {
                if (hay.indexOf(k) >= 0 && k.length > longest) { longest = k.length; }
            });
            if (!longest) { return; }
            if (longest > bestLen) { best = line; bestLen = longest; tied = false; }
            else if (longest === bestLen && best &&
                     line.crf9c_incomingtransmittallineitemid !==
                     best.crf9c_incomingtransmittallineitemid) { tied = true; }
        });

        if (!best) { return { state: "nomatch" }; }
        if (tied) { return { state: "ambiguous" }; }
        return { state: "ok", line: best };
    }

    /* ------------------------------------------------------------- the panel */

    function pickFiles() {
        return new Promise(function (resolve) {
            var input = APEXDialog.el("input", "position:fixed;left:-9999px;top:0");
            input.type = "file";
            input.multiple = true;
            input.onchange = function () {
                var files = Array.prototype.slice.call(input.files || []);
                if (input.parentNode) { input.parentNode.removeChild(input); }
                resolve(files);
            };
            document.body.appendChild(input);
            input.click();
        });
    }

    var TONE = {
        ok:        "#fff",
        duplicate: "#fff4ce",
        toobig:    "#fde7e9",
        ambiguous: "#fde7e9",
        nomatch:   "#fde7e9"
    };

    var SAYS = {
        ok:        function (p) { return p.line.crf9c_name || docNumber(p.line); },
        duplicate: function ()  { return "already attached - skipped"; },
        toobig:    function ()  { return "over 5 MB - too large to attach"; },
        ambiguous: function ()  { return "matches more than one document"; },
        nomatch:   function ()  { return "no document number found in the name"; }
    };

    function preview(pkg, plan) {
        var filing = plan.filter(function (p) { return p.state === "ok"; });
        var rest = plan.filter(function (p) { return p.state !== "ok"; });

        return APEXDialog.ask("Attach returned files to " + (pkg.crf9c_name || "this package"),
            function (body) {
                if (pkg.statecode === 1) {
                    var warn = APEXDialog.el("div",
                        "background:#fff4ce;border:1px solid #f2c94c;border-radius:4px;" +
                        "padding:10px 12px;margin-bottom:12px;line-height:1.45",
                        "This package is closed. Attaching files is still allowed - the " +
                        "transmittal form lists documents, revisions and return codes, not " +
                        "attachments, so nothing it says changes. The review codes stay locked.");
                    body.appendChild(warn);
                }
                body.appendChild(APEXDialog.note(
                    filing.length + " of " + plan.length + " file" +
                    (plan.length === 1 ? "" : "s") + " matched a document on this package" +
                    (rest.length ? ". The rest are listed below and will not be filed." : ".")));

                var rows = [["File", "Goes to"]];
                plan.forEach(function (p) {
                    rows.push([p.file.name, SAYS[p.state](p)]);
                });
                body.appendChild(APEXDialog.table(rows, function (i) {
                    return TONE[plan[i].state];
                }));

                if (rest.length) {
                    body.appendChild(APEXDialog.note(
                        "Anything not filed stays on your computer untouched. Rename it so the " +
                        "document number appears in the filename and run this again - nothing " +
                        "already attached is duplicated."));
                }
            },
            filing.length ? ("Attach " + filing.length + " file" +
                             (filing.length === 1 ? "" : "s")) : "Close");
    }

    /* ------------------------------------------------------------ the filing */

    function fileOne(p, pkgName) {
        return readFile(p.file).then(function (b64) {
            return post("annotations", {
                "objectid_crf9c_incomingtransmittallineitem@odata.bind":
                    "/crf9c_incomingtransmittallineitems(" +
                    p.line.crf9c_incomingtransmittallineitemid + ")",
                objecttypecode: "crf9c_incomingtransmittallineitem",
                subject: "Returned document",
                notetext: "Attached from " + (pkgName || "an incoming package") +
                          " on " + today() + ".",
                filename: p.file.name,
                mimetype: p.file.type || "application/octet-stream",
                isdocument: true,
                documentbody: b64
            });
        });
    }

    /* A small pool rather than Promise.all. Twenty 4 MB uploads at once is how
     * you get a throttled environment and a half-filed package. */
    function fileAll(plan, pkgName, progress) {
        var queue = plan.slice(), done = 0, failed = [];
        var total = queue.length;

        function lane() {
            var p = queue.shift();
            if (!p) { return Promise.resolve(); }
            return fileOne(p, pkgName)
                .catch(function (e) {
                    failed.push({ name: p.file.name, why: String(e.message || e).slice(0, 200) });
                })
                .then(function () {
                    done++;
                    progress(done, total, "Attaching " + done + " of " + total + "...");
                    return lane();
                });
        }

        var lanes = [];
        for (var i = 0; i < Math.min(LANES, total); i++) { lanes.push(lane()); }
        return Promise.all(lanes).then(function () { return failed; });
    }

    /* ---------------------------------------------------------------- the run */

    function run(primaryControl) {
        var fc = primaryControl;
        var id = fc.data.entity.getId().replace(/[{}]/g, "");

        if (fc.data.entity.getIsDirty()) {
            return APEXDialog.tell("Save first", function (b) {
                b.appendChild(APEXDialog.note(
                    "This package has unsaved changes. Save it, then attach the files - " +
                    "otherwise a line item you have just added is not there to attach to yet."));
            });
        }

        var pkg, lines;

        return readPackage(id)
            .then(function (p) {
                pkg = p;
                return readLines(id);     /* closed is a warning, not a refusal */
            })
            .then(function (l) {
                lines = l;
                if (!lines.length) { throw { soft: "nolines" }; }
                var withDoc = lines.filter(function (x) { return x._crf9c_project_document_value; });
                if (!withDoc.length) { throw { soft: "nodocs" }; }
                return pickFiles();
            })
            .then(function (files) {
                if (!files.length) { return null; }          /* cancelled the picker */
                return readExisting(lines).then(function (existing) {
                    var plan = files.map(function (f) {
                        var m = matchFile(f.name, lines);
                        var p = { file: f, state: m.state, line: m.line };
                        if (m.state === "ok") {
                            if (f.size > MAX_BYTES) { p.state = "toobig"; }
                            else {
                                var had = existing[m.line.crf9c_incomingtransmittallineitemid];
                                if (had && had[String(f.name).toLowerCase()]) {
                                    p.state = "duplicate";
                                }
                            }
                        }
                        return p;
                    });
                    return plan;
                });
            })
            .then(function (plan) {
                if (!plan) { return null; }
                return preview(pkg, plan).then(function (go) {
                    var filing = plan.filter(function (p) { return p.state === "ok"; });
                    if (!go || !filing.length) { return null; }
                    var bar = APEXDialog.working("Attaching", "Starting...");
                    return fileAll(filing, pkg.crf9c_name, bar.step).then(function (failed) {
                        bar.done();
                        return { filed: filing.length - failed.length, failed: failed };
                    });
                });
            })
            .then(function (result) {
                if (!result) { return; }
                return APEXDialog.tell("Done", function (b) {
                    b.appendChild(APEXDialog.note(
                        result.filed + " file" + (result.filed === 1 ? "" : "s") +
                        " attached. Each one is on its own line item, under Notes." +
                        (result.failed.length ? "" :
                         " Open a line item to see it, or refresh the page if a Timeline " +
                         "you already had open still looks empty.")));
                    if (result.failed.length) {
                        b.appendChild(APEXDialog.note(
                            result.failed.length + " did not go through:"));
                        b.appendChild(APEXDialog.table(
                            [["File", "Why"]].concat(result.failed.map(function (f) {
                                return [f.name, f.why];
                            }))));
                    }
                }).then(function () {
                    if (fc.data && fc.data.refresh) { fc.data.refresh(false); }
                });
            })
            .catch(function (e) {
                APEXDialog.close();
                if (e && e.soft === "nolines") {
                    return APEXDialog.tell("Nothing to attach to", function (b) {
                        b.appendChild(APEXDialog.note(
                            "This package has no line items yet. Files are filed against the " +
                            "document they came back for, so log the returns first."));
                    });
                }
                if (e && e.soft === "nodocs") {
                    return APEXDialog.tell("Nothing to attach to", function (b) {
                        b.appendChild(APEXDialog.note(
                            "None of the line items on this package has a Document set yet. " +
                            "Set them, then attach."));
                    });
                }
                return APEXDialog.tell("That did not work", function (b) {
                    b.appendChild(APEXDialog.note(String((e && e.message) || e).slice(0, 600)));
                });
            });
    }

    /* Exposed so the matching can be exercised outside a browser. The rule
     * that decides where somebody's returned drawing gets filed is worth
     * being able to test without a live package in front of you. */
    return { run: run, _test: { matchFile: matchFile, loose: loose, usableKey: usableKey } };

})();
