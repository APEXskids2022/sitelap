"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  Outgoing Transmittal form: "Issue Transmittal".
 *
 *  Produces ONE workbook the outputs are built from, attaches it to the
 *  transmittal's Timeline, and downloads it:
 *
 *    <number> - Transmittal.xlsx
 *        Line Items        for the transmittal workbook; filter by SDR Code
 *                          and print
 *        Cover Sheet       Word mail-merge source
 *        Revision History  read off while filling the Issue Record by hand
 *
 *  It was three CSVs until 20 Sep 2026. Two reasons it is one workbook now:
 *  opening three files to prepare one transmittal is three times the handling,
 *  and Excel was silently destroying the data. A CSV carries no types, so
 *  Excel guesses - and it guesses that a customer revision of "01" is the
 *  number 1, drops the zero, and warns about it after the fact. Every cell
 *  here is written as an explicit inline string, so nothing is reinterpreted:
 *  "01" stays "01".
 *
 *  Why a form command and not a cloud flow: a flow would need the HTTP or
 *  premium connectors to shape a file, and the Dataverse trigger fires per
 *  selected row. This runs once, needs no connector, and the files land
 *  before the dialog closes.
 *
 *  Revision history is every line item ever raised against each document, not
 *  just this transmittal's - that is what the Issue Record wants.
 *
 *  Issuing also closes the loop on the record itself:
 *    - a document that is still out (an earlier line item says Submitted with
 *      no Incoming Date) BLOCKS the issue until the return is logged
 *    - a document already issued at the same APEX revision BLOCKS the issue,
 *      unless that earlier cycle was Voided
 *    - on success each line item goes to Doc Status Submitted, each document
 *      to Status Submitted, and its Submitted Date is filled if it was empty
 *
 *  Since 4 Oct 2026 Issue also generates the Transmittal Form PDF - the same
 *  form the Email Transmittal button attaches (formPdf in
 *  crf9c_/transmittalemail.js is reused, so there is one layout, not two). It is
 *  attached to the Timeline as "<Aconex #> - <number> - Transmittal Form.pdf"
 *  and downloaded. Re-issuing replaces it rather than stacking copies. If the
 *  form cannot be built, the issue still completes and the dialog says why.
 *
 *  Command bar registration (Outgoing Transmittal, Main form):
 *      Action    : JavaScript
 *      Library   : crf9c_/issuetransmittal.js
 *      Function  : APEX.Issue.run
 *      Parameter : PrimaryControl
 */
var APEX = window.APEX || (window.APEX = {});

APEX.Issue = (function () {

    var API = "/api/data/v9.2/";

    /* ------------------------------------------------------------- plumbing */
    function req(method, path, body) {
        var opts = {
            method: method,
            headers: {
                "Accept": "application/json",
                "Content-Type": "application/json; charset=utf-8",
                "OData-MaxVersion": "4.0",
                "OData-Version": "4.0",
                "Prefer": 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"'
            },
            credentials: "same-origin"
        };
        if (body) { opts.body = JSON.stringify(body); }
        return fetch(API + path, opts).then(function (res) {
            if (!res.ok) {
                return res.text().then(function (t) {
                    var m = t;
                    try { m = JSON.parse(t).error.message; } catch (e) { /* raw */ }
                    throw new Error(m);
                });
            }
            return res.status === 204 ? {} : res.json();
        });
    }

    /* ----------------------------------------------------------- the workbook
     *
     * A minimal .xlsx, written by hand. No spreadsheet library, on purpose: a
     * model-driven web resource cannot pull one off a CDN, and what this has to
     * produce is the simplest workbook there is - three sheets of text, no
     * formulas, no formatting, no shared string table.
     *
     * Every cell is written t="inlineStr". That is the entire point of moving
     * off CSV: a typed cell is what stops Excel deciding "01" is the number 1. */

    function esc(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
                        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function colRef(i) {
        var s = "", n = i + 1;
        while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; }
        return s;
    }

    function sheetXml(rows) {
        var out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
                   '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
                   '<sheetData>'];
        rows.forEach(function (row, r) {
            out.push('<row r="' + (r + 1) + '">');
            (row || []).forEach(function (v, c) {
                if (v === null || v === undefined || v === "") { return; }
                out.push('<c r="' + colRef(c) + (r + 1) + '" t="inlineStr"><is>' +
                         '<t xml:space="preserve">' + esc(v) + '</t></is></c>');
            });
            out.push('</row>');
        });
        out.push('</sheetData></worksheet>');
        return out.join("");
    }

    var CRC_TABLE = (function () {
        var t = new Uint32Array(256), n, k, c;
        for (n = 0; n < 256; n++) {
            c = n;
            for (k = 0; k < 8; k++) { c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); }
            t[n] = c >>> 0;
        }
        return t;
    })();

    function crc32(bytes) {
        var c = 0xFFFFFFFF;
        for (var i = 0; i < bytes.length; i++) { c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); }
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    function utf8(str) {
        var s = unescape(encodeURIComponent(str)), a = new Uint8Array(s.length);
        for (var i = 0; i < s.length; i++) { a[i] = s.charCodeAt(i); }
        return a;
    }

    /* Store-only zip - no compression. These files are small, and it keeps this
     * to arithmetic instead of a deflate implementation. */
    function zip(entries) {
        var parts = [], central = [], offset = 0;
        function u16(n) { return [n & 0xFF, (n >>> 8) & 0xFF]; }
        function u32(n) { return [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF]; }

        entries.forEach(function (e) {
            var name = utf8(e.name), data = utf8(e.data), sum = crc32(data);
            var local = new Uint8Array([].concat(
                [0x50, 0x4B, 0x03, 0x04], u16(20), u16(0), u16(0), u16(0), u16(0),
                u32(sum), u32(data.length), u32(data.length), u16(name.length), u16(0)));
            parts.push(local, name, data);
            central.push({ name: name, crc: sum, size: data.length, offset: offset });
            offset += local.length + name.length + data.length;
        });

        var dir = [];
        central.forEach(function (e) {
            dir = dir.concat(
                [0x50, 0x4B, 0x01, 0x02], u16(20), u16(20), u16(0), u16(0), u16(0), u16(0),
                u32(e.crc), u32(e.size), u32(e.size), u16(e.name.length),
                u16(0), u16(0), u16(0), u16(0), u32(0), u32(e.offset),
                Array.prototype.slice.call(e.name));
        });
        var dirBytes = new Uint8Array(dir);
        var end = new Uint8Array([].concat(
            [0x50, 0x4B, 0x05, 0x06], u16(0), u16(0), u16(central.length), u16(central.length),
            u32(dirBytes.length), u32(offset), u16(0)));
        parts.push(dirBytes, end);

        var total = parts.reduce(function (n, p) { return n + p.length; }, 0);
        var all = new Uint8Array(total), at = 0;
        parts.forEach(function (p) { all.set(p, at); at += p.length; });
        return all;
    }

    function workbook(sheets) {
        var NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
        var XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
        var types = [XML,
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
            '<Default Extension="xml" ContentType="application/xml"/>',
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'];
        var tabs = [], rels = [], entries = [];

        sheets.forEach(function (s, i) {
            var n = i + 1;
            types.push('<Override PartName="/xl/worksheets/sheet' + n + '.xml" ' +
                       'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
            tabs.push('<sheet name="' + esc(s.name) + '" sheetId="' + n + '" r:id="rId' + n + '"/>');
            rels.push('<Relationship Id="rId' + n + '" Type="' + NS + '/worksheet" ' +
                      'Target="worksheets/sheet' + n + '.xml"/>');
            entries.push({ name: "xl/worksheets/sheet" + n + ".xml", data: sheetXml(s.rows) });
        });
        types.push('</Types>');

        entries.unshift(
            { name: "[Content_Types].xml", data: types.join("") },
            { name: "_rels/.rels", data: XML +
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                '<Relationship Id="rId1" Type="' + NS + '/officeDocument" Target="xl/workbook.xml"/>' +
                '</Relationships>' },
            { name: "xl/workbook.xml", data: XML +
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + NS + '">' +
                '<sheets>' + tabs.join("") + '</sheets></workbook>' },
            { name: "xl/_rels/workbook.xml.rels", data: XML +
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                rels.join("") + '</Relationships>' }
        );
        return zip(entries);
    }

    function bytesToB64(bytes) {
        var s = "";
        for (var i = 0; i < bytes.length; i += 0x8000) {
            s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(s);
    }

    var XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    function download(name, bytes) {
        var url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
        var a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    function attach(transmittalId, name, bytes) {
        return req("POST", "annotations", {
            "objectid_crf9c_transmittal@odata.bind": "/crf9c_transmittals(" + transmittalId + ")",
            subject: name,
            filename: name,
            mimetype: XLSX_MIME,
            documentbody: bytesToB64(bytes),
            isdocument: true
        });
    }

    /* --------------------------------------------------------------- shaping */
    function dmy(iso) {
        if (!iso) { return ""; }
        var M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                 "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        var d = new Date(iso);
        if (isNaN(d)) { return ""; }
        var day = ("0" + d.getUTCDate()).slice(-2);
        return day + "-" + M[d.getUTCMonth()] + "-" + String(d.getUTCFullYear()).slice(-2);
    }

    /* The cover sheet's Sequence is read straight off the document's Customer
     * Reference. It is NOT derived from the customer document number.
     *
     * Deriving it was tried and deliberately abandoned on 20 Sep 2026. The
     * derivation had to know that a BP/Worley number embeds the SDR code and
     * that the sequence follows it - which bakes one customer's numbering
     * scheme into SiteLap, and still failed whenever a document carried more
     * than one VDRL code (491 of them do) or belonged to a customer who
     * numbers differently (most of them).
     *
     * Customer Reference is a plain field somebody fills in. It covers the
     * one-off cover-page requirements no scheme predicts, and it is right by
     * construction rather than by inference. The trade is that it has to be
     * correct in the data - which is what the Check column below is for. */
    function sequenceOf(d) {
        return d.crf9c_customerreferencenumber || "";
    }

    function doc(li) { return li.crf9c_ProjectDocument || {}; }

    function purpose(li) {
        return li["crf9c_issuepurpose@OData.Community.Display.V1.FormattedValue"] || "";
    }

    /* ------------------------------------------------------------- stamping
     *
     * Issuing is the moment a document goes out, so it is where the record is
     * marked. Three writes, all idempotent - running Issue twice changes
     * nothing the second time:
     *
     *   line item   Doc Status      -> Submitted, only if it was BLANK
     *   document    Status          -> Submitted, only if it was Not Submitted
     *   document    Submitted Date  -> this transmittal's Transmit Date, only
     *                                  if it was empty, so it stays the FIRST
     *                                  issue date - which is what the Access
     *                                  data holds
     *
     * Every one of these columns is DateOnly, so the date string is copied
     * across as-is. No timezone conversion, no drift.
     */
    var SUBMITTED_LI = 241490003;   // line item Doc Status
    var NOT_SUBMITTED = 241490001;  // document Status
    var SUBMITTED_DOC = 241490002;

    function stamp(mine, transmitDate) {
        var chain = Promise.resolve();
        var counts = { lineItems: 0, statuses: 0, firstIssues: 0 };
        var seen = {};

        mine.forEach(function (li) {
            // Only ever fill a BLANK Doc Status. A row that already reads
            // Returned, Rejected or Voided has moved past this issue, and
            // rewriting it to Submitted would erase the return.
            if (li.crf9c_docstatus === null || li.crf9c_docstatus === undefined) {
                chain = chain.then(function () {
                    return req("PATCH", "crf9c_transmittallineitems(" +
                               li.crf9c_transmittallineitemid + ")",
                               { crf9c_docstatus: SUBMITTED_LI })
                        .then(function () { counts.lineItems += 1; });
                });
            }

            var docId = li._crf9c_projectdocument_value;
            var d = li.crf9c_ProjectDocument || {};
            if (!docId || seen[docId.toLowerCase()]) { return; }
            seen[docId.toLowerCase()] = true;

            var patch = {};
            if (d.crf9c_status === NOT_SUBMITTED || d.crf9c_status === null ||
                d.crf9c_status === undefined) {
                patch.crf9c_status = SUBMITTED_DOC;
            }
            if (!d.crf9c_submitteddate && transmitDate) {
                patch.crf9c_submitteddate = String(transmitDate).slice(0, 10);
            }
            if (!Object.keys(patch).length) { return; }

            chain = chain.then(function () {
                return req("PATCH", "crf9c_projectdocuments(" + docId + ")", patch)
                    .then(function () {
                        if (patch.crf9c_status) { counts.statuses += 1; }
                        if (patch.crf9c_submitteddate) { counts.firstIssues += 1; }
                    });
            });
        });

        return chain.then(function () { return counts; });
    }

    /* ------------------------------------------------------- transmittal form
     *
     * Reuses the Email Transmittal library rather than drawing a second form, so
     * the PDF Annie uploads and the PDF the email carries are the same file. */
    function emailLib() {
        if (window.APEXTransmittalEmail) { return Promise.resolve(window.APEXTransmittalEmail); }
        var base = (function () {
            try { return Xrm.Utility.getGlobalContext().getClientUrl(); } catch (e) { return location.origin; }
        })();
        return fetch(base + "/WebResources/crf9c_/transmittalemail.js", { credentials: "same-origin" })
            .then(function (r) {
                if (!r.ok) { throw new Error("could not load crf9c_/transmittalemail.js (" + r.status + ")"); }
                return r.text();
            })
            .then(function (t) {
                (0, eval)(t + "\n;window.APEXTransmittalEmail = APEXTransmittalEmail;");
                if (!window.APEXTransmittalEmail || !window.APEXTransmittalEmail.formPdf) {
                    throw new Error("the transmittal form builder did not load");
                }
                return window.APEXTransmittalEmail;
            });
    }

    function downloadB64(name, b64, mime) {
        var bin = atob(b64), a = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) { a[i] = bin.charCodeAt(i); }
        var url = URL.createObjectURL(new Blob([a], { type: mime }));
        var link = document.createElement("a");
        link.href = url; link.download = name;
        document.body.appendChild(link); link.click(); document.body.removeChild(link);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    function transmittalForm(id) {
        var E, d, pdf, name;
        return emailLib()
            .then(function (lib) { E = lib; return E.gather(id.toLowerCase()); })
            .then(function (data) { d = data; return E.formPdf(d); })
            .then(function (p) {
                pdf = p;
                var acx = String(d.t.crf9c_aconex_mail_number || "").trim();
                name = (acx ? acx + " - " : "") + (d.t.crf9c_newcolumn || "") + " - Transmittal Form.pdf";
                // replace, don't stack: drop any form filed by an earlier issue
                return req("GET", "annotations?$select=annotationid,filename&$filter=" +
                           encodeURIComponent("_objectid_value eq " + id + " and isdocument eq true"));
            })
            .then(function (res) {
                var old = (res.value || []).filter(function (n) {
                    return / - Transmittal Form\.pdf$/i.test(n.filename || "");
                });
                var chain = Promise.resolve();
                old.forEach(function (n) {
                    chain = chain.then(function () { return req("DELETE", "annotations(" + n.annotationid + ")"); });
                });
                return chain;
            })
            .then(function () {
                return req("POST", "annotations", {
                    "objectid_crf9c_transmittal@odata.bind": "/crf9c_transmittals(" + id + ")",
                    subject: name, filename: name, mimetype: "application/pdf",
                    documentbody: pdf.b64, isdocument: true
                });
            })
            .then(function () {
                downloadB64(name, pdf.b64, "application/pdf");
                return { name: name, pages: pdf.pages };
            });
    }

    /* ------------------------------------------------------------------ main */
    function run(primaryControl) {
        var fc = primaryControl;
        var id = fc.data.entity.getId().replace(/[{}]/g, "");

        if (fc.data.getIsDirty && fc.data.getIsDirty()) {
            return Xrm.Navigation.openAlertDialog({
                title: "Issue Transmittal",
                text: "Save the transmittal first - there are unsaved changes on the form."
            });
        }

        Xrm.Utility.showProgressIndicator("Reading the transmittal...");

        var tx, job, mine = [], everything = [];

        req("GET", "crf9c_transmittals(" + id + ")?$select=crf9c_newcolumn," +
                   "crf9c_transmitdate,crf9c_expectedreturndate,crf9c_issuedon,_crf9c_job_value")

        .then(function (t) {
            tx = t;
            if (!tx.crf9c_newcolumn) {
                throw new Error("This transmittal has no number yet. Give the numbering " +
                                "flow a few seconds, refresh, and try again.");
            }
            if (!tx._crf9c_job_value) {
                throw new Error("This transmittal has no job set.");
            }
            var getJob = function () { return req("GET", "crf9c_jobs(" + tx._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_jobname,crf9c_ponumber"); };
            /* The numbering flow no longer stamps Transmit Date on new transmittals (20 Oct 2026: 1110-00-DT-0013..15), which left Issued On empty and the transmittal stuck on the Lap. Issuing a transmittal now fills a missing Transmit Date with today before anything is built. */
            if (!tx.crf9c_transmitdate) {
                var nd = new Date();
                var fillDate = nd.getFullYear() + "-" + ("0" + (nd.getMonth() + 1)).slice(-2) + "-" + ("0" + nd.getDate()).slice(-2);
                return req("PATCH", "crf9c_transmittals(" + id + ")", { crf9c_transmitdate: fillDate })
                    .then(function () { tx.crf9c_transmitdate = fillDate; return getJob(); });
            }
            return getJob();
        })

        .then(function (j) {
            job = j;
            Xrm.Utility.showProgressIndicator("Reading the documents and their history...");

            // Every line item for this job's documents, in date order. One call
            // serves both the transmittal's own rows and each document's history.
            var select = "crf9c_transmittallineitemid," +
                         "crf9c_line_item_number,crf9c_customerdocumentnumber,crf9c_sdscode," +
                         "crf9c_tagnumbers,crf9c_revattransmittal,crf9c_customer_rev_number," +
                         "crf9c_revdateattransmittal,crf9c_issuepurpose,crf9c_notes," +
                         "crf9c_page_count,crf9c_docstatus,crf9c_incomingdate," +
                         "_crf9c_transmittal_value,_crf9c_projectdocument_value";
            var expand = "crf9c_Transmittal($select=crf9c_newcolumn,crf9c_transmitdate)," +
                         "crf9c_ProjectDocument($select=crf9c_newcolumn,crf9c_description," +
                         "crf9c_customerdocnumberprimary,crf9c_customerdocnumbersecondary," +
                         "crf9c_primarysdrcode,crf9c_tagnumber,crf9c_status," +
                         "crf9c_submitteddate,crf9c_customerreferencenumber)";
            var filter = "crf9c_ProjectDocument/_crf9c_project_value eq " + tx._crf9c_job_value;

            return req("GET", "crf9c_transmittallineitems?$select=" + select +
                              "&$expand=" + expand +
                              "&$filter=" + encodeURIComponent(filter) +
                              "&$orderby=crf9c_revdateattransmittal asc");
        })

        .then(function (res) {
            everything = res.value || [];
            mine = everything.filter(function (li) {
                return (li._crf9c_transmittal_value || "").toLowerCase() === id.toLowerCase();
            }).sort(function (a, b) {
                return (a.crf9c_line_item_number || 0) - (b.crf9c_line_item_number || 0);
            });

            if (!mine.length) {
                throw new Error("This transmittal has no line items on it yet.");
            }

            /* ---------------- the return gate
             *
             * A document is OUT when an earlier line item says Submitted and no
             * Incoming Date has been logged. Nothing that is out gets issued
             * again - log the return first. The gate is what forces that.
             */
            var onThis = {};
            mine.forEach(function (li) {
                onThis[(li._crf9c_projectdocument_value || "").toLowerCase()] = true;
            });
            var open = everything.filter(function (x) {
                return (x.crf9c_docstatus === 241490003 || x.crf9c_docstatus === 241490001) &&
                       (!x.crf9c_incomingdate) &&
                       (x._crf9c_transmittal_value || "").toLowerCase() !== id.toLowerCase() &&
                       onThis[(x._crf9c_projectdocument_value || "").toLowerCase()];
            });
            if (open.length) {
                throw new Error(
                    (open.length === 1 ? "This document is" : "These " + open.length + " documents are") +
                    " still out - the last issue has no Incoming Date logged, so this " +
                    "transmittal cannot go:\n\n" +
                    open.map(function (x) {
                        var t = x.crf9c_Transmittal || {};
                        var date = (t.crf9c_transmitdate || "").slice(0, 10);
                        return "  " + ((x.crf9c_ProjectDocument || {}).crf9c_newcolumn || "?") +
                               "  -  out on " + (t.crf9c_newcolumn || "a line item with no transmittal") + (date ? ", " + date : "");
                    }).join("\n") +
                    "\n\nLog the return on those line items, then issue again.");
            }

            /* ---------------- the same-revision gate
             *
             * Tiago hands over a rev B that has already gone out as rev B, when
             * it should have been C. In Access this got caught by eye, because
             * the old cycles sat on the same screen as the new one. Here it is
             * explicit: a document cannot go out twice at the same APEX
             * revision. A Voided earlier cycle does not count - that one never
             * really went.
             */
            var repeats = [];
            mine.forEach(function (li) {
                var rev = String(li.crf9c_revattransmittal || "").trim().toUpperCase();
                if (!rev) { return; }
                var docId = (li._crf9c_projectdocument_value || "").toLowerCase();
                everything.forEach(function (x) {
                    if ((x._crf9c_transmittal_value || "").toLowerCase() === id.toLowerCase()) { return; }
                    if ((x._crf9c_projectdocument_value || "").toLowerCase() !== docId) { return; }
                    if (x.crf9c_docstatus === 241490004) { return; }          // Voided
                    if (String(x.crf9c_revattransmittal || "").trim().toUpperCase() !== rev) { return; }
                    repeats.push({ li: li, prior: x });
                });
            });
            if (repeats.length) {
                throw new Error(
                    (repeats.length === 1 ? "This document has" : "These " + repeats.length + " documents have") +
                    " already gone out at that revision:\n\n" +
                    repeats.map(function (r) {
                        var t = r.prior.crf9c_Transmittal || {};
                        var date = (t.crf9c_transmitdate || "").slice(0, 10);
                        return "  " + (doc(r.li).crf9c_newcolumn || "?") + " rev " +
                               (r.li.crf9c_revattransmittal || "") + "  -  on " +
                               (t.crf9c_newcolumn || "a line item with no transmittal") +
                               (date ? ", " + date : "");
                    }).join("\n") +
                    "\n\nGive it the next revision, or void the earlier cycle if it never went.");
            }

            /* ---------------- close any gaps in the numbering
             *
             * The flow gives each new line item max + 1, so deleting a row
             * leaves a hole - 1, 2, 4, 5. On a printed transmittal that reads
             * like a missing page. Renumber 1..n here, before anything is
             * printed, so the customer-facing Item # is always a clean run
             * however the rows were added or removed. Sort order is preserved;
             * this only closes gaps. It also absorbs a collision if two rows
             * were created in the same second.
             */
            var renumber = [];
            mine.forEach(function (li, i) {
                if (li.crf9c_line_item_number !== i + 1) {
                    li.crf9c_line_item_number = i + 1;
                    renumber.push(li);
                }
            });

            var number = tx.crf9c_newcolumn;

            /* ---------------- 1. line items, for the transmittal workbook */
            /* Headers are SiteLap's own field names, not any one customer's.
             * They read "BP Document Number" and "Worley Document Number" until
             * 20 Sep 2026, which only made sense for two of the customers and
             * was wrong on every transmittal to anyone else. Same reasoning as
             * the cover sheet Sequence: a customer's scheme does not belong
             * baked into the system.
             *
             * Both revisions are carried. They are two different sequences that
             * move independently - BP runs Company Rev No and Sup Rev in
             * parallel - and printing only one of them loses half the answer. */
            var items = [["Item #", "Transmittal #", "Customer Doc No",
                          "Customer Doc No (2nd)", "Document Number", "Description",
                          "SDR Code", "Tag Numbers",
                          "Customer Rev", "APEX Rev", "Rev Date",
                          "Issue Purpose", "Notes"]];
            mine.forEach(function (li, i) {
                var d = doc(li);
                var code = li.crf9c_sdscode || d.crf9c_primarysdrcode || "";
                var cust = li.crf9c_customerdocumentnumber || d.crf9c_customerdocnumberprimary || "";
                items.push([
                    li.crf9c_line_item_number || (i + 1),
                    code ? number + "-" + code : number,
                    cust,
                    d.crf9c_customerdocnumbersecondary || "",
                    d.crf9c_newcolumn || "",
                    d.crf9c_description || "",
                    code,
                    li.crf9c_tagnumbers || d.crf9c_tagnumber || "",
                    li.crf9c_customer_rev_number || "",
                    li.crf9c_revattransmittal || "",
                    dmy(li.crf9c_revdateattransmittal),
                    purpose(li),
                    li.crf9c_notes || ""
                ]);
            });

            /* ---------------- 2. cover sheet merge source
             *
             * These headers ARE the Word mail-merge field names, so they are
             * written the way merge fields have to be - no spaces, no symbols.
             * They said APEX_Document_Number / BP_Document_Number /
             * Worley_Document_Number / SDS_Code / M__of_Pages until 20 Sep 2026.
             * Renamed for the same reason as the Line Items tab: two customers'
             * names had no business being the field names for every customer.
             *
             * This is a breaking change for any template merged against the old
             * names. It is safe here because the merge is remapped at the start
             * of each project anyway. */
            var cover = [["Document_Number", "Customer_Doc_No", "Customer_Doc_No_2",
                          "SDR_Code", "Sequence", "Check", "Description",
                          "Customer_Rev", "APEX_Rev", "Rev_Date", "Page_Count"]];
            mine.forEach(function (li) {
                var d = doc(li);
                var code = li.crf9c_sdscode || d.crf9c_primarysdrcode || "";
                var cust = li.crf9c_customerdocumentnumber || d.crf9c_customerdocnumberprimary || "";
                var seq = sequenceOf(d);
                // Does the customer number really end in the code and the sequence
                // the cover sheet is about to print? For a customer who numbers that
                // way this catches a wrong Customer Reference before it ships - the
                // exact failure found on 1103-02-GAD-150. Blank where it cannot tell,
                // never a false MISMATCH.
                var ok = (cust && code && seq)
                         ? (cust.slice(-(code.length + 1 + seq.length)) === code + "-" + seq ? "OK" : "MISMATCH")
                         : "";
                cover.push([
                    d.crf9c_newcolumn || "", cust, d.crf9c_customerdocnumbersecondary || "",
                    code, seq, ok, d.crf9c_description || "",
                    li.crf9c_customer_rev_number || "",
                    li.crf9c_revattransmittal || "",
                    dmy(li.crf9c_revdateattransmittal),
                    li.crf9c_page_count || ""
                ]);
            });

            /* ---------------- 3. revision history, newest first per document
             *
             * Two revision columns, because the customers differ. Arion/Anadarko
             * run one sequence (A, 1, 2, 3) and that is "Rev at Transmittal".
             * BP runs two in parallel - Company Rev No and Sup Rev - which are
             * Customer Rev and Rev at Transmittal respectively.
             *
             * Line items imported from Access carry only the one value, so
             * Customer Rev is blank on historical rows. That is the data, not a
             * bug: Access had a single revision field.
             */
            var history = [["Document Number", "Customer Rev", "APEX Rev",
                            "Rev Date", "Issue Purpose", "Prepared", "Checked", "Approved"]];
            mine.forEach(function (li) {
                var docId = (li._crf9c_projectdocument_value || "").toLowerCase();
                var rows = everything.filter(function (x) {
                    return (x._crf9c_projectdocument_value || "").toLowerCase() === docId;
                }).sort(function (a, b) {
                    return new Date(b.crf9c_revdateattransmittal || 0) -
                           new Date(a.crf9c_revdateattransmittal || 0);
                });
                rows.forEach(function (h, i) {
                    history.push([
                        i === 0 ? (doc(li).crf9c_newcolumn || "") : "",
                        h.crf9c_customer_rev_number || "",
                        h.crf9c_revattransmittal || "",
                        dmy(h.crf9c_revdateattransmittal),
                        purpose(h), "TGS", "TGS", "TGS"
                    ]);
                });
                history.push([]);
            });

            var fileName = number + " - Transmittal.xlsx";
            var book = workbook([
                { name: "Line Items",       rows: items },
                { name: "Cover Sheet",      rows: cover },
                { name: "Revision History", rows: history }
            ]);

            Xrm.Utility.showProgressIndicator("Attaching the workbook...");

            var chain = Promise.resolve();
            renumber.forEach(function (li) {
                chain = chain.then(function () {
                    return req("PATCH", "crf9c_transmittallineitems(" +
                               li.crf9c_transmittallineitemid + ")",
                               { crf9c_line_item_number: li.crf9c_line_item_number });
                });
            });
            chain = chain.then(function () { return attach(id, fileName, book); });

            return chain.then(function () {
                download(fileName, book);
                Xrm.Utility.showProgressIndicator("Marking the documents submitted...");
                return stamp(mine, tx.crf9c_transmitdate);
            }).then(function (stamped) {
                var result = { number: number, docs: mine.length, stamped: stamped,
                               renumbered: renumber.length };
                // Issued On is what Active Transmittals filters on - empty means it
                // has not gone out. It takes the Transmit Date, the date printed on
                // the transmittal the customer receives, so the two never disagree.
                // Only ever written once.
                var issued = (tx.crf9c_issuedon || !tx.crf9c_transmitdate)
                    ? Promise.resolve(result)
                    : req("PATCH", "crf9c_transmittals(" + id + ")",
                          { crf9c_issuedon: String(tx.crf9c_transmitdate).slice(0, 10) })
                        .then(function () { result.issuedOn = true; return result; });
                return issued.then(function (res) {
                    Xrm.Utility.showProgressIndicator("Building the Transmittal Form...");
                    return transmittalForm(id)
                        .then(function (f) { res.form = f; return res; })
                        .catch(function (e) { res.formErr = (e && e.message) || String(e); return res; });
                });
            });
        })

        .then(function (r) {
            Xrm.Utility.closeProgressIndicator();
            if (fc.data.refresh) { fc.data.refresh(false); }
            var s = r.stamped || {};
            return Xrm.Navigation.openAlertDialog({
                title: "Issued " + r.number,
                text: r.docs + " document" + (r.docs === 1 ? "" : "s") + ".\n\n" +
                      (r.form ? "Transmittal Form: " + r.form.name + " (" + r.form.pages + " page" +
                                (r.form.pages === 1 ? "" : "s") + ") - downloaded and attached to the Timeline.\n\n"
                              : "Transmittal Form could NOT be built: " + (r.formErr || "unknown error") +
                                "\nThe issue itself completed. Email Transmittal will still build the form.\n\n") +
                      "One workbook " +
                      "downloaded and attached to the Timeline, with three tabs:\n\n" +
                      "  Line Items - filter by SDR Code and print\n" +
                      "  Cover Sheet - the mail merge source\n" +
                      "  Revision History - for the Issue Record\n\n" +
                      "Marked submitted: " + (s.lineItems || 0) + " line item" +
                      ((s.lineItems === 1) ? "" : "s") + ", " + (s.statuses || 0) +
                      " document status" + ((s.statuses === 1) ? "" : "es") + ", " +
                      (s.firstIssues || 0) + " first issue date" +
                      ((s.firstIssues === 1) ? "" : "s") + "." +
                      (r.renumbered ? "\nRenumbered " + r.renumbered + " line item" +
                                      (r.renumbered === 1 ? "" : "s") + " to close gaps." : "")
            });
        })

        .catch(function (err) {
            Xrm.Utility.closeProgressIndicator();
            Xrm.Navigation.openAlertDialog({
                title: "Issue Transmittal",
                text: err.message || String(err)
            });
        });
    }

    return { run: run };

})();

/*v1792502921287*/