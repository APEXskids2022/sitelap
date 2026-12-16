/* crf9c_/cancelpo.js - Cancel PO command (hotfix, 24 Nov 2026).
   Ribbon command on the PO form: APEXCancelPO.run
   Decided with Annie 24 Nov 2026:
   - allowed for Draft through Confirmed, never once anything is received
   - a reason is required; the dialog asks what to do with the lines and BOM links
   - builds the PO sheet with a CANCELLED watermark and files it on the PO
   - DRAFTS the vendor email, never sends it (To vendor, Cc APEX people)
   - Cancelled, never deleted; the PO stays active so rollups keep updating.
   Backups: none needed, this is a new file. */
(function () {
  "use strict";

  var API = "/api/data/v9.2/";
  var SHEET = "/WebResources/crf9c_/previewpo.js?v=20261124a";
  var VENDOR_JS = "/WebResources/crf9c_/sendtovendor.js?v=20261124a";

  var STAGE = { DRAFT: 241490000, ISSUED: 241490001, APPROVED: 241490002, CONFIRMED: 241490003, CANCELLED: 241490004 };
  var PO_STATUS_CANCELLED = 241490004;
  var RECEIVING = [241490002, 241490003, 241490006]; /* Partially, Fully, Missing Documents */
  var LINE = { OPEN: 241490000, CLOSED: 241490001, RETURNED: 241490002, CANCELLED: 241490003 };

  var QUEUE_PURCHASING = "63ac3681-e2bc-f111-aaae-6045bd019bba";
  var ANNIE = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";
  var TIAGO = "0e21b046-f4b2-f111-aaac-6045bd0192d6";
  var EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
  var TITLE = "Cancel PO";

  var H = { "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0", Accept: "application/json" };

  /* ---------------------------------------------------------------- helpers */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function flat(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function alertDialog(text, title) {
    return Xrm.Navigation.openAlertDialog({ title: title || TITLE, text: text, confirmButtonLabel: "OK" });
  }
  function getJson(url) {
    return fetch(API + url, { headers: { Accept: "application/json", Prefer: 'odata.include-annotations="*"' } })
      .then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error("GET " + url.split("?")[0] + " failed (" + r.status + ")"); });
        return r.json();
      });
  }
  function send(method, url, body) {
    return fetch(API + url, { method: method, headers: H, body: body == null ? undefined : JSON.stringify(body) })
      .then(function (r) {
        if (!r.ok) return r.text().then(function (t) {
          var m = ""; try { m = JSON.parse(t).error.message; } catch (e) { m = t.slice(0, 160); }
          throw new Error(method + " " + url.split("?")[0] + " failed (" + r.status + "): " + m);
        });
        return r.headers.get("OData-EntityId") || "";
      });
  }
  function idFromHeader(h) { var m = /\(([0-9a-f-]{36})\)/i.exec(h || ""); return m ? m[1] : null; }
  function today() {
    var d = new Date();
    var mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
    return d.getDate() + " " + mon + " " + d.getFullYear();
  }
  function b64FromBytes(bytes) {
    var s = "", chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function loadScript(src, testGlobal) {
    if (window[testGlobal]) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error(src.split("/").pop().split("?")[0] + " did not load")); };
      document.head.appendChild(s);
    });
  }

  /* ---------------------------------------------------------------- context */
  function context(formCtx) {
    if (!formCtx || !formCtx.data || !formCtx.data.entity) throw new Error("Open a purchase order first.");
    var idRaw = formCtx.data.entity.getId();
    if (!idRaw) throw new Error("Save this purchase order first.");
    if (formCtx.data.entity.getIsDirty && formCtx.data.entity.getIsDirty()) {
      throw new Error("This purchase order has unsaved changes.\n\nSave it first, then cancel it.");
    }
    return { id: idRaw.replace(/[{}]/g, ""), ctx: formCtx };
  }

  /* ----------------------------------------------------------- preflight */
  function preflight(poId) {
    return Promise.all([
      getJson("crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn,crf9c_postage,crf9c_status,crf9c_rev,crf9c_sent_to_vendor_on,crf9c_reasonforchange,statecode"),
      getJson("crf9c_purchaselineitems?$select=crf9c_purchaselineitemid,crf9c_status,crf9c_receiveddate,_crf9c_bomlineitem_value" +
              "&$filter=_crf9c_po_value eq " + poId + " and statecode eq 0&$top=500"),
      getJson("emails?$select=activityid,subject&$filter=_regardingobjectid_value eq " + poId + " and statecode eq 0")
    ]).then(function (r) {
      var po = r[0], lines = r[1].value || [], open = r[2].value || [];
      var stage = po.crf9c_postage, status = po.crf9c_status;
      var problems = [];
      if (po.statecode !== 0) problems.push("This purchase order is inactive.");
      if (stage === STAGE.CANCELLED || status === PO_STATUS_CANCELLED) problems.push("This purchase order is already Cancelled.");
      if (RECEIVING.indexOf(status) !== -1) problems.push("This purchase order has been received against (status: " + (po["crf9c_status@OData.Community.Display.V1.FormattedValue"] || "received") + "). Cancel is only for orders where nothing has been received.");
      var received = lines.filter(function (l) { return l.crf9c_receiveddate || l.crf9c_status === LINE.CLOSED || l.crf9c_status === LINE.RETURNED; });
      if (received.length) problems.push(received.length + " line(s) already show a received date or are Closed/Returned, so this PO cannot be cancelled here.");
      if ([STAGE.DRAFT, STAGE.ISSUED, STAGE.APPROVED, STAGE.CONFIRMED].indexOf(stage) === -1 && !problems.length) problems.push("This purchase order is at a stage Cancel PO does not handle.");
      return {
        po: po, lines: lines, problems: problems,
        openLines: lines.filter(function (l) { return l.crf9c_status === LINE.OPEN; }),
        linkedLines: lines.filter(function (l) { return l._crf9c_bomlineitem_value; }),
        unsentDrafts: open.filter(function (e) { return /^(CANCELLED - )?PURCHASE ORDER - /.test(String(e.subject || "")); })
      };
    });
  }

  /* --------------------------------------------------------------- dialog */
  function askDialog(info) {
    return new Promise(function (resolve) {
      var po = info.po;
      var sent = !!po.crf9c_sent_to_vendor_on;
      var back = document.createElement("div");
      back.setAttribute("style", "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:'Segoe UI',Arial,sans-serif;");
      var box = document.createElement("div");
      box.setAttribute("style", "background:#fff;width:560px;max-width:94vw;max-height:92vh;overflow:auto;border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.35);");
      var lbl = "font-size:13px;color:#1F3F73;font-weight:600;margin:14px 0 4px;display:block;";
      var note = "font-size:12px;color:#6b7280;margin:3px 0 0 24px;";
      box.innerHTML =
        '<div style="background:#1F3F73;color:#fff;padding:14px 18px;font-size:17px;font-weight:600;">Cancel PO ' + esc(flat(po.crf9c_newcolumn)) + '</div>' +
        '<div style="padding:16px 18px;font-size:14px;color:#111827;">' +
        '<div>Rev ' + esc(po.crf9c_rev == null ? 0 : po.crf9c_rev) + ' &middot; ' + info.lines.length + ' line(s), ' + info.openLines.length + ' open' +
        (sent ? ' &middot; <b>already sent to the vendor</b>' : ' &middot; not sent to the vendor') + '</div>' +
        '<label style="' + lbl + '" for="cpo_reason">Reason for cancelling (required)</label>' +
        '<textarea id="cpo_reason" rows="3" style="width:100%;box-sizing:border-box;font:inherit;padding:8px;border:1px solid #9ca3af;border-radius:4px;"></textarea>' +
        '<span style="' + lbl + '">Lines</span>' +
        '<div style="margin:4px 0;">The ' + info.openLines.length + ' open line(s) are cancelled with the PO, so they stop showing as overdue.</div>' +
        '<div style="font-size:12px;color:#6b7280;margin:3px 0 0 0;">Cancelled lines stop counting as purchased, so the BOM purchase status recalculates by itself.</div>' +
        '<label style="display:block;margin:12px 0 4px;"><input type="checkbox" id="cpo_clearbom"' + (info.linkedLines.length ? '' : ' disabled') + '> Also clear the BOM link on the lines (' + info.linkedLines.length + ' linked)</label>' +
        '<div style="' + note + '">Leave this off to keep the history of which BOM item the line was for. If you tick it, the BOM status updates first, which can take up to 40 seconds.</div>' +
        '<span style="' + lbl + '">Vendor email</span>' +
        '<label style="display:block;margin:4px 0;"><input type="checkbox" id="cpo_email"' + (sent ? ' checked' : '') + '> Draft the cancellation email to the vendor (you review and send it)</label>' +
        (sent ? '' : '<div style="' + note + '">This PO was never sent to the vendor, so no email is needed unless you tick this.</div>') +
        (info.unsentDrafts.length ? '<div style="margin-top:10px;padding:8px;background:#FEF3C7;border:1px solid #F59E0B;border-radius:4px;font-size:12px;">There is already an unsent vendor email on this PO (an order or a cancellation). It is left alone; check it before sending so the vendor does not get the wrong message.</div>' : '') +
        '<div id="cpo_err" style="color:#b91c1c;font-size:13px;margin-top:10px;min-height:16px;"></div>' +
        '</div>' +
        '<div style="padding:12px 18px;background:#f3f4f6;display:flex;justify-content:flex-end;gap:10px;">' +
        '<button id="cpo_no" style="padding:8px 16px;border:1px solid #9ca3af;background:#fff;border-radius:4px;font-size:14px;cursor:pointer;">Keep PO</button>' +
        '<button id="cpo_yes" style="padding:8px 18px;border:0;background:#b91c1c;color:#fff;border-radius:4px;font-size:14px;font-weight:600;cursor:pointer;">Cancel this PO</button>' +
        '</div>';
      back.appendChild(box);
      document.body.appendChild(back);
      var q = function (id) { return box.querySelector("#" + id); };
      function close(v) { if (back.parentNode) back.parentNode.removeChild(back); resolve(v); }
      q("cpo_no").onclick = function () { close(null); };
      q("cpo_yes").onclick = function () {
        var reason = flat(q("cpo_reason").value);
        if (reason.length < 5) { q("cpo_err").textContent = "Enter a reason (at least a few words)."; q("cpo_reason").focus(); return; }
        close({ reason: reason, cancelLines: true, clearBom: !!q("cpo_clearbom").checked && !q("cpo_clearbom").disabled, email: !!q("cpo_email").checked });
      };
      q("cpo_reason").focus();
    });
  }

  /* ------------------------------------------------------------ the PDF */
  function watermark(pdfLib, bytes, text) {
    return pdfLib.PDFDocument.load(bytes).then(function (doc) {
      return doc.embedFont(pdfLib.StandardFonts.HelveticaBold).then(function (font) {
        var red = pdfLib.rgb(0.78, 0.09, 0.09);
        var theta = 45 * Math.PI / 180;
        doc.getPages().forEach(function (page) {
          var sz = page.getSize();
          var base = font.widthOfTextAtSize(text, 100);
          var size = 100 * (0.80 * Math.min(sz.width, sz.height) / Math.cos(theta)) / base;
          var w = font.widthOfTextAtSize(text, size), h = size * 0.72;
          var cx = sz.width / 2, cy = sz.height / 2;
          var x = cx - ((w / 2) * Math.cos(theta) - (h / 2) * Math.sin(theta));
          var y = cy - ((w / 2) * Math.sin(theta) + (h / 2) * Math.cos(theta));
          page.drawText(text, { x: x, y: y, size: size, font: font, color: red, opacity: 0.28, rotate: pdfLib.degrees(45) });
        });
        return doc.save();
      });
    });
  }

  function buildCancelledPdf(poId) {
    return loadScript(SHEET, "APEXPOSheet").then(function () {
      return Promise.all([window.APEXPreviewPO.loadAssets(), window.APEXPreviewPO.loadPO(poId)]);
    }).then(function (all) {
      var assets = all[0], data = all[1];
      if (!data.lines.length) throw new Error("This purchase order has no lines, so there is no sheet to stamp.");
      data.audience = "vendor";
      var filename = window.APEXPOSheet.filenameFor(data).replace(/\.pdf$/i, "") + "_CANCELLED.pdf";
      return Promise.resolve(window.APEXPOSheet.build(data, assets)).then(function (bytes) {
        return watermark(assets.pdfLib, bytes, "CANCELLED").then(function (out) { return { bytes: out, filename: filename }; });
      });
    });
  }

  function filePdf(poId, filename, bytes) {
    var body64 = b64FromBytes(bytes);
    return getJson("annotations?$select=annotationid&$filter=_objectid_value eq " + poId +
                   " and isdocument eq true and filename eq '" + encodeURIComponent(filename.replace(/'/g, "''")) + "'").then(function (r) {
      var existing = (r.value || [])[0];
      if (existing) return send("PATCH", "annotations(" + existing.annotationid + ")", { documentbody: body64 });
      return send("POST", "annotations", {
        subject: filename, filename: filename, mimetype: "application/pdf", documentbody: body64, isdocument: true,
        "objectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")"
      });
    });
  }

  /* ------------------------------------------------------------- the email */
  function findOrMakeContact(vendor) {
    var addr = flat(vendor.crf9c_salescontactemail), vname = flat(vendor.crf9c_newcolumn);
    return getJson("contacts?$select=contactid&$filter=emailaddress1 eq '" + addr.replace(/'/g, "''") + "'&$top=1").then(function (r) {
      if (r.value && r.value.length) return r.value[0].contactid;
      var name = flat(vendor.crf9c_salescontactname), first = "", last = "";
      if (name) { var p = name.split(" "); last = p.pop(); first = p.join(" "); }
      if (!last) last = vname || addr;
      var payload = { lastname: last, emailaddress1: addr, jobtitle: vname,
        description: "Vendor sales contact for " + vname + ". Created by SiteLap when a purchase order was cancelled." };
      if (first) payload.firstname = first;
      return send("POST", "contacts", payload).then(idFromHeader);
    });
  }

  function pmOfJob(poId) {
    return getJson("crf9c_purchases(" + poId + ")?$select=_crf9c_job_value").then(function (p) {
      var jobId = p._crf9c_job_value;
      if (!jobId) return null;
      return getJson("crf9c_jobs(" + jobId + ")?$select=_crf9c_projectmanager_value").then(function (j) { return j._crf9c_projectmanager_value || null; });
    }).catch(function () { return null; });
  }

  function draftEmail(poId, g, pdf, reason, byName) {
    var d = g;
    var subject = "CANCELLED - " + window.APEXSendVendor.subjectOf(d);
    var po = d.po || {};
    var num = flat(po.crf9c_newcolumn);
    var html =
      "<p>Hello,</p>" +
      "<p>Please <b>cancel purchase order " + esc(num) + "</b> (Rev " + esc(po.crf9c_rev == null ? 0 : po.crf9c_rev) + "). " +
      "Please do not proceed with, or ship, anything on this order.</p>" +
      "<p>Reason: " + esc(reason) + "</p>" +
      "<p>The cancelled PO sheet is attached. Please reply to confirm that you have cancelled the order and that nothing further will be shipped or invoiced against it.</p>" +
      "<p>Thank you,<br>" + esc(byName) + "<br>APEX Manufactured Solutions</p>";
    return Promise.all([findOrMakeContact(d.vendor), pmOfJob(poId)]).then(function (r) {
      var contactId = r[0], pmId = r[1];
      var cc = [QUEUE_PURCHASING], users = [ANNIE, TIAGO];
      if (pmId && users.indexOf(pmId) === -1) users.push(pmId);
      var parties = [
        { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 1 },
        { "partyid_contact@odata.bind": "/contacts(" + contactId + ")", participationtypemask: 2 },
        { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 3 }
      ];
      users.forEach(function (u) { parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + u + ")", participationtypemask: 3 }); });
      return send("POST", "emails", {
        subject: subject, description: html, directioncode: true,
        "regardingobjectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")",
        email_activity_parties: parties
      }).then(function (hdr) {
        var emailId = idFromHeader(hdr);
        if (!emailId) throw new Error("the draft was created but its id could not be read");
        return send("POST", "activitymimeattachments", {
          "objectid_activitypointer@odata.bind": "/activitypointers(" + emailId + ")",
          objecttypecode: "email", filename: pdf.filename, mimetype: "application/pdf", body: b64FromBytes(pdf.bytes)
        }).then(function () { return emailId; });
      });
    });
  }

  /* BOM purchase status. The Maintain BOM Purchase Status flow recalculates a BOM line
     from the purchase line's CURRENT link, so a link cleared before the flow has run
     leaves the old BOM line stale (1103-016, 24 Nov). Wait until the BOM line shows
     what the live linked lines add up to, then it is safe to clear the links. */
  function expectedPurchased(bomId) {
    return getJson("crf9c_purchaselineitems?$select=crf9c_qty&$filter=_crf9c_bomlineitem_value eq " + bomId +
                   " and statecode eq 0 and crf9c_status ne " + LINE.CANCELLED + " and crf9c_status ne " + LINE.RETURNED + "&$top=500")
      .then(function (r) { return (r.value || []).reduce(function (a, l) { return a + (Number(l.crf9c_qty) || 0); }, 0); });
  }
  function waitForBom(bomId) {
    return expectedPurchased(bomId).then(function (want) {
      var tries = 0;
      function step() {
        return getJson("crf9c_bomlineitems(" + bomId + ")?$select=crf9c_purchased_qty").then(function (b) {
          if (Math.abs(Number(b.crf9c_purchased_qty || 0) - want) < 0.000001) return true;
          if (++tries >= 20) return false;
          return new Promise(function (ok) { setTimeout(ok, 2000); }).then(step);
        });
      }
      return step();
    });
  }

  /* ------------------------------------------------------------- the run */
  function run(primaryControl) {
    var c;
    try { c = context(primaryControl); } catch (e) { return alertDialog(e.message); }
    var poId = c.id, info, choice, pdf, g = null, notes = [], failures = [], changed = false, cancelledIds = [], bomMap = {};
    var byName = "";
    try { byName = Xrm.Utility.getGlobalContext().userSettings.userName || ""; } catch (e) {}

    Xrm.Utility.showProgressIndicator("Checking the purchase order...");
    return preflight(poId).then(function (i) {
      info = i;
      Xrm.Utility.closeProgressIndicator();
      if (info.problems.length) { return alertDialog(info.problems.join("\n\n")).then(function () { return "STOP"; }); }
      return askDialog(info).then(function (ch) { choice = ch; return ch ? "GO" : "STOP"; });
    }).then(function (go) {
      if (go !== "GO") return null;
      Xrm.Utility.showProgressIndicator("Building the cancelled PO sheet...");
      var wantEmail = choice.email;
      /* Everything that can fail BEFORE a change is made happens first. */
      var prep = buildCancelledPdf(poId).then(function (p) { pdf = p; });
      if (wantEmail) {
        prep = prep.then(function () { return loadScript(VENDOR_JS, "APEXSendVendor"); })
          .then(function () { return window.APEXSendVendor.gather(poId); })
          .then(function (gg) {
            g = gg;
            if (!g.vendor) throw new Error("This purchase order has no vendor, so the email cannot be drafted. Untick the email box and try again.");
            if (!EMAIL_RE.test(flat(g.vendor.crf9c_salescontactemail))) {
              throw new Error(flat(g.vendor.crf9c_newcolumn) + " has no usable sales contact email on the vendor record. Fix the vendor, or untick the email box and cancel without a draft. Nothing has been changed.");
            }
          });
      }
      return prep.then(function () {
        Xrm.Utility.closeProgressIndicator();
        Xrm.Utility.showProgressIndicator("Cancelling the purchase order...");
        /* 1. the header, stage and status together */
        return send("PATCH", "crf9c_purchases(" + poId + ")", { crf9c_postage: STAGE.CANCELLED, crf9c_status: PO_STATUS_CANCELLED });
      }).then(function () {
        changed = true;
        /* 2. the lines */
        var targets = info.openLines;
        var chain = Promise.resolve(), done = 0, cleared = 0, skippedLinks = 0, late = {};
        targets.forEach(function (l) {
          chain = chain.then(function () {
            return send("PATCH", "crf9c_purchaselineitems(" + l.crf9c_purchaselineitemid + ")", { crf9c_status: LINE.CANCELLED })
              .then(function () { done++; cancelledIds.push(l.crf9c_purchaselineitemid); })
              .catch(function (e) { failures.push("line " + l.crf9c_purchaselineitemid.slice(0, 8) + ": " + e.message); });
          });
        });
        if (choice.clearBom) {
          /* Cancel first, let the BOM flow recalculate while it can still follow the link, then clear. */
          var bomIds = [];
          targets.forEach(function (l) { var b = l._crf9c_bomlineitem_value; if (b && bomIds.indexOf(b) === -1) bomIds.push(b); });
          chain = chain.then(function () {
            return Promise.all(bomIds.map(function (id) { return waitForBom(id).then(function (ok) { if (!ok) late[id] = true; }); }));
          });
          info.linkedLines.forEach(function (l) {
            chain = chain.then(function () {
              if (late[l._crf9c_bomlineitem_value]) { skippedLinks++; return null; }
              return fetch(API + "crf9c_purchaselineitems(" + l.crf9c_purchaselineitemid + ")/crf9c_BOMLineItem/$ref", { method: "DELETE", headers: H })
                .then(function (r) { if (!r.ok) throw new Error("status " + r.status); cleared++; bomMap[l.crf9c_purchaselineitemid] = l._crf9c_bomlineitem_value; })
                .catch(function (e) { failures.push("BOM link on " + l.crf9c_purchaselineitemid.slice(0, 8) + ": " + e.message); });
            });
          });
        }
        return chain.then(function () {
          notes.push(done + " line(s) cancelled" + (choice.clearBom ? ", " + cleared + " BOM link(s) cleared" : ""));
          if (skippedLinks) failures.push(skippedLinks + " BOM link(s) were left in place because the BOM purchase status had not updated after 40 seconds; clear them later, once the BOM status is right");
        });
      }).then(function () {
        /* 3. the reason, on its own so a field-length error cannot undo the cancel */
        return send("PATCH", "crf9c_purchases(" + poId + ")", { crf9c_reasonforchange: ("Cancelled " + today() + ": " + choice.reason).slice(0, 450) })
          .catch(function (e) { failures.push("Reason for Change field: " + e.message + " (the reason is still in the note and email)"); });
      }).then(function () {
        /* 4. the PDF on the PO and an audit note */
        return filePdf(poId, pdf.filename, pdf.bytes).then(function () { notes.push("cancelled PDF filed on the PO"); })
          .catch(function (e) { failures.push("filing the PDF: " + e.message); });
      }).then(function () {
        var text = "CANCELLED " + today() + " by " + (byName || "a user") + ". Reason: " + choice.reason + ". " +
          cancelledIds.length + " open line(s) cancelled. " +
          (choice.clearBom ? "BOM links cleared." : "BOM links kept.") +
          " To undo, use Reinstate to Draft. DATA:" + JSON.stringify({ lines: cancelledIds, bom: bomMap });
        return send("POST", "annotations", { subject: "PO cancelled", notetext: text, "objectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")" })
          .catch(function (e) { failures.push("audit note: " + e.message); });
      }).then(function () {
        /* 5. the email draft, never sent */
        if (!choice.email) return null;
        Xrm.Utility.closeProgressIndicator();
        Xrm.Utility.showProgressIndicator("Drafting the vendor email...");
        return draftEmail(poId, g, pdf, choice.reason, byName)
          .then(function (emailId) { notes.push("vendor email drafted (not sent)"); return emailId; })
          .catch(function (e) { failures.push("vendor email draft: " + e.message + ". The PO is cancelled; draft the email by hand."); return null; });
      });
    }).then(function (emailId) {
      try { Xrm.Utility.closeProgressIndicator(); } catch (e) {}
      if (!choice) return null;
      try { primaryControl.data.refresh(false); } catch (e) {}
      var msg = "PO " + flat(info.po.crf9c_newcolumn) + " is Cancelled.\n\n- " + notes.join("\n- ");
      if (failures.length) msg += "\n\nThese steps did not complete:\n- " + failures.join("\n- ");
      return alertDialog(msg).then(function () {
        if (emailId) {
          return Xrm.Navigation.openForm({ entityName: "email", entityId: emailId }).catch(function () {});
        }
      });
    }).catch(function (e) {
      try { Xrm.Utility.closeProgressIndicator(); } catch (x) {}
      var base = (e && e.message) || "Something went wrong.";
      return alertDialog(base + (changed ? "\n\nThe PO header is already Cancelled. Check its timeline and lines before trying again." : "\n\nNothing has been changed."));
    });
  }


  /* ------------------------------------------------------------ reinstate */
  var DRAFT_TITLE = "Reinstate to Draft";

  function parseData(text) {
    var m = /DATA:(\{.*\})\s*$/.exec(String(text || ""));
    if (!m) return null;
    try { var d = JSON.parse(m[1]); return { lines: d.lines || [], bom: d.bom || {} }; } catch (e) { return null; }
  }

  /* Brings a Cancelled PO back to Draft. Only the lines the Cancel PO command
     cancelled are re-opened (it records their ids in its "PO cancelled" note),
     so a line cancelled earlier for another reason stays cancelled. Approved is
     reset and the Order Confirmation Date cleared because the PO Status Engine
     derives Status from them: a PO left flagged Approved would flip straight back
     to Approved. Status is set to Pending Approval, which is what the engine gives
     an unapproved PO. */
  function reinstate(primaryControl) {
    var c;
    try { c = context(primaryControl); } catch (e) { return alertDialog(e.message, DRAFT_TITLE); }
    var poId = c.id, plan = null, notes = [], failures = [], changed = false;
    var byName = "";
    try { byName = Xrm.Utility.getGlobalContext().userSettings.userName || ""; } catch (e) {}

    Xrm.Utility.showProgressIndicator("Checking the purchase order...");
    return Promise.all([
      getJson("crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn,crf9c_postage,crf9c_reasonforchange,crf9c_sent_to_vendor_on,statecode"),
      getJson("annotations?$select=notetext,createdon&$filter=_objectid_value eq " + poId + " and subject eq 'PO cancelled'&$orderby=createdon desc&$top=1"),
      getJson("crf9c_purchaselineitems?$select=crf9c_purchaselineitemid,crf9c_status&$filter=_crf9c_po_value eq " + poId + " and statecode eq 0&$top=500")
    ]).then(function (r) {
      Xrm.Utility.closeProgressIndicator();
      var po = r[0], note = (r[1].value || [])[0], lines = r[2].value || [];
      if (po.statecode !== 0) return alertDialog("This purchase order is inactive, so it cannot be reinstated here.", DRAFT_TITLE).then(function () { return null; });
      if (po.crf9c_postage !== STAGE.CANCELLED) return alertDialog("This purchase order is not Cancelled.", DRAFT_TITLE).then(function () { return null; });
      var data = note ? parseData(note.notetext) : null;
      var cancelledNow = {};
      lines.forEach(function (l) { if (l.crf9c_status === LINE.CANCELLED) cancelledNow[l.crf9c_purchaselineitemid] = true; });
      var toOpen = data ? data.lines.filter(function (id) { return cancelledNow[id]; }) : [];
      var leftCancelled = Object.keys(cancelledNow).length - toOpen.length;
      var bomIds = data ? toOpen.filter(function (id) { return data.bom[id]; }) : [];
      plan = { po: po, toOpen: toOpen, bomMap: data ? data.bom : {} };
      var text = "Bring PO " + flat(po.crf9c_newcolumn) + " back to Draft so it can be edited and issued again?\n\n";
      if (data) {
        text += "- " + toOpen.length + " line(s) cancelled by Cancel PO will be re-opened\n";
        if (bomIds.length) text += "- " + bomIds.length + " BOM link(s) will be put back\n";
        if (leftCancelled > 0) text += "- " + leftCancelled + " line(s) were cancelled separately and stay Cancelled\n";
      } else {
        text += "- No Cancel PO record was found on this PO, so its lines are left as they are (" + leftCancelled + " Cancelled). Re-open them by hand if needed.\n";
      }
      text += "- Stage becomes Draft, Approved is reset to No and the Order Confirmation Date is cleared, so it has to be approved again\n";
      if (po.crf9c_sent_to_vendor_on) text += "\nThe vendor was already sent this PO, so issuing it again will make a new revision.";
      return Xrm.Navigation.openConfirmDialog({ title: DRAFT_TITLE, text: text, confirmButtonLabel: DRAFT_TITLE, cancelButtonLabel: "Not now" })
        .then(function (res) { return res && res.confirmed ? "GO" : null; });
    }).then(function (go) {
      if (go !== "GO") return null;
      Xrm.Utility.showProgressIndicator("Reinstating the purchase order...");
      var fields = { crf9c_postage: STAGE.DRAFT, crf9c_status: 241490000, crf9c_approved: false, crf9c_orderconfirmationdate: null };
      if (/^Cancelled /.test(String(plan.po.crf9c_reasonforchange || ""))) fields.crf9c_reasonforchange = null;
      return send("PATCH", "crf9c_purchases(" + poId + ")", fields).then(function () {
        changed = true;
        var chain = Promise.resolve(), opened = 0, restored = 0;
        plan.toOpen.forEach(function (id) {
          chain = chain.then(function () {
            var body = { crf9c_status: LINE.OPEN };
            var bomId = plan.bomMap[id];
            if (bomId) body["crf9c_BOMLineItem@odata.bind"] = "/crf9c_bomlineitems(" + bomId + ")";
            return send("PATCH", "crf9c_purchaselineitems(" + id + ")", body)
              .then(function () { opened++; if (bomId) restored++; })
              .catch(function (e) { failures.push("line " + id.slice(0, 8) + ": " + e.message); });
          });
        });
        return chain.then(function () { notes.push(opened + " line(s) re-opened" + (restored ? ", " + restored + " BOM link(s) restored" : "")); });
      }).then(function () {
        var text = "REINSTATED to Draft " + today() + " by " + (byName || "a user") + ". " + notes.join("; ") + ".";
        return send("POST", "annotations", { subject: "PO reinstated", notetext: text, "objectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")" })
          .catch(function (e) { failures.push("audit note: " + e.message); });
      }).then(function () { return "DONE"; });
    }).then(function (done) {
      try { Xrm.Utility.closeProgressIndicator(); } catch (e) {}
      if (done !== "DONE") return null;
      try { primaryControl.data.refresh(false); } catch (e) {}
      var msg = "PO " + flat(plan.po.crf9c_newcolumn) + " is back to Draft.\n\n- " + notes.join("\n- ");
      if (failures.length) msg += "\n\nThese steps did not complete:\n- " + failures.join("\n- ");
      return alertDialog(msg, DRAFT_TITLE);
    }).catch(function (e) {
      try { Xrm.Utility.closeProgressIndicator(); } catch (x) {}
      var base = (e && e.message) || "Something went wrong.";
      return alertDialog(base + (changed ? "\n\nThe PO is already back at Draft. Check its lines before trying again." : "\n\nNothing has been changed."), DRAFT_TITLE);
    });
  }

  window.APEXCancelPO = { run: run, reinstate: reinstate, _watermark: watermark, _preflight: preflight, _waitForBom: waitForBom };
})();
