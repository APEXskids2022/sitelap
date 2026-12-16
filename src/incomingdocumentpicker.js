"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  Document picker filter on the Incoming Transmittal Line Item form.
 *
 *  THE PROBLEM, 21 Sep
 *  Logging a return means picking the document it came back against. The
 *  lookup was unfiltered, so it offered all 2,091 documents across all 114
 *  jobs - and the same document twice, because nothing stopped a second line
 *  item pointing at one already on the package.
 *
 *  WHAT THIS DOES
 *  Narrows the Document lookup to two rules, both obvious in hindsight:
 *
 *    1. Only documents on THIS package's job. A return cannot arrive against
 *       another job's document, so offering them is only a way to file one
 *       wrongly.
 *    2. Not documents already on this package. The duplicate that prompted
 *       this simply stops being offerable.
 *
 *  Rule 2 is the friendly half of a pair. The hard half is an alternate key
 *  on (Incoming Transmittal, Project Document), which makes the database
 *  refuse a duplicate however it arrives - through the API, a flow or an
 *  import, none of which go anywhere near this script. This script exists so
 *  that a person never has to meet that error.
 *
 *  WHEN THE PACKAGE HAS NO JOB
 *  The job filter is dropped and only the duplicate filter applies. Filtering
 *  to a job that is not set would offer nothing at all, which reads as broken
 *  rather than as empty.
 *
 *  REGISTERING IT
 *  Incoming Transmittal Line Item -> Forms -> Information (Main) -> Events ->
 *  Form Libraries, add crf9c_/incomingdocumentpicker.js, then On Load -> add
 *  handler APEXIncomingPicker.onLoad with "Pass execution context as first
 *  parameter" ticked.
 */
var APEXIncomingPicker = (function () {

    var API = "/api/data/v9.2/";
    var PACKAGE = "crf9c_incoming_transmittal";
    var DOCUMENT = "crf9c_project_document";

    function get(url) {
        return fetch(API + url, { headers: { Accept: "application/json" } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
    }

    function idOf(attr) {
        var v = attr && attr.getValue();
        return (v && v.length) ? v[0].id.replace(/[{}]/g, "") : null;
    }

    /* The job behind the package, and every document already logged on it.
     * Both in one pass, because the filter needs them together. */
    function contextFor(packageId) {
        var job = get("crf9c_incomingtransmittals(" + packageId + ")?$select=_crf9c_job_value")
            .then(function (r) { return r ? r._crf9c_job_value : null; });
        var taken = get("crf9c_incomingtransmittallineitems?$select=_crf9c_project_document_value" +
                        "&$filter=_crf9c_incoming_transmittal_value eq " + packageId)
            .then(function (r) {
                return ((r && r.value) || [])
                    .map(function (x) { return x._crf9c_project_document_value; })
                    .filter(Boolean);
            });
        return Promise.all([job, taken]).then(function (a) {
            return { job: a[0], taken: a[1] };
        });
    }

    function filterXml(ctx, selfId) {
        var parts = [];
        if (ctx.job) {
            parts.push('<condition attribute="crf9c_project" operator="eq" value="' + ctx.job + '" />');
        }
        /* Exclude what is already on the package - but never the row being
         * edited, or its own current value would vanish from the picker. */
        var exclude = ctx.taken.filter(function (id) { return id !== selfId; });
        if (exclude.length) {
            parts.push('<condition attribute="crf9c_projectdocumentid" operator="not-in">' +
                exclude.map(function (id) { return "<value>" + id + "</value>"; }).join("") +
                "</condition>");
        }
        if (!parts.length) { return null; }
        return '<filter type="and">' + parts.join("") + "</filter>";
    }

    function apply(formContext) {
        var docCtl = formContext.getControl(DOCUMENT);
        var pkgAttr = formContext.getAttribute(PACKAGE);
        var docAttr = formContext.getAttribute(DOCUMENT);
        if (!docCtl || !pkgAttr) { return; }

        var packageId = idOf(pkgAttr);
        if (!packageId) { return; }

        var selfId = idOf(docAttr);

        contextFor(packageId).then(function (ctx) {
            var xml = filterXml(ctx, selfId);
            if (!xml) { return; }
            docCtl.addPreSearch(function () {
                /* addCustomFilter is per-search; addPreSearch re-runs it each
                 * time the picker opens, which is what keeps it current as
                 * line items are added one after another. */
                docCtl.addCustomFilter(xml, "crf9c_projectdocument");
            });
        });
    }

    function onLoad(executionContext) {
        var formContext = executionContext.getFormContext();
        apply(formContext);

        /* If the package is changed on the form, the whole basis of the filter
         * changes with it. */
        var pkgAttr = formContext.getAttribute(PACKAGE);
        if (pkgAttr) {
            pkgAttr.addOnChange(function () {
                var docAttr = formContext.getAttribute(DOCUMENT);
                if (docAttr) { docAttr.setValue(null); }
                apply(formContext);
            });
        }
    }

    return { onLoad: onLoad };

})();
