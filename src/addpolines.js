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
 *  "Add PO Lines" command on the Receiver form.
 *
 *  THE PROBLEM, 23 Sep
 *  Receiving a 16-line Swagelok order meant creating sixteen receiver lines
 *  by hand, picking the PO line each time from a lookup. Gracie's words:
 *  "Need to be able to select all lines at once also and show in grid.
 *  Similar to how we did outgoing transmittals."
 *
 *  WHAT THIS DOES
 *  Reads the receiver's PO, lists every line still OPEN on it, and offers
 *  them with tick boxes - all ticked to start, because the common case is a
 *  complete shipment. One click creates a receiver line for each ticked row.
 *
 *  THE QTY IT PUTS IN
 *  Remaining qty, not ordered qty: ordered minus already received. On a
 *  first receipt those are the same. On a second receipt against a partly
 *  filled line it offers only what is still outstanding, which is almost
 *  always what came. Gracie overtypes it when the count differs - and an
 *  over-receipt is allowed, because that is a real thing that happens
 *  (Swagelok 1108-003 line 03: 114 ordered, 120 arrived).
 *
 *  WHAT IT DELIBERATELY DOES NOT DO
 *  It does not set Number Type, heat number or country of origin. Those come
 *  off the physical material and the MTR, one line at a time, and guessing
 *  them would be worse than leaving them blank.
 *
 *  It does not skip lines already on this receiver. A line can legitimately
 *  appear twice - one row per heat - so the list shows how many receiver
 *  lines each PO line already has and lets the receiver decide.
 *
 *  REGISTERING IT
 *  A command on the Receiver form's main bar, running
 *  APEXAddPOLines.run with the PrimaryControl passed as the only parameter.
 */
var APEXAddPOLines = (function () {

    var API = "/api/data/v9.2/";
    var STATUS_OPEN = 241490000;
    var LANES = 4;

    function req(method, url, body) {
        var o = {
            method: method,
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json; charset=utf-8",
                "OData-MaxVersion": "4.0",
                "OData-Version": "4.0"
            }
        };
        if (body) { o.body = JSON.stringify(body); }
        return fetch(API + url, o).then(function (r) {
            if (!r.ok) {
                return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 200)); });
            }
            return r.status === 204 ? null : r.json();
        });
    }

    function num(v) { return (v === null || v === undefined || v === "") ? 0 : Number(v); }

    /* Everything the dialog needs: the PO, its open lines, and how many
     * receiver lines each already carries on this receiver. */
    function gather(receiverId) {
        return req("GET", "crf9c_receiverses(" + receiverId +
                   ")?$select=crf9c_newcolumn,_crf9c_po_value")
            .then(function (rcv) {
                if (!rcv || !rcv._crf9c_po_value) {
                    throw new Error("This receiver has no purchase order on it yet. " +
                                    "Set the PO first, then add lines.");
                }
                var poId = rcv._crf9c_po_value;
                var lines = req("GET", "crf9c_purchaselineitems?$select=crf9c_purchaselineitemid," +
                    "crf9c_newcolumn,crf9c_partnumber,crf9c_description,crf9c_qty,crf9c_qtyreceived," +
                    "crf9c_uom,crf9c_documentrequirements&$filter=_crf9c_po_value eq " + poId +
                    " and crf9c_status eq " + STATUS_OPEN + "&$orderby=crf9c_newcolumn asc");
                var already = req("GET", "crf9c_receiverlineitemses?$select=_crf9c_polineitem_value" +
                    "&$filter=_crf9c_receiver_value eq " + receiverId);
                var po = req("GET", "crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn");
                return Promise.all([lines, already, po]).then(function (a) {
                    var counts = {};
                    ((a[1] && a[1].value) || []).forEach(function (r) {
                        var k = r._crf9c_polineitem_value;
                        if (k) { counts[k] = (counts[k] || 0) + 1; }
                    });
                    return {
                        receiver: rcv.crf9c_newcolumn || "(unnumbered)",
                        po: (a[2] && a[2].crf9c_newcolumn) || "",
                        lines: ((a[0] && a[0].value) || []).map(function (l) {
                            var remaining = num(l.crf9c_qty) - num(l.crf9c_qtyreceived);
                            return {
                                id: l.crf9c_purchaselineitemid,
                                no: l.crf9c_newcolumn || "",
                                part: l.crf9c_partnumber || "",
                                desc: l.crf9c_description || "",
                                qty: num(l.crf9c_qty),
                                received: num(l.crf9c_qtyreceived),
                                remaining: remaining > 0 ? remaining : 0,
                                uom: l.crf9c_uom_formatted || "",
                                docs: l.crf9c_documentrequirements || "",
                                existing: counts[l.crf9c_purchaselineitemid] || 0
                            };
                        })
                    };
                });
            });
    }

    function buildTable(body, data) {
        var el = APEXDialog.el;

        body.appendChild(APEXDialog.note(
            "Open lines on PO " + data.po + ". Ticked lines become receiver lines on " +
            data.receiver + ", with Qty set to what is still outstanding. " +
            "Heat numbers and country of origin are left blank - they come off the material."));

        var wrap = el("div", "max-height:46vh;overflow:auto");
        var t = el("table", "border-collapse:collapse;width:100%;font-size:13px");

        var head = el("tr", "background:#f3f2f1");
        ["", "LI #", "Part Number", "Description", "Qty", "Recd", "Qty to receive", "On receiver"]
            .forEach(function (h) {
                head.appendChild(el("th",
                    "border:1px solid #edebe9;padding:5px 8px;text-align:left;font-weight:600", h));
            });
        t.appendChild(head);

        data.lines.forEach(function (l, i) {
            var tr = el("tr", "background:" + (l.existing ? "#fff4ce" : "#fff"));

            var cbCell = el("td", "border:1px solid #edebe9;padding:5px 8px;text-align:center");
            var cb = el("input");
            cb.setAttribute("type", "checkbox");
            cb.checked = true;
            cb.setAttribute("data-i", String(i));
            cbCell.appendChild(cb);
            tr.appendChild(cbCell);

            [l.no, l.part, l.desc, String(l.qty), String(l.received)].forEach(function (v) {
                tr.appendChild(el("td",
                    "border:1px solid #edebe9;padding:5px 8px;vertical-align:top;word-break:break-word", v));
            });

            var qtyCell = el("td", "border:1px solid #edebe9;padding:3px 6px");
            var q = el("input",
                "width:90px;padding:3px 5px;border:1px solid #8a8886;border-radius:3px;font-size:13px");
            q.setAttribute("type", "number");
            q.setAttribute("step", "any");
            q.value = String(l.remaining);
            q.setAttribute("data-q", String(i));
            qtyCell.appendChild(q);
            tr.appendChild(qtyCell);

            tr.appendChild(el("td", "border:1px solid #edebe9;padding:5px 8px;text-align:center",
                l.existing ? String(l.existing) : ""));

            t.appendChild(tr);
        });

        wrap.appendChild(t);
        body.appendChild(wrap);

        var bar = el("div", "padding:10px 0 0;color:#605e5c;font-size:12px");
        bar.textContent = "Shaded rows already have receiver lines on this receiver - " +
            "add another only when the line arrived under more than one heat.";
        body.appendChild(bar);

        return t;
    }

    function chosen(table, data) {
        var out = [];
        var boxes = table.querySelectorAll("input[type=checkbox][data-i]");
        Array.prototype.forEach.call(boxes, function (cb) {
            if (!cb.checked) { return; }
            var i = Number(cb.getAttribute("data-i"));
            var q = table.querySelector("input[data-q='" + i + "']");
            var line = data.lines[i];
            out.push({ line: line, qty: q ? Number(q.value) : line.remaining });
        });
        return out;
    }

    function createAll(receiverId, picks, progress) {
        var done = 0, failed = [];
        function one(p) {
            var body = {
                "crf9c_Receiver@odata.bind": "/crf9c_receiverses(" + receiverId + ")",
                "crf9c_POLineItem@odata.bind": "/crf9c_purchaselineitems(" + p.line.id + ")",
                    crf9c_part_number: String(p.line.part || "").replace(/\s*\n\s*/g, " / ").slice(0, 500),
                    crf9c_item_description: p.line.desc || null
            };
            if (!isNaN(p.qty)) { body.crf9c_qtyreceived = p.qty; }
            return req("POST", "crf9c_receiverlineitemses", body)
                .then(function () { done++; })
                .catch(function (e) { failed.push(p.line.no + ": " + e.message); })
                .then(function () { progress(done + failed.length, picks.length); });
        }
        var queue = picks.slice();
        function lane() {
            if (!queue.length) { return Promise.resolve(); }
            return one(queue.shift()).then(lane);
        }
        var lanes = [];
        for (var i = 0; i < Math.min(LANES, picks.length); i++) { lanes.push(lane()); }
        return Promise.all(lanes).then(function () { return { done: done, failed: failed }; });
    }

    function run(primaryControl) {
        var formContext = primaryControl;
        var id = formContext.data && formContext.data.entity
            ? formContext.data.entity.getId().replace(/[{}]/g, "") : null;
        if (!id) {
            APEXDialog.tell("Add PO Lines", function (b) {
                b.appendChild(APEXDialog.note("Save the receiver before adding lines."));
            });
            return;
        }

        var w = APEXDialog.working("Add PO Lines", "Reading the purchase order...");

        gather(id).then(function (data) {
            w.done();

            if (!data.lines.length) {
                return APEXDialog.tell("Add PO Lines", function (b) {
                    b.appendChild(APEXDialog.note(
                        "PO " + data.po + " has no open line items left. " +
                        "Every line has been received and closed."));
                });
            }

            var table = null;
            return APEXDialog.ask("Add PO Lines",
                function (b) { table = buildTable(b, data); },
                "Add selected lines"
            ).then(function (go) {
                if (!go) { return; }
                var picks = chosen(table, data);
                if (!picks.length) { return; }

                var p = APEXDialog.working("Add PO Lines", "Creating " + picks.length + " line items...");
                return createAll(id, picks, function (n, total) {
                    p.step(n, total, "Created " + n + " of " + total + "...");
                }).then(function (res) {
                    p.done();
                    return APEXDialog.tell("Add PO Lines", function (b) {
                        b.appendChild(APEXDialog.note(
                            res.done + " line item" + (res.done === 1 ? "" : "s") + " created on " +
                            data.receiver + "." +
                            (res.failed.length ? " " + res.failed.length + " could not be created." : "") +
                            " Fill in the heat numbers and country of origin on each one."));
                        if (res.failed.length) {
                            b.appendChild(APEXDialog.table(
                                [["Line", "Error"]].concat(res.failed.map(function (f) {
                                    var i = f.indexOf(":");
                                    return [f.slice(0, i), f.slice(i + 1).trim()];
                                }))));
                        }
                    }).then(function () {
                        if (formContext.data && formContext.data.refresh) {
                            formContext.data.refresh(false);
                        }
                    });
                });
            });
        }).catch(function (e) {
            w.done();
            APEXDialog.tell("Add PO Lines", function (b) {
                b.appendChild(APEXDialog.note(e.message || String(e)));
            });
        });
    }

    return { run: run };

})();
