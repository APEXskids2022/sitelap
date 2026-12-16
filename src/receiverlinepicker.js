"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  PO Line Item picker filter on the Receiver Line Item form.
 *
 *  THE PROBLEM, 23 Sep
 *  Gracie's first look at receiving: the PO Line Item lookup offered every
 *  line item in the database - 6,808 of them, across all 1,769 purchase
 *  orders - and showed nothing but "01", "02", "03", because the lookup view
 *  carried only the line number. Picking the right line was guesswork.
 *
 *  WHAT THIS DOES
 *  Narrows the lookup to the only lines that can possibly be right:
 *
 *    1. Lines on THIS receiver's PO. Material cannot be received against a
 *       line belonging to a different purchase order.
 *    2. Lines that are still OPEN. A closed line has been fully received;
 *       offering it invites double-receiving.
 *
 *  The lookup view was widened separately to show Part Number, Description,
 *  Qty, Qty Received and Status, so the remaining handful of lines can be
 *  told apart at a glance.
 *
 *  WHY NOT EXCLUDE LINES ALREADY ON THIS RECEIVER
 *  Deliberately not done. One PO line often needs several receiver lines -
 *  Sunbelt 1108-006 shipped one line under two heats, hanger and tap pad -
 *  and each heat is its own row with its own qty. Excluding a line the moment
 *  it was used once would make the two-heat case impossible.
 *
 *  WHEN THE RECEIVER HAS NO PO
 *  The filter is dropped rather than applied against nothing, which would
 *  show an empty picker and read as broken. In practice the receiver always
 *  has a PO, because the number cannot be generated without one.
 *
 *  REGISTERING IT
 *  Receiver Line Item -> Forms -> Information (Main) -> Events -> Form
 *  Libraries, add crf9c_/receiverlinepicker.js, then On Load -> add handler
 *  APEXReceiverPicker.onLoad with "Pass execution context as first parameter"
 *  ticked.
 */
var APEXReceiverPicker = (function () {

    var API = "/api/data/v9.2/";
    var RECEIVER = "crf9c_receiver";
    var POLINE = "crf9c_polineitem";
    var STATUS_OPEN = 241490000;

    function get(url) {
        return fetch(API + url, { headers: { Accept: "application/json" } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
    }

    function idOf(attr) {
        var v = attr && attr.getValue();
        return (v && v.length) ? v[0].id.replace(/[{}]/g, "") : null;
    }

    /* The PO behind the receiver. Everything else follows from it. */
    function poFor(receiverId) {
        return get("crf9c_receiverses(" + receiverId + ")?$select=_crf9c_po_value")
            .then(function (r) { return r ? r._crf9c_po_value : null; });
    }

    function filterXml(poId) {
        return '<filter type="and">' +
            '<condition attribute="crf9c_po" operator="eq" value="' + poId + '" />' +
            '<condition attribute="crf9c_status" operator="eq" value="' + STATUS_OPEN + '" />' +
            "</filter>";
    }

    function apply(formContext) {
        var lineCtl = formContext.getControl(POLINE);
        var rcvAttr = formContext.getAttribute(RECEIVER);
        if (!lineCtl || !rcvAttr) { return; }

        var receiverId = idOf(rcvAttr);
        if (!receiverId) { return; }

        poFor(receiverId).then(function (poId) {
            if (!poId) { return; }
            var xml = filterXml(poId);
            lineCtl.addPreSearch(function () {
                /* addCustomFilter is per-search; addPreSearch re-runs it every
                 * time the picker opens, so a line closing mid-session drops
                 * out without the form being reloaded. */
                lineCtl.addCustomFilter(xml, "crf9c_purchaselineitem");
            });
        });
    }

    /* Carry the PO line's part number and description onto the receiver line, so the
 * Line Item Details quick view on Receiver Line Item Document has something to show.
 * Added 1 Oct 2026. */
function apexCopyLineDetail(fc) {
    try {
        var la = fc.getAttribute("crf9c_polineitem");
        var v = la && la.getValue();
        if (!v || !v.length) { return; }
        var id = String(v[0].id).replace(/[{}]/g, "");
        fetch(location.origin + "/api/data/v9.2/crf9c_purchaselineitems(" + id + ")?$select=crf9c_partnumber,crf9c_description",
              { headers: { Accept: "application/json" } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (l) {
                if (!l) { return; }
                var pn = fc.getAttribute("crf9c_part_number");
                var ds = fc.getAttribute("crf9c_item_description");
                if (pn) { pn.setValue(String(l.crf9c_partnumber || "").replace(/\s*\n\s*/g, " / ").slice(0, 500) || null); }
                if (ds) { ds.setValue(l.crf9c_description || null); }
            })
            .catch(function () {});
    } catch (e) {}
}

function onLoad(executionContext) {
    try {
        var apexFc = executionContext.getFormContext();
        var apexLa = apexFc.getAttribute("crf9c_polineitem");
        if (apexLa && !apexLa.apexPnHooked) {
            apexLa.apexPnHooked = true;
            apexLa.addOnChange(function () { apexCopyLineDetail(apexFc); });
        }
    } catch (e) {}

        var formContext = executionContext.getFormContext();
        apply(formContext);

        /* Changing the receiver changes the PO, and with it every line that
         * should be on offer. */
        var rcvAttr = formContext.getAttribute(RECEIVER);
        if (rcvAttr) {
            rcvAttr.addOnChange(function () {
                var lineAttr = formContext.getAttribute(POLINE);
                if (lineAttr) { lineAttr.setValue(null); }
                apply(formContext);
            });
        }
    }

    return { onLoad: onLoad };

})();
