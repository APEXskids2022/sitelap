"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  "Create Transmittal": pick documents, get one new Outgoing Transmittal.
 *
 *  WHY A PICKER RATHER THAN TICKING ROWS
 *  Custom JavaScript commands do not render in the selected-records command bar
 *  in this environment - not on the main grid, not on a subgrid. The documented
 *  fix is a Power Fx visibility formula referencing Self.Selected.AllItems, and
 *  Power Fx commanding is not available here (the option is absent and "Open
 *  component library" is disabled). So the button never sees ticked rows.
 *
 *  Instead the button runs with nothing selected and opens Dataverse's own
 *  multi-select record picker. On a Job subgrid it is filtered to that job.
 *  If the command ever DOES arrive with rows selected, those are used and the
 *  picker is skipped.
 *
 *  Behaviour:
 *    - always creates a NEW transmittal, never appends
 *    - line items numbered in pick order
 *    - Customer Document Number, SDS Code and Tag Numbers copied from the document
 *    - every document must belong to the same job
 *    - a document that is still out (Submitted, no Incoming Date) is refused
 *    - no automatic SDR/VDR split (that comes with Issued Transmittals)
 *
 *  The number and dates are written by the "Generate Transmittal Number" flow a
 *  few seconds after create, so the form is opened once the line items land.
 *
 *  Registered on Project Document, Main grid AND Subgrid view:
 *      Function  : APEX.Transmittal.createFromSelection
 *      Parameters: SelectedControlSelectedItemReferences, PrimaryControl
 */
var APEX = window.APEX || (window.APEX = {});

APEX.Transmittal = (function () {

    var API = "/api/data/v9.2/";
    var MAX = 250;

    function req(method, path, body) {
        var opts = {
            method: method,
            headers: {
                "Accept": "application/json",
                "Content-Type": "application/json; charset=utf-8",
                "OData-MaxVersion": "4.0",
                "OData-Version": "4.0"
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
            if (res.status === 204) {
                var loc = res.headers.get("OData-EntityId") || "";
                var m = loc.match(/\(([0-9a-f-]{36})\)/i);
                return m ? { id: m[1] } : {};
            }
            return res.json();
        });
    }

    function alertDialog(text, title) {
        return Xrm.Navigation.openAlertDialog({ text: text, title: title || "Create Transmittal" });
    }

    /* The job this command was launched from, when that is knowable.
     * On a Job subgrid PrimaryControl is the Job form; on the main grid it is
     * the grid itself and there is no parent job, so the picker is unfiltered. */
    function jobFromContext(primaryControl) {
        try {
            var e = primaryControl && primaryControl.data && primaryControl.data.entity;
            if (e && e.getEntityName && e.getEntityName() === "crf9c_job") {
                return e.getId().replace(/[{}]/g, "");
            }
        } catch (err) { /* not a form context */ }
        return null;
    }

    function pickDocuments(jobId) {
        var options = {
            entityTypes: ["crf9c_projectdocument"],
            allowMultiSelect: true,
            disableMru: true
        };
        if (jobId) {
            options.filters = [{
                entityLogicalName: "crf9c_projectdocument",
                filterXml: '<filter type="and">' +
                           '<condition attribute="crf9c_project" operator="eq" value="' + jobId + '" />' +
                           '</filter>'
            }];
        }
        return Xrm.Utility.lookupObjects(options).then(function (rows) {
            return (rows || []).map(function (r) { return String(r.id).replace(/[{}]/g, ""); });
        });
    }

    /* ----------------------------------------------------- the return gate
     *
     * A document is OUT when some line item says it was Submitted and no
     * Incoming Date has been logged against it. Nothing that is out may be put
     * on another transmittal - log the return first. That is the whole point:
     * the gate is what forces the return to be recorded.
     *
     * The query is scoped to the job rather than to the picked ids, so one
     * bounded call covers any size of selection.
     */
    var SUBMITTED = 241490003;
    var REJECTED = 241490001;   // still an open cycle until the return is dated

    function outstanding(jobId, docs) {
        var wanted = {};
        docs.forEach(function (d) { wanted[d.crf9c_projectdocumentid.toLowerCase()] = d; });

        var filter = "crf9c_ProjectDocument/_crf9c_project_value eq " + jobId +
                     " and (crf9c_docstatus eq " + SUBMITTED +
                     " or crf9c_docstatus eq " + REJECTED + ")" +
                     " and crf9c_incomingdate eq null";

        return req("GET", "crf9c_transmittallineitems" +
                          "?$select=_crf9c_projectdocument_value" +
                          "&$expand=crf9c_Transmittal($select=crf9c_newcolumn,crf9c_transmitdate)," +
                          "crf9c_ProjectDocument($select=crf9c_newcolumn)" +
                          "&$filter=" + encodeURIComponent(filter))
        .then(function (res) {
            return (res.value || []).filter(function (li) {
                return !!wanted[(li._crf9c_projectdocument_value || "").toLowerCase()];
            });
        });
    }

    function daysOut(date) {
        if (!date) { return ""; }
        var then = new Date(date + "T00:00:00Z");
        if (isNaN(then)) { return ""; }
        var days = Math.round((Date.now() - then.getTime()) / 86400000);
        return days >= 0 ? " (" + days + " day" + (days === 1 ? "" : "s") + " ago)" : "";
    }

    function outstandingMessage(open) {
        var lines = open.map(function (li) {
            var t = li.crf9c_Transmittal || {};
            var date = (t.crf9c_transmitdate || "").slice(0, 10);
            return "  " + ((li.crf9c_ProjectDocument || {}).crf9c_newcolumn || "?") +
                   "  -  out on " + (t.crf9c_newcolumn || "a line item with no transmittal") +
                   (date ? ", " + date + daysOut(date) : "");
        });
        return (open.length === 1 ? "This document is" : "These " + open.length + " documents are") +
               " still out - the last issue has no Incoming Date logged:\n\n" +
               lines.join("\n") +
               "\n\nLog the return on that line item first, then transmit again.";
    }

    /* --------------------------------------------------------------- build */
    function build(ids, primaryControl) {

        if (ids.length > MAX) {
            return alertDialog("That is " + ids.length + " documents. " + MAX +
                               " is the most one transmittal will take.");
        }

        Xrm.Utility.showProgressIndicator("Reading " + ids.length + " document" +
                                          (ids.length === 1 ? "" : "s") + "...");

        var filter = ids.map(function (id) { return "crf9c_projectdocumentid eq " + id; }).join(" or ");
        var select = "crf9c_projectdocumentid,crf9c_newcolumn,crf9c_customerdocnumberprimary," +
                     "crf9c_primarysdrcode,crf9c_tagnumber,_crf9c_project_value";

        return req("GET", "crf9c_projectdocuments?$select=" + select +
                          "&$filter=" + encodeURIComponent(filter))

        .then(function (res) {
            var rows = res.value || [];
            var byId = {};
            rows.forEach(function (r) { byId[r.crf9c_projectdocumentid.toLowerCase()] = r; });

            // keep the order they were picked in, not the order the API returned
            var docs = ids.map(function (id) { return byId[id.toLowerCase()]; })
                          .filter(function (d) { return !!d; });

            if (!docs.length) { throw new Error("Could not read the documents you picked."); }

            var missing = docs.filter(function (d) { return !d._crf9c_project_value; });
            if (missing.length) {
                throw new Error("These documents have no job set, so there is nothing to " +
                                "put the transmittal against:\n\n" +
                                missing.map(function (d) { return "  " + d.crf9c_newcolumn; }).join("\n"));
            }

            var jobs = docs.map(function (d) { return d._crf9c_project_value; });
            var distinct = jobs.filter(function (j, i) { return jobs.indexOf(j) === i; });
            if (distinct.length > 1) {
                throw new Error("Those documents belong to " + distinct.length +
                                " different jobs. A transmittal covers one job, so pick " +
                                "one job's documents at a time.");
            }

            Xrm.Utility.showProgressIndicator("Checking for documents still out...");
            return outstanding(jobs[0], docs).then(function (open) {
                if (open.length) { throw new Error(outstandingMessage(open)); }

                Xrm.Utility.showProgressIndicator("Creating the transmittal...");
                return req("POST", "crf9c_transmittals", {
                    "crf9c_Job@odata.bind": "/crf9c_jobs(" + jobs[0] + ")"
                }).then(function (created) { return { id: created.id, docs: docs }; });
            });
        })

        .then(function (ctx) {
            Xrm.Utility.showProgressIndicator("Adding " + ctx.docs.length + " line item" +
                                              (ctx.docs.length === 1 ? "" : "s") + "...");

            // sequential: keeps line numbers in pick order and stays clear of
            // Dataverse's concurrent-write throttling
            var chain = Promise.resolve();
            ctx.docs.forEach(function (d, i) {
                chain = chain.then(function () {
                    return req("POST", "crf9c_transmittallineitems", {
                        "crf9c_Transmittal@odata.bind": "/crf9c_transmittals(" + ctx.id + ")",
                        "crf9c_ProjectDocument@odata.bind":
                            "/crf9c_projectdocuments(" + d.crf9c_projectdocumentid + ")",
                        "crf9c_line_item_number": i + 1,
                        "crf9c_customerdocumentnumber": d.crf9c_customerdocnumberprimary || null,
                        "crf9c_sdscode": d.crf9c_primarysdrcode || null,
                        "crf9c_tagnumbers": d.crf9c_tagnumber || null
                    });
                });
            });
            return chain.then(function () { return ctx; });
        })

        .then(function (ctx) {
            Xrm.Utility.closeProgressIndicator();
            if (primaryControl && primaryControl.data && primaryControl.data.refresh) {
                primaryControl.data.refresh(false);
            } else if (primaryControl && primaryControl.refresh) {
                primaryControl.refresh();
            }
            return Xrm.Navigation.navigateTo({
                pageType: "entityrecord",
                entityName: "crf9c_transmittal",
                entityId: ctx.id
            });
        });
    }

    /* ------------------------------------------------------------------ main */
    function createFromSelection(selected, primaryControl) {

        var ticked = (selected || []).map(function (r) {
            return String(r.Id).replace(/[{}]/g, "");
        });

        var chosen = ticked.length
            ? Promise.resolve(ticked)
            : pickDocuments(jobFromContext(primaryControl));

        return chosen.then(function (ids) {
            if (!ids.length) { return; }              // picker cancelled
            return build(ids, primaryControl);
        })
        .catch(function (err) {
            Xrm.Utility.closeProgressIndicator();
            alertDialog(err.message || String(err));
        });
    }

    return { createFromSelection: createFromSelection };

})();
