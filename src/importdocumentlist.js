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
 *  Import Document List - a form command on Job.
 *
 *  WHY
 *  Every new large job arrives with a customer SDRL: a spreadsheet of the
 *  documents APEX owes them. Today those get typed in one at a time. On a
 *  136-document job that is a day of work and the first place a typo enters
 *  the system, because the document number typed here is the number every
 *  transmittal, cycle and return is matched on afterwards.
 *
 *  WHAT IT DOES
 *  Paste the block straight out of Excel. It reads the header row, shows you
 *  exactly what it is about to create and what it is going to skip, and only
 *  then writes.
 *
 *  THE HEADER ROW IS REQUIRED, ON PURPOSE
 *  It would be less typing to assume a fixed column order. It would also mean
 *  that the day a customer sends the columns the other way round, this happily
 *  loads every description into the document number field. A header row is one
 *  line of effort and it makes the import self-describing. If the header is not
 *  recognised the dialog says which names it knows rather than guessing.
 *
 *  DUPLICATES ARE CHECKED ORG-WIDE, NOT PER JOB
 *  APEX document numbers carry the job number in them, so a repeat across jobs
 *  is a mistake rather than a coincidence. Rows that already exist are skipped
 *  and listed; they do not stop the rest of the import. Repeats WITHIN the
 *  paste are caught too - the second one is skipped, because a spreadsheet
 *  with the same document on two lines is the normal shape of a copy-paste
 *  accident.
 *
 *  STATUS
 *  Defaults to Not Submitted, which is what a document on a fresh SDRL is.
 *  A Status column in the paste overrides it.
 *
 *  FORECAST DATES
 *  Safe to import as of 20 Sep. The old business rule demanded a Reason for
 *  Change from anything carrying a forecast date and would have rejected most
 *  of a real SDRL; it is off, and the replacement only asks a person filling in
 *  the form when a date actually moves.
 *
 *  REGISTERING IT
 *  Nothing to do - this is a command, registered as an appaction on Job
 *  pointing at APEXImportDocs.run.
 */
var APEXImportDocs = (function () {

    var API = "/api/data/v9.2/";
    var MAX_ROWS = 500;
    var LANES = 6;
    var NOT_SUBMITTED = 241490001;

    var STATUS = {
        cancelled: 241490000,
        notsubmitted: 241490001,
        submitted: 241490002,
        superseded: 241490003,
        voided: 241490004
    };

    /*  Header name -> column. Everything is compared with punctuation, spaces
     *  and case removed, so "Customer Doc. No" and "customer doc no" are the
     *  same thing. Order matters only for the printed help. */
    var COLUMNS = [
        { field: "crf9c_newcolumn", type: "text", label: "Document ID", required: true,
          names: ["documentid", "documentnumber", "documentno", "docid", "docno",
                  "apexdocnumber", "apexdocumentnumber", "number"] },
        { field: "crf9c_description", type: "text", label: "Description",
          names: ["description", "title", "documenttitle", "doctitle", "documentdescription"] },
        { field: "crf9c_customerdocnumberprimary", type: "text", label: "Customer Doc Number",
          names: ["customerdocnumber", "customerdocno", "custdocno", "customerdocumentnumber",
                  "customerdocnumberprimary", "customernumber"] },
        { field: "crf9c_customerdocnumbersecondary", type: "text", label: "Customer Doc Number 2",
          names: ["customerdocnumber2", "customerdocno2", "customerdocnumbersecondary",
                  "secondarycustomerdocnumber", "customerdocnosecondary"] },
        { field: "crf9c_customerreferencenumber", type: "text", label: "Customer Reference",
          names: ["customerreference", "customerref", "customerreferencenumber", "reference"] },
        { field: "crf9c_primarysdrcode", type: "text", label: "Primary SDR Code",
          names: ["sdrcode", "primarysdrcode", "sdrlcode", "sdr"] },
        { field: "crf9c_vdrlcode", type: "text", label: "VDRL Code",
          names: ["vdrlcode", "vdrcode", "vdrl"] },
        { field: "crf9c_tagnumber", type: "text", label: "Tag Number",
          names: ["tagnumber", "tag", "tagno"] },
        { field: "crf9c_forecastdate", type: "date", label: "Forecast Date",
          names: ["forecastdate", "forecast", "duedate", "planneddate", "scheduleddate"] },
        { field: "crf9c_ifcrequired", type: "bool", label: "IFC Required",
          names: ["ifcrequired", "ifc"] },
        { field: "crf9c_databookrequired", type: "bool", label: "Databook Required",
          names: ["databookrequired", "databook", "mrbrequired"] },
        { field: "crf9c_status", type: "status", label: "Status",
          names: ["status", "documentstatus"] }
    ];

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

    function norm(s) {
        return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    }

    /* ------------------------------------------------------------- the paste */

    /*  A real delimited parser rather than split("\t"). Excel quotes any cell
     *  containing the delimiter or a line break, and descriptions contain
     *  commas constantly - "Calculations, Actuator Sizing" split on a comma is
     *  two useless halves. */
    function parseDelimited(text, delim) {
        var rows = [], row = [], cell = "", i = 0, quoted = false, c;
        text = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");

        while (i < text.length) {
            c = text.charAt(i);
            if (quoted) {
                if (c === '"') {
                    if (text.charAt(i + 1) === '"') { cell += '"'; i += 2; continue; }
                    quoted = false; i++; continue;
                }
                cell += c; i++; continue;
            }
            if (c === '"' && cell === "") { quoted = true; i++; continue; }
            if (c === delim) { row.push(cell); cell = ""; i++; continue; }
            if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; continue; }
            cell += c; i++;
        }
        row.push(cell);
        rows.push(row);

        return rows.filter(function (r) {
            return r.some(function (v) { return String(v).trim() !== ""; });
        });
    }

    /* Excel copies as tab-separated. A comma file is the fallback, and the tab
     * has to win when both are present or a description with a comma in it
     * shifts every later column by one. */
    function splitPaste(text) {
        return parseDelimited(text, text.indexOf("\t") >= 0 ? "\t" : ",");
    }

    function mapHeader(cells) {
        var map = [], unknown = [];
        cells.forEach(function (raw, idx) {
            var n = norm(raw);
            if (!n) { map[idx] = null; return; }
            var hit = null;
            COLUMNS.forEach(function (c) {
                if (!hit && c.names.indexOf(n) >= 0) { hit = c; }
            });
            map[idx] = hit;
            if (!hit) { unknown.push(String(raw).trim()); }
        });
        return { map: map, unknown: unknown };
    }

    /* ------------------------------------------------------------ the values */

    function two(n) { return ("0" + n).slice(-2); }

    /*  DateOnly on this column, so a plain yyyy-mm-dd string is stored exactly
     *  as written. No toISOString anywhere - that is what moved dates back a
     *  day on 18 Sep. */
    function parseDate(raw) {
        var v = String(raw || "").trim();
        if (!v) { return null; }

        var iso = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (iso) { return iso[1] + "-" + two(+iso[2]) + "-" + two(+iso[3]); }

        var us = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
        if (us) {
            var y = +us[3];
            if (y < 100) { y += y < 70 ? 2000 : 1900; }
            return y + "-" + two(+us[1]) + "-" + two(+us[2]);
        }

        /* An Excel serial, which is what you get pasting values rather than
         * text. Day 1 is 1900-01-01 with the famous phantom leap day, which
         * the 1899-12-30 epoch absorbs. */
        if (/^\d{5}$/.test(v)) {
            var d = new Date(Date.UTC(1899, 11, 30) + (+v) * 86400000);
            return d.getUTCFullYear() + "-" + two(d.getUTCMonth() + 1) + "-" + two(d.getUTCDate());
        }

        return undefined;          /* undefined means "could not read it" */
    }

    function parseBool(raw) {
        var v = norm(raw);
        if (!v) { return null; }
        if (["y", "yes", "true", "1", "x", "req", "required"].indexOf(v) >= 0) { return true; }
        if (["n", "no", "false", "0", "na", "none", "notrequired"].indexOf(v) >= 0) { return false; }
        return undefined;
    }

    function parseStatus(raw) {
        var v = norm(raw);
        if (!v) { return null; }
        if (STATUS[v] !== undefined) { return STATUS[v]; }
        if (v === "open" || v === "notissued" || v === "new") { return STATUS.notsubmitted; }
        if (v === "issued") { return STATUS.submitted; }
        return undefined;
    }

    function buildRow(cells, map) {
        var rec = {}, bad = [];
        cells.forEach(function (raw, idx) {
            var col = map[idx];
            if (!col) { return; }
            var v = String(raw === undefined || raw === null ? "" : raw).trim();
            if (!v) { return; }

            if (col.type === "text") { rec[col.field] = v; return; }
            if (col.type === "date") {
                var d = parseDate(v);
                if (d === undefined) { bad.push(col.label + ' "' + v + '" is not a date'); }
                else if (d) { rec[col.field] = d; }
                return;
            }
            if (col.type === "bool") {
                var b = parseBool(v);
                if (b === undefined) { bad.push(col.label + ' "' + v + '" is not yes or no'); }
                else if (b !== null) { rec[col.field] = b; }
                return;
            }
            if (col.type === "status") {
                var s = parseStatus(v);
                if (s === undefined) { bad.push(col.label + ' "' + v + '" is not a known status'); }
                else if (s !== null) { rec[col.field] = s; }
            }
        });
        return { rec: rec, bad: bad };
    }

    /* ---------------------------------------------------------- the existing */

    /*  Every document number in the environment, one column, followed through
     *  paging. Two thousand short strings is a cheap way to be certain, and
     *  certainty is the point - a duplicate document number is the one mistake
     *  this import could make that is expensive to unpick later. */
    function readAllNumbers() {
        var seen = {};
        function page(url) {
            return get(url).then(function (r) {
                (r.value || []).forEach(function (d) {
                    seen[norm(d.crf9c_newcolumn)] = d.crf9c_newcolumn;
                });
                var next = r["@odata.nextLink"];
                if (!next) { return seen; }
                return page(next.slice(next.indexOf("/api/data/v9.2/") + 15));
            });
        }
        return page("crf9c_projectdocuments?$select=crf9c_newcolumn");
    }

    /* ------------------------------------------------------------- the panel */

    function knownColumnsNote() {
        return COLUMNS.map(function (c) {
            return c.label + (c.required ? " (required)" : "");
        }).join("  ·  ");
    }

    function askForPaste(job) {
        return new Promise(function (resolve) {
            var ta;
            APEXDialog.ask("Import a document list into " + job,
                function (body) {
                    body.appendChild(APEXDialog.note(
                        "Copy the rows out of the SDRL in Excel - including the header row - " +
                        "and paste them here. Every document is created against this job."));

                    ta = APEXDialog.el("textarea",
                        "width:100%;height:220px;font-family:Consolas,monospace;font-size:12px;" +
                        "padding:8px;border:1px solid #8a8886;border-radius:4px;box-sizing:border-box");
                    ta.placeholder =
                        "Document ID\tDescription\tCustomer Doc Number\tForecast Date\n" +
                        "1234-00-BOM-101\tBill of Material\tABC-0001\t2026-11-14";
                    body.appendChild(ta);

                    body.appendChild(APEXDialog.note(
                        "Columns it recognises, in any order: " + knownColumnsNote() +
                        ". Anything else in the paste is ignored. Status defaults to " +
                        "Not Submitted."));

                    setTimeout(function () { ta.focus(); }, 0);
                }, "Read it")
                .then(function (go) { resolve(go ? (ta ? ta.value : "") : null); });
        });
    }

    var TONE = {
        create:    "#fff",
        exists:    "#fff4ce",
        repeated:  "#fff4ce",
        noid:      "#fde7e9",
        bad:       "#fde7e9"
    };

    function preview(job, plan, unknownHeaders) {
        var creating = plan.filter(function (p) { return p.state === "create"; });

        return APEXDialog.ask("Import into " + job, function (body) {
            body.appendChild(APEXDialog.note(
                creating.length + " of " + plan.length + " row" +
                (plan.length === 1 ? "" : "s") + " will be created." +
                (creating.length === plan.length ? "" :
                 " The rest are listed below and will be skipped.")));

            if (unknownHeaders.length) {
                body.appendChild(APEXDialog.note(
                    "Ignored column" + (unknownHeaders.length === 1 ? "" : "s") + ": " +
                    unknownHeaders.join(", ") + "."));
            }

            var rows = [["#", "Document ID", "Description", "What happens"]];
            plan.forEach(function (p, i) {
                rows.push([
                    String(i + 1),
                    p.rec.crf9c_newcolumn || "(blank)",
                    (p.rec.crf9c_description || "").slice(0, 70),
                    p.why
                ]);
            });
            body.appendChild(APEXDialog.table(rows, function (i) { return TONE[plan[i].state]; }));
        }, creating.length ? ("Create " + creating.length + " document" +
                              (creating.length === 1 ? "" : "s")) : "Close");
    }

    /* ------------------------------------------------------------ the writing */

    function createAll(plan, jobId, progress) {
        var queue = plan.slice(), done = 0, failed = [];
        var total = queue.length;

        function lane() {
            var p = queue.shift();
            if (!p) { return Promise.resolve(); }
            var body = {};
            for (var k in p.rec) { if (p.rec.hasOwnProperty(k)) { body[k] = p.rec[k]; } }
            if (body.crf9c_status === undefined) { body.crf9c_status = NOT_SUBMITTED; }
            body["crf9c_Project@odata.bind"] = "/crf9c_jobs(" + jobId + ")";

            return post("crf9c_projectdocuments", body)
                .catch(function (e) {
                    failed.push({
                        id: p.rec.crf9c_newcolumn,
                        why: String(e.message || e).slice(0, 200)
                    });
                })
                .then(function () {
                    done++;
                    progress(done, total, "Creating " + done + " of " + total + "...");
                    return lane();
                });
        }

        var lanes = [];
        for (var i = 0; i < Math.min(LANES, total); i++) { lanes.push(lane()); }
        return Promise.all(lanes).then(function () { return failed; });
    }

    /* ---------------------------------------------------------------- the run */

    function stop(title, lines) {
        return APEXDialog.tell(title, function (b) {
            lines.forEach(function (t) { b.appendChild(APEXDialog.note(t)); });
        });
    }

    function run(primaryControl) {
        var fc = primaryControl;
        var jobId = fc.data.entity.getId().replace(/[{}]/g, "");
        var jobNo = "";
        var numAttr = fc.getAttribute && fc.getAttribute("crf9c_jobnumber");
        if (numAttr && numAttr.getValue()) { jobNo = numAttr.getValue(); }

        if (fc.data.entity.getIsDirty()) {
            return stop("Save first", [
                "This job has unsaved changes. Save it before importing, so the documents " +
                "attach to the job as it is saved."]);
        }

        return askForPaste(jobNo || "this job").then(function (text) {
            if (text === null) { return; }
            if (!String(text).trim()) {
                return stop("Nothing pasted", ["There was no text in the box."]);
            }

            var rows = splitPaste(text);
            if (rows.length < 2) {
                return stop("That looks like one row", [
                    "The first row has to be the header - the column names - and there has to " +
                    "be at least one document row under it.",
                    "Columns it recognises: " + knownColumnsNote() + "."]);
            }

            var head = mapHeader(rows[0]);
            var hasId = head.map.some(function (c) { return c && c.required; });
            if (!hasId) {
                return stop("No Document ID column", [
                    "The header row does not contain a column this recognises as the document " +
                    "number, so there is nothing safe to key on.",
                    "It reads: " + rows[0].join(" | "),
                    "Name that column one of: Document ID, Document Number, Doc No.",
                    "All the columns it knows: " + knownColumnsNote() + "."]);
            }

            var body = rows.slice(1);
            if (body.length > MAX_ROWS) {
                return stop("That is a lot of rows", [
                    body.length + " rows pasted, and this stops at " + MAX_ROWS +
                    " in one go so a stray paste cannot fill a job with rubbish.",
                    "Split it and run it twice - anything already created is skipped the " +
                    "second time."]);
            }

            var bar = APEXDialog.working("Checking", "Reading the documents already in Blue...");

            return readAllNumbers().then(function (existing) {
                bar.done();

                var inPaste = {};
                var plan = body.map(function (cells) {
                    var built = buildRow(cells, head.map);
                    var id = built.rec.crf9c_newcolumn;
                    var key = norm(id);
                    var p = { rec: built.rec };

                    if (!id) { p.state = "noid"; p.why = "no document number - skipped"; }
                    else if (built.bad.length) { p.state = "bad"; p.why = built.bad.join("; "); }
                    else if (existing[key]) { p.state = "exists"; p.why = "already in Blue - skipped"; }
                    else if (inPaste[key]) { p.state = "repeated"; p.why = "repeated in this paste - skipped"; }
                    else { p.state = "create"; p.why = "create"; inPaste[key] = true; }

                    return p;
                });

                return preview(jobNo || "this job", plan, head.unknown).then(function (go) {
                    var creating = plan.filter(function (p) { return p.state === "create"; });
                    if (!go || !creating.length) { return null; }
                    var work = APEXDialog.working("Importing", "Starting...");
                    return createAll(creating, jobId, work.step).then(function (failed) {
                        work.done();
                        return { made: creating.length - failed.length, failed: failed };
                    });
                });
            }).then(function (result) {
                if (!result) { return; }
                return APEXDialog.tell("Done", function (b) {
                    b.appendChild(APEXDialog.note(
                        result.made + " document" + (result.made === 1 ? "" : "s") +
                        " created on " + (jobNo || "this job") +
                        ", all Not Submitted unless the paste said otherwise. They are on the " +
                        "Master Document List."));
                    if (result.failed.length) {
                        b.appendChild(APEXDialog.note(
                            result.failed.length + " did not go through:"));
                        b.appendChild(APEXDialog.table(
                            [["Document ID", "Why"]].concat(result.failed.map(function (f) {
                                return [f.id, f.why];
                            }))));
                    }
                }).then(function () {
                    if (fc.data && fc.data.refresh) { fc.data.refresh(false); }
                });
            });
        }).catch(function (e) {
            APEXDialog.close();
            return stop("That did not work", [String((e && e.message) || e).slice(0, 600)]);
        });
    }

    /* Same reasoning as the attach command: the paste parser is the part that
     * can quietly mangle a hundred rows, so it is testable on its own. */
    return { run: run, _test: {
        splitPaste: splitPaste, mapHeader: mapHeader, buildRow: buildRow,
        parseDate: parseDate, parseBool: parseBool, parseStatus: parseStatus
    } };

})();
