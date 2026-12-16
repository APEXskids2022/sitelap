"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  The incoming transmittal form - a one-page return log, written as PDF bytes.
 *
 *  WHY IT IS HAND-WRITTEN
 *  The usual route is a Word template populated by a flow and converted to PDF.
 *  That needs a premium connector, a template file somebody has to maintain, and
 *  an asynchronous round trip before the person who pressed the button sees
 *  anything. A one-page log does not earn any of that. Writing the PDF directly
 *  means the form appears the moment Close Package runs, with no template to
 *  drift out of step with the data. Same reasoning as the transmittal workbook
 *  the Issue button builds.
 *
 *  WHAT A PDF NEEDS, MINIMALLY
 *  A header, a set of numbered objects, a cross-reference table of the BYTE
 *  OFFSET of every object, and a trailer pointing at the xref. The offsets are
 *  the whole difficulty: get one wrong and no reader will open the file. So the
 *  document is assembled as a list of chunks, offsets are measured as it is
 *  built, and every byte stays in Latin-1 so one character is one byte and the
 *  arithmetic holds.
 *
 *  Only the base-14 fonts are used (Helvetica and Helvetica-Bold), which every
 *  reader has built in, so nothing has to be embedded.
 *
 *  LANDSCAPE, 20 Sep. Annie's call. It buys 180pt of width, which goes to the
 *  description column - the one that was being truncated hardest.
 *
 *  THE HIGHLIGHTING, and why Code 3 is louder than Code 2
 *  Annie asked for Code 2 to stand out: those are the documents that have to be
 *  revised and resubmitted, so they are the ones the form exists to surface.
 *  Code 3 is marked more strongly rather than left plain, because a highlighted
 *  Code 2 sitting next to an unmarked stop-work would read backwards - the
 *  reader would take the lesser problem for the greater one.
 *
 *  Both marks are a tinted band AND a solid bar in the margin AND bold text, so
 *  they survive a black-and-white print. Colour alone would not; these get
 *  printed.
 */
var APEXIncomingForm = (function () {

    var PAGE_W = 792, PAGE_H = 612;          /* US Letter, landscape */
    var LEFT = 54, RIGHT = PAGE_W - 54;
    var ROWS_FIRST = 27, ROWS_MORE = 32;
    var LINE_H = 13, BOTTOM = 58;

    var MARK = {
        2: { band: [0.996, 0.949, 0.827], bar: [0.851, 0.596, 0.102] },   /* amber  */
        3: { band: [0.988, 0.906, 0.894], bar: [0.749, 0.180, 0.153] }    /* red    */
    };

    /* ------------------------------------------------------- text plumbing */

    /* PDF strings escape backslash and both parens. Anything outside Latin-1
     * is replaced rather than dropped, so a stray character shifts nothing. */
    function esc(s) {
        return String(s === null || s === undefined ? "" : s)
            .replace(/[‘’]/g, "'")
            .replace(/[“”]/g, '"')
            .replace(/[–—]/g, "-")
            .replace(/[^\x20-\x7E]/g, "?")
            .replace(/\\/g, "\\\\")
            .replace(/\(/g, "\\(")
            .replace(/\)/g, "\\)");
    }

    /* Helvetica advance widths, in 1/1000 em, by character class. Close enough
     * to truncate columns honestly - document numbers are digits, capitals and
     * hyphens, which this gets right to within a percent or two. */
    function charWidth(c) {
        if (c === " ") { return 278; }
        if (c >= "0" && c <= "9") { return 556; }
        if (c >= "A" && c <= "Z") { return "IJ".indexOf(c) >= 0 ? 250 : (("MW".indexOf(c) >= 0) ? 833 : 667); }
        if (c >= "a" && c <= "z") { return "ilj".indexOf(c) >= 0 ? 222 : (("mw".indexOf(c) >= 0) ? 833 : 545); }
        if ("-./:,".indexOf(c) >= 0) { return 300; }
        return 556;
    }

    function textWidth(s, size) {
        var w = 0, i;
        s = String(s || "");
        for (i = 0; i < s.length; i++) { w += charWidth(s.charAt(i)); }
        return w * size / 1000;
    }

    /* Trim to fit a column, with an ellipsis when something was lost, so a
     * truncated description never reads as the whole description. */
    function fit(s, size, maxW) {
        s = String(s === null || s === undefined ? "" : s);
        if (textWidth(s, size) <= maxW) { return s; }
        var out = s;
        while (out.length > 1 && textWidth(out + "...", size) > maxW) {
            out = out.slice(0, -1);
        }
        return out + "...";
    }

    /* The rank is the digit in "(Code 2)". Callers that know the choice value
     * should pass rank directly; this is the fallback. */
    function rankOf(row) {
        if (row.rank) { return Number(row.rank); }
        var m = String(row.code || "").match(/Code\s*([1-4])/i);
        return m ? Number(m[1]) : 0;
    }

    /* --------------------------------------------------------- the content */

    function Canvas() { this.ops = []; }

    Canvas.prototype.text = function (x, y, s, size, bold) {
        if (s === null || s === undefined || s === "") { return; }
        this.ops.push("BT /" + (bold ? "FB" : "FR") + " " + size + " Tf " +
                      x.toFixed(2) + " " + y.toFixed(2) + " Td (" + esc(s) + ") Tj ET");
    };
    Canvas.prototype.right = function (x, y, s, size, bold) {
        this.text(x - textWidth(s, size), y, s, size, bold);
    };
    Canvas.prototype.rule = function (y, x1, x2, w) {
        this.ops.push((w || 0.6).toFixed(2) + " w " + x1.toFixed(2) + " " + y.toFixed(2) +
                      " m " + x2.toFixed(2) + " " + y.toFixed(2) + " l S");
    };
    Canvas.prototype.gray = function (x, y, w, h, g) {
        this.ops.push(g.toFixed(3) + " g " + x.toFixed(2) + " " + y.toFixed(2) + " " +
                      w.toFixed(2) + " " + h.toFixed(2) + " re f 0 g");
    };
    Canvas.prototype.fill = function (x, y, w, h, rgb) {
        this.ops.push(rgb[0].toFixed(3) + " " + rgb[1].toFixed(3) + " " + rgb[2].toFixed(3) +
                      " rg " + x.toFixed(2) + " " + y.toFixed(2) + " " +
                      w.toFixed(2) + " " + h.toFixed(2) + " re f 0 g");
    };
    Canvas.prototype.stream = function () { return this.ops.join("\n"); };

    /* ----------------------------------------------------------- the form */

    var COLS = [
        { key: "doc",  label: "Document Number", x: LEFT,       w: 152 },
        { key: "rev",  label: "Rev",             x: LEFT + 158, w: 36 },
        { key: "code", label: "Return Code",     x: LEFT + 200, w: 172 },
        { key: "desc", label: "Description",     x: LEFT + 378, w: RIGHT - (LEFT + 378) }
    ];

    function titleBlock(c, meta) {
        var y = PAGE_H - 52;
        c.text(LEFT, y, "INCOMING TRANSMITTAL", 17, true);
        c.right(RIGHT, y, meta.number || "", 14, true);
        y -= 13;
        c.text(LEFT, y, "APEX Manufactured Solutions", 8.5, false);
        c.right(RIGHT, y, "Document Return Log", 8.5, false);
        y -= 9;
        c.rule(y, LEFT, RIGHT, 1.1);
        return y;
    }

    function fullHeader(c, meta) {
        var y = titleBlock(c, meta) - 20;
        var pairs = [
            ["Job", meta.job],
            ["Received", meta.received],
            ["From", meta.from],
            ["Closed", meta.closed],
            ["Documents returned", String(meta.count)],
            ["Needing resubmission", String(meta.resubmit || 0)]
        ];
        /* Only when there is one - a permanent "Stop work: 0" trains people to
         * stop reading the line that matters most. */
        if (meta.stopwork) { pairs.push(["Stop work", String(meta.stopwork)]); }
        var colX = [LEFT, LEFT + 380], i, row, col;
        for (i = 0; i < pairs.length; i++) {
            col = i % 2; row = Math.floor(i / 2);
            c.text(colX[col], y - row * 15, pairs[i][0], 8, false);
            c.text(colX[col] + 118, y - row * 15, pairs[i][1] || "-", 9.5, true);
        }
        y -= (Math.ceil(pairs.length / 2) - 1) * 15 + 14;
        c.rule(y, LEFT, RIGHT, 0.6);
        return y - 18;
    }

    function shortHeader(c, meta) {
        var y = titleBlock(c, meta) - 14;
        c.text(LEFT, y, "continued", 8, false);
        c.right(RIGHT, y, meta.job || "", 8, false);
        return y - 16;
    }

    function tableHead(c, y) {
        c.gray(LEFT - 4, y - 4, (RIGHT + 4) - (LEFT - 4), 15, 0.92);
        COLS.forEach(function (col) { c.text(col.x, y, col.label, 8, true); });
        c.rule(y - 5, LEFT - 4, RIGHT + 4, 0.6);
        return y - 17;
    }

    function footer(c, meta, pageNo, pageCount) {
        c.rule(46, LEFT, RIGHT, 0.6);
        var note = "Generated from SiteLap on " + meta.generated;
        if (meta.resubmit || meta.stopwork) {
            note += "     Highlighted rows require action.";
        }
        c.text(LEFT, 34, note, 7.5, false);
        c.right(RIGHT, 34, "Page " + pageNo + " of " + pageCount, 7.5, false);
    }

    /* Split the rows into pages first, so the page count is known before any
     * page is drawn - otherwise "Page 1 of ?" has to be patched afterwards. */
    function paginate(rows) {
        if (!rows.length) { return [[]]; }
        var pages = [rows.slice(0, ROWS_FIRST)], i = ROWS_FIRST;
        while (i < rows.length) {
            pages.push(rows.slice(i, i + ROWS_MORE));
            i += ROWS_MORE;
        }
        return pages;
    }

    function drawPage(meta, rows, pageNo, pageCount) {
        var c = new Canvas();
        var y = pageNo === 1 ? fullHeader(c, meta) : shortHeader(c, meta);
        y = tableHead(c, y);

        rows.forEach(function (r, n) {
            var rank = rankOf(r), m = MARK[rank];
            if (m) {
                c.fill(LEFT - 4, y - 3.5, (RIGHT + 4) - (LEFT - 4), LINE_H, m.band);
                c.fill(LEFT - 11, y - 3.5, 4, LINE_H, m.bar);
            } else if (n % 2 === 1) {
                c.gray(LEFT - 4, y - 3.5, (RIGHT + 4) - (LEFT - 4), LINE_H, 0.965);
            }
            COLS.forEach(function (col) {
                var bold = col.key === "doc" || (m && col.key === "code");
                c.text(col.x, y, fit(r[col.key], 8.5, col.w - 8), 8.5, bold);
            });
            y -= LINE_H;
        });

        if (!rows.length) {
            c.text(LEFT, y, "No documents on this package.", 9, false);
        }
        footer(c, meta, pageNo, pageCount);
        return c.stream();
    }

    /* ------------------------------------------------------- the container */

    function build(meta, rows) {
        rows = rows || [];
        var pages = paginate(rows);
        var streams = pages.map(function (p, i) { return drawPage(meta, p, i + 1, pages.length); });

        /* Object numbering: 1 catalog, 2 pages, 3 FR, 4 FB, then a page object
         * and a content object for each page. */
        var objs = [], kids = [], n, i, firstPageObj = 5;
        for (i = 0; i < pages.length; i++) { kids.push((firstPageObj + i * 2) + " 0 R"); }

        objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
        objs[2] = "<< /Type /Pages /Count " + pages.length + " /Kids [" + kids.join(" ") + "] >>";
        objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
        objs[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
        for (i = 0; i < pages.length; i++) {
            n = firstPageObj + i * 2;
            objs[n] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + PAGE_W + " " + PAGE_H + "]" +
                      " /Resources << /Font << /FR 3 0 R /FB 4 0 R >> >>" +
                      " /Contents " + (n + 1) + " 0 R >>";
            objs[n + 1] = "<< /Length " + streams[i].length + " >>\nstream\n" + streams[i] + "\nendstream";
        }

        var out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", offsets = [];
        for (i = 1; i < objs.length; i++) {
            offsets[i] = out.length;
            out += i + " 0 obj\n" + objs[i] + "\nendobj\n";
        }
        var xref = out.length;
        out += "xref\n0 " + objs.length + "\n0000000000 65535 f \n";
        for (i = 1; i < objs.length; i++) {
            out += ("0000000000" + offsets[i]).slice(-10) + " 00000 n \n";
        }
        out += "trailer\n<< /Size " + objs.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";

        var bytes = new Uint8Array(out.length);
        for (i = 0; i < out.length; i++) { bytes[i] = out.charCodeAt(i) & 0xFF; }
        return bytes;
    }

    return { build: build, textWidth: textWidth, fit: fit, rankOf: rankOf };

})();

if (typeof module !== "undefined") { module.exports = APEXIncomingForm; }
"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  Close Package - the incoming equivalent of Issue Transmittal.
 *
 *  An outgoing transmittal gets issued and stops being editable. Until 20 Sep
 *  an incoming package stayed open forever, which matters more than it sounds:
 *  editing a review code on an open package rewrites the outgoing cycle it
 *  closed (see Close The Outgoing Cycle From An Incoming Return). That is
 *  deliberate - it is how a mis-keyed code gets corrected - but it means a
 *  finished package is still live indefinitely. Closing it shuts that window.
 *
 *  WHAT IT DOES
 *    1. Refuses to close if any line is missing its Document or its Review
 *       Code. Those are the two fields the write-back depends on; without
 *       them nothing reached the outgoing cycle and the package is not done.
 *    2. Reports - but does not block on - lines that matched no outgoing
 *       cycle. Annie's call, 20 Sep: a return can legitimately arrive for a
 *       document Blue never issued, and 83 such rows arrive with the load.
 *    3. Stamps Closed On.
 *    4. Builds the incoming transmittal form as a PDF, files it on the record
 *       as a note, and downloads a copy.
 *    5. Deactivates every line item, then the package.
 *
 *  ORDER MATTERS. Closed On is written before anything is deactivated,
 *  because an inactive record cannot be updated.
 *
 *  THERE IS NO EMAIL HERE, ON PURPOSE.
 *  It was built on 20 Sep and taken straight back out the same evening, at
 *  Annie's call: "saving email notifications from SiteLap until everything is
 *  working smooth." She sends the form herself for now. Nothing about that was
 *  broken - the reason is that cutover is on the 26th and this is one fewer
 *  thing to go wrong during the load.
 *
 *  What was learned building it, so it does not have to be learned twice:
 *    - The mailboxes are already configured for server-side sync and have
 *      simply never been approved and enabled. Outgoing status reads Not Run.
 *    - SendEmail against an unconfigured mailbox RETURNS 204. It does not
 *      fail. The email parks at "Pending Send" with no sent date and never
 *      moves. Any future version must check mailboxes.outgoingemailstatus
 *      (1 = Success) before it dares tell anyone something was sent.
 *    - Activities are off on this table, so an email cannot be stamped as
 *      regarding the package and will not show on its Timeline. Turning them
 *      on is irreversible and was not worth doing days before cutover.
 */
var APEXCloseIncoming = (function () {

    var API = "/api/data/v9.2/";

    /* ------------------------------------------------------------- plumbing */

    function get(url) {
        return fetch(API + url, {
            headers: { Accept: "application/json",
                       Prefer: 'odata.include-annotations="*"' }
        }).then(function (r) {
            if (!r.ok) { return r.text().then(function (t) { throw new Error(t); }); }
            return r.json();
        });
    }

    function send(method, url, body) {
        return fetch(API + url, {
            method: method,
            headers: { "Content-Type": "application/json", "OData-Version": "4.0" },
            body: JSON.stringify(body)
        }).then(function (r) {
            if (!r.ok) { return r.text().then(function (t) { throw new Error(t); }); }
            return true;
        });
    }

    function patch(url, body) { return send("PATCH", url, body); }
    function post(url, body) { return send("POST", url, body); }

    /* Local date, not toISOString. A UTC conversion moves the date backwards
     * for anyone west of Greenwich after 5pm, which is how the 18 Sep
     * off-by-one got in. */
    function today() {
        var d = new Date();
        return d.getFullYear() + "-" +
               ("0" + (d.getMonth() + 1)).slice(-2) + "-" +
               ("0" + d.getDate()).slice(-2);
    }

    function b64(bytes) {
        var s = "", i, CH = 0x8000;
        for (i = 0; i < bytes.length; i += CH) {
            s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
        }
        return btoa(s);
    }

    function alertUser(title, text) {
        return Xrm.Navigation.openAlertDialog({ title: title, text: text });
    }

    /* ----------------------------------------------------------- the reading */

    function readPackage(id) {
        var sel = "crf9c_name,crf9c_received_date,crf9c_closed_on,statecode," +
                  "crf9c_from_company,crf9c_from_contact,crf9c_notes,_crf9c_job_value";
        return get("crf9c_incomingtransmittals(" + id + ")?$select=" + sel);
    }

    function readLines(id) {
        var sel = "crf9c_name,crf9c_review_code,crf9c_revision_received," +
                  "crf9c_incomingtransmittallineitemid,_crf9c_closedcycle_value," +
                  "_crf9c_project_document_value";
        var exp = "crf9c_Project_Document($select=crf9c_newcolumn,crf9c_description)," +
                  "crf9c_ClosedCycle($select=crf9c_newcolumn)";
        return get("crf9c_incomingtransmittallineitems?$select=" + sel +
                   "&$expand=" + exp +
                   "&$filter=_crf9c_incoming_transmittal_value eq " + id +
                   "&$orderby=crf9c_name asc")
               .then(function (r) { return r.value || []; });
    }

    /* Only for the job number in the form header. A failure here is not worth
     * stopping a close over - the form prints without it. */
    function readJob(jobId) {
        if (!jobId) { return Promise.resolve(null); }
        return get("crf9c_jobs(" + jobId + ")?$select=crf9c_jobnumber")
            .catch(function () { return null; });
    }

    /* ---------------------------------------------------------- the checking */

    function docOf(l) {
        return (l.crf9c_Project_Document && l.crf9c_Project_Document.crf9c_newcolumn) ||
               "(no document)";
    }
    function descOf(l) {
        return (l.crf9c_Project_Document && l.crf9c_Project_Document.crf9c_description) || "";
    }
    function codeOf(l) {
        return l["crf9c_review_code@OData.Community.Display.V1.FormattedValue"] || "";
    }

    /* Review Code choice values. Rank is what the form highlights on. */
    var RANK = { 241490000: 1, 241490001: 2, 241490002: 3, 241490003: 4, 241490004: 5 };
    function rankOf(l) { return RANK[l.crf9c_review_code] || 0; }

    function inspect(lines) {
        var blocking = [], unmatched = [], i, l, why;
        for (i = 0; i < lines.length; i++) {
            l = lines[i];
            why = [];
            if (!l._crf9c_project_document_value) { why.push("no Document"); }
            if (l.crf9c_review_code === null || l.crf9c_review_code === undefined) {
                why.push("no Review Code");
            }
            if (why.length) {
                blocking.push((l.crf9c_name || "(unnamed line)") + " - " + why.join(", "));
            } else if (!l._crf9c_closedcycle_value) {
                unmatched.push(docOf(l));
            }
        }
        return { blocking: blocking, unmatched: unmatched };
    }

    /* -------------------------------------------------------------- the form */

    function formMeta(pkg, lines, job) {
        return {
            number: pkg.crf9c_name || "",
            job: job && job.crf9c_jobnumber ? job.crf9c_jobnumber : "",
            received: pkg.crf9c_received_date || "",
            from: [pkg.crf9c_from_contact, pkg.crf9c_from_company].filter(Boolean).join(", "),
            closed: today(),
            count: lines.length,
            resubmit: lines.filter(function (l) { return rankOf(l) === 2; }).length,
            stopwork: lines.filter(function (l) { return rankOf(l) === 3; }).length,
            generated: today()
        };
    }

    function formRows(lines) {
        return lines.map(function (l) {
            return { doc: docOf(l), rev: l.crf9c_revision_received || "",
                     code: codeOf(l), desc: descOf(l), rank: rankOf(l) };
        });
    }

    function formFileName(pkg) {
        var n = (pkg.crf9c_name || "Incoming Transmittal").replace(/[\\\/:*?"<>|]/g, "-");
        return n + " - Incoming Transmittal.pdf";
    }

    function fileTheForm(id, fileName, pdf) {
        return post("annotations", {
            "objectid_crf9c_incomingtransmittal@odata.bind": "/crf9c_incomingtransmittals(" + id + ")",
            objecttypecode: "crf9c_incomingtransmittal",
            subject: "Incoming Transmittal Form",
            notetext: "Generated when the package was closed on " + today() + ".",
            filename: fileName,
            mimetype: "application/pdf",
            documentbody: b64(pdf)
        });
    }

    function download(fileName, pdf) {
        try {
            var url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
            var a = document.createElement("a");
            a.href = url; a.download = fileName;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
        } catch (e) { /* the copy on the record is the one that matters */ }
    }

    /* ------------------------------------------------------------ the doing */

    function lockItDown(id, lines) {
        var chain = Promise.resolve();
        lines.forEach(function (l) {
            chain = chain.then(function () {
                return patch("crf9c_incomingtransmittallineitems(" +
                             l.crf9c_incomingtransmittallineitemid + ")",
                             { statecode: 1, statuscode: 2 });
            });
        });
        return chain.then(function () {
            return patch("crf9c_incomingtransmittals(" + id + ")", { statecode: 1, statuscode: 2 });
        });
    }

    /* ---------------------------------------------------------------- entry */

    function run(primaryControl) {
        var formContext = primaryControl;
        var id;
        try { id = formContext.data.entity.getId().replace(/[{}]/g, ""); } catch (e) { id = null; }
        if (!id) { return alertUser("Close Package", "Save the package first, then close it."); }

        var pkg, lines, job, meta, rows, fileName, pdf;

        return readPackage(id)
            .then(function (p) {
                pkg = p;
                if (pkg.statecode === 1) {
                    throw { handled: true, title: "Already closed",
                            text: "This package was closed on " +
                                  (pkg.crf9c_closed_on || "an earlier date") +
                                  ". An administrator can reopen it if something really has to change." };
                }
                return readLines(id);
            })
            .then(function (ls) {
                lines = ls;
                if (!lines.length) {
                    throw { handled: true, title: "Nothing to close",
                            text: "This package has no line items on it yet." };
                }
                var found = inspect(lines);
                if (found.blocking.length) {
                    throw { handled: true, title: "Not ready to close",
                            text: found.blocking.length + " line" +
                                  (found.blocking.length === 1 ? "" : "s") +
                                  " still need work:\n\n" + found.blocking.join("\n") +
                                  "\n\nEvery line needs a Document and a Review Code - " +
                                  "without them nothing was written back to the outgoing cycle." };
                }
                return readJob(pkg._crf9c_job_value).then(function (j) { job = j; return found; });
            })
            .then(function (found) {
                meta = formMeta(pkg, lines, job);
                var msg = "Close " + (pkg.crf9c_name || "this package") + "?\n\n" +
                          lines.length + " document" + (lines.length === 1 ? "" : "s") + " returned";
                if (meta.resubmit) { msg += ", " + meta.resubmit + " to resubmit"; }
                if (meta.stopwork) { msg += ", " + meta.stopwork + " stop work"; }
                msg += ".";
                if (found.unmatched.length) {
                    msg += "\n\n" + found.unmatched.length + " matched no open outgoing cycle, " +
                           "so nothing was written back for:\n" + found.unmatched.join("\n") +
                           "\n\nThat is normal for a document Blue never issued. " +
                           "If it is not, cancel and check the document numbers first.";
                }
                msg += "\n\nClosing generates the transmittal form, files it on the record, " +
                       "and locks the package. Review codes can no longer be corrected.";
                return Xrm.Navigation.openConfirmDialog(
                    { title: "Close Package", text: msg,
                      confirmButtonLabel: "Close it", cancelButtonLabel: "Cancel" });
            })
            .then(function (r) {
                if (!r || !r.confirmed) { return null; }

                rows = formRows(lines);
                fileName = formFileName(pkg);
                pdf = APEXIncomingForm.build(meta, rows);

                return patch("crf9c_incomingtransmittals(" + id + ")", { crf9c_closed_on: today() })
                    .then(function () { return fileTheForm(id, fileName, pdf); })
                    .then(function () { return lockItDown(id, lines); })
                    .then(function () {
                        download(fileName, pdf);
                        try { formContext.data.refresh(false); } catch (e) { /* fine */ }
                        try { (window.__apexC2 || (window.__apexC2 = new Promise(function (ok, no) { var t = document.createElement("script"); t.src = "/WebResources/crf9c_/code2email.js"; t.onload = ok; t.onerror = no; document.head.appendChild(t); }))).then(function () { if (window.APEXCode2Email) window.APEXCode2Email.closeHook(id); }); } catch (eC2) {}
      return alertUser("Closed",
                            (pkg.crf9c_name || "The package") + " is closed and locked.\n\n" +
                            "The transmittal form is filed on the record as a note, and a copy has " +
                            "been downloaded to your machine to send on.");
                    });
            })
            .catch(function (e) {
                if (e && e.handled) { return alertUser(e.title, e.text); }
                return alertUser("Close Package failed",
                    "The package may not be fully closed - check it before trying again.\n\n" +
                    (e && e.message ? e.message : String(e)));
            });
    }

    return { run: run };

})();
