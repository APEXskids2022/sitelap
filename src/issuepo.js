/*  APEX SiteLap Blue — PO issuance commands
 *  Web resource: crf9c_/issuepo.js
 *  Commands on the Purchase main form (all take PrimaryControl):
 *      APEXIssuePO.issue     Issue PO for Approval
 *      APEXIssuePO.approve   Mark Approved
 *      APEXIssuePO.confirm   Mark Confirmed
 *
 *  Stages 3, 4 and 5 of the issuance flow. Stage 1 is the default on create and
 *  stage 2 is Preview PO, which writes nothing.
 *
 *  The PO sheet itself is not duplicated here — this loads crf9c_/previewpo.js
 *  and uses APEXPOSheet and APEXPreviewPO from it, so there is exactly one copy
 *  of the generator in the environment and one place to change it.
 */
(function () {
  "use strict";

  var STAGE = {
    DRAFT: 241490000,
    ISSUED: 241490001,
    APPROVED: 241490002,
    CONFIRMED: 241490003,
    CANCELLED: 241490004
  };
  var STAGE_NAME = {};
  STAGE_NAME[STAGE.DRAFT] = "Draft";
  STAGE_NAME[STAGE.ISSUED] = "Issued for Approval";
  STAGE_NAME[STAGE.APPROVED] = "Approved";
  STAGE_NAME[STAGE.CONFIRMED] = "Confirmed";
  STAGE_NAME[STAGE.CANCELLED] = "Cancelled";

  /* crf9c_status carries two things at once: four values that duplicate PO Stage
     (Pending Approval, Approved, Confirmed, Cancelled) and three that are about
     receiving. The commands keep the first four in step with the stage so the
     two never disagree on screen — and never touch the second three, because a
     receiving state is real information that cannot be reconstructed, where an
     approval state can. */
  var STATUS = {
    PENDING: 241490000,
    APPROVED: 241490001,
    PARTIALLY_RECEIVED: 241490002,
    FULLY_RECEIVED: 241490003,
    CANCELLED: 241490004,
    CONFIRMED: 241490005,
    MISSING_DOCS: 241490006
  };
  var RECEIVING = [STATUS.PARTIALLY_RECEIVED, STATUS.FULLY_RECEIVED, STATUS.MISSING_DOCS];

  function statusUpdate(current, wanted) {
    if (RECEIVING.indexOf(current) !== -1) return {};   /* receiving wins */
    return { crf9c_status: wanted };
  }

  var API = "/api/data/v9.2/";
  var SHEET = "/WebResources/crf9c_/previewpo.js";

  /* ---------------------------------------------------------------- helpers */

  function alertDialog(title, text) {
    return Xrm.Navigation.openAlertDialog({ title: title, text: text },
                                          { height: 260, width: 520 });
  }

  function confirmDialog(title, text, ok) {
    return Xrm.Navigation.openConfirmDialog(
      { title: title, text: text, confirmButtonLabel: ok, cancelButtonLabel: "Cancel" },
      { height: 340, width: 560 }
    ).then(function (r) { return !!(r && r.confirmed); });
  }

  function loadSheet() {
    if (window.APEXPOSheet && window.APEXPreviewPO) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = SHEET;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("the PO sheet web resource did not load")); };
      document.head.appendChild(s);
    });
  }

  function getJson(url) {
    return fetch(url, { headers: { Accept: "application/json",
      "OData-MaxVersion": "4.0", "OData-Version": "4.0" } })
      .then(function (r) {
        if (!r.ok) return r.json().then(function (j) {
          throw new Error((j.error && j.error.message) || ("HTTP " + r.status));
        });
        return r.json();
      });
  }

  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
           String(d.getDate()).padStart(2, "0");
  }

  function bytesFromB64(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function b64FromBytes(bytes) {
    var s = "", C = 0x8000;
    for (var i = 0; i < bytes.length; i += C) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + C));
    }
    return btoa(s);
  }

  /* A package carries the PO number and _REV<n>. Never merge one into itself. */
  function looksLikePackage(name, poNumber) {
    if (!poNumber) return false;
    var n = String(name).toUpperCase();
    return n.indexOf("PO ") === 0 &&
           n.indexOf(String(poNumber).toUpperCase()) >= 0 &&
           /_REV\d+\.PDF$/.test(n);
  }

  /* ------------------------------------------------------------- attachments */

  /* PDFs attached to this PO, in filename order.
   *
   * Filename order is the agreed merge order (27 Sep) and it works because APEX's
   * own naming sorts correctly on its own — 1102-00-NDE-101/102/103 ahead of
   * 1102-06-STR-100/101/104. localeCompare with numeric:true so STR-9 sorts
   * before STR-10 rather than after it.
   */
  function loadAttachments(poId, poNumber) {
    return getJson(API + "annotations?$select=annotationid,filename,mimetype,filesize" +
                   "&$filter=_objectid_value eq " + poId + " and isdocument eq true")
      .then(function (r) {
        return (r.value || [])
          .filter(function (n) {
            var name = String(n.filename || "");
            if (!/\.pdf$/i.test(name) && n.mimetype !== "application/pdf") return false;
            if (looksLikePackage(name, poNumber)) return false;   /* a previous package */
            return true;
          })
          .sort(function (a, b) {
            return String(a.filename).localeCompare(String(b.filename),
                                                    undefined, { numeric: true, sensitivity: "base" });
          });
      });
  }

  /* ----------------------------------------------------------------- package */

  /* The PO sheet followed by each attachment's pages.
   *
   * The sheet is built first and complete — side stamp and "Page N of M" are
   * already on it — so the attachments come through untouched. That is
   * deliberate: the page numbers count the PO, not the package, and APEX's
   * drawings are not stamped, which is how the Access original behaved.
   */
  function buildPackage(pdfLib, sheetBytes, attachments) {
    /* Every attachment is fetched at once, then merged in order.
     *
     * Fetching them one at a time was most of the wait — eight round trips of up
     * to 800 KB, each waiting on the last. The merge itself still runs in
     * sequence because the page order is the whole point. */
    return Promise.all(attachments.map(function (att) {
      return getJson(API + "annotations(" + att.annotationid + ")?$select=documentbody")
        .then(function (row) { return { att: att, b64: row.documentbody }; })
        .catch(function (e) { return { att: att, err: (e && e.message) || "could not be read" }; });
    })).then(function (loaded) {
      return pdfLib.PDFDocument.load(sheetBytes).then(function (pkg) {
        var chain = Promise.resolve();
        var failed = [];
        loaded.forEach(function (item) {
          chain = chain.then(function () {
            /* A PDF that will not merge is named, never silently dropped. */
            if (item.err) { failed.push(item.att.filename + " — " + item.err); return; }
            return pdfLib.PDFDocument.load(bytesFromB64(item.b64), { ignoreEncryption: true })
              .then(function (src) { return pkg.copyPages(src, src.getPageIndices()); })
              .then(function (pages) { pages.forEach(function (p) { pkg.addPage(p); }); })
              .catch(function (e) {
                failed.push(item.att.filename + " — " + ((e && e.message) || "could not be merged"));
              });
          });
        });
        return chain.then(function () {
          /* Object streams cost real time on a document this size and buy
             nothing a vendor will notice. */
          return pkg.save({ useObjectStreams: false }).then(function (bytes) {
            return { bytes: bytes, failed: failed, pages: pkg.getPageCount() };
          });
        });
      });
    });
  }

  /* --------------------------------------------------------------- filing */

  /* Files the package as a note. A package for the same rev replaces the one
   * already there — re-issuing within a round supersedes rather than piles up —
   * while packages from earlier revs stay, which is what retention cares about.
   */
  function filePackage(poId, filename, bytes) {
    return getJson(API + "annotations?$select=annotationid&$filter=_objectid_value eq " +
                   poId + " and isdocument eq true and filename eq '" +
                   encodeURIComponent(filename) + "'")
      .then(function (r) {
        var existing = (r.value || [])[0];
        var body = {
          subject: filename, filename: filename, mimetype: "application/pdf",
          documentbody: b64FromBytes(bytes), isdocument: true
        };
        var H = { "Content-Type": "application/json", "OData-MaxVersion": "4.0",
                  "OData-Version": "4.0", Accept: "application/json" };
        if (existing) {
          return fetch(API + "annotations(" + existing.annotationid + ")",
            { method: "PATCH", headers: H,
              body: JSON.stringify({ documentbody: body.documentbody }) })
            .then(function (res) { return { replaced: true, ok: res.ok, status: res.status }; });
        }
        body["objectid_crf9c_purchase@odata.bind"] = "/crf9c_purchases(" + poId + ")";
        return fetch(API + "annotations", { method: "POST", headers: H, body: JSON.stringify(body) })
          .then(function (res) { return { replaced: false, ok: res.ok, status: res.status }; });
      });
  }

  /* Files the revision baseline (see previewpo.js) as a note. One per rev; a
     second Mark Confirmed at the same rev replaces it. */
  function fileBaseline(poId, filename, json) {
    var H = { "Content-Type": "application/json", "OData-MaxVersion": "4.0",
              "OData-Version": "4.0", Accept: "application/json" };
    var b64 = b64FromBytes(new TextEncoder().encode(json));
    return getJson(API + "annotations?$select=annotationid&$filter=_objectid_value eq " +
                   poId + " and isdocument eq true and filename eq '" +
                   encodeURIComponent(filename) + "'")
      .then(function (r) {
        var existing = (r.value || [])[0];
        if (existing) {
          return fetch(API + "annotations(" + existing.annotationid + ")",
            { method: "PATCH", headers: H, body: JSON.stringify({ documentbody: b64 }) });
        }
        return fetch(API + "annotations", { method: "POST", headers: H, body: JSON.stringify({
          subject: filename, filename: filename, mimetype: "application/json",
          documentbody: b64, isdocument: true,
          "objectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")"
        }) });
      })
      .then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
      });
  }

  /* Saves what the vendor is confirming, so the next rev can show what changed.
     Resolves to null when saved, or a short reason when not — a failure here must
     never stop the confirmation itself, only the highlighting one rev later. */
  function saveBaseline(c) {
    return loadSheet()
      .then(function () { return window.APEXPreviewPO.loadPO(c.id); })
      .then(function (data) {
        var name = window.APEXPreviewPO.baselineName(data.po.number, data.po.rev);
        return fileBaseline(c.id, name, JSON.stringify(window.APEXPOSheet.snapshot(data)));
      })
      .then(function () { return null; })
      .catch(function (e) { return (e && e.message) || "unexpected error"; });
  }

  function download(bytes, filename) {
    var url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    var a = document.createElement("a");
    a.href = url; a.download = filename; a.style.display = "none";
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function setFields(poId, fields) {
    return fetch(API + "crf9c_purchases(" + poId + ")", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "OData-MaxVersion": "4.0",
                 "OData-Version": "4.0", Accept: "application/json" },
      body: JSON.stringify(fields)
    }).then(function (res) {
      if (!res.ok) {
        return res.json().then(function (j) {
          throw new Error((j.error && j.error.message) || ("HTTP " + res.status));
        });
      }
    });
  }

  /* ------------------------------------------------------------------ guards */

  function context(formCtx) {
    if (!formCtx || !formCtx.data || !formCtx.data.entity) {
      throw new Error("Open a purchase order first.");
    }
    var idRaw = formCtx.data.entity.getId();
    if (!idRaw) throw new Error("Save this purchase order first.");
    if (formCtx.data.entity.getIsDirty && formCtx.data.entity.getIsDirty()) {
      throw new Error("This purchase order has unsaved changes.\n\nSave it first — " +
                      "otherwise the package is built from what is stored, not what is on screen.");
    }
    var attr = function (n) { var a = formCtx.getAttribute(n); return a ? a.getValue() : null; };
    return {
      id: idRaw.replace(/[{}]/g, ""),
      stage: attr("crf9c_postage"),
      status: attr("crf9c_status"),
      rev: attr("crf9c_rev"),
      reason: attr("crf9c_reasonforchange"),
      number: attr("crf9c_newcolumn"),
      ctx: formCtx
    };
  }

  /* -------------------------------------------------------------- stage 3 */

  /* A PO the vendor has been sent but has not confirmed is also revised by a change (19 Oct 2026, 1110-011): the line to the vendor is what makes a change a revision. */
  function sentOf(pc) {
    try {
      var c0 = context(pc);
      return getJson(API + "crf9c_purchases(" + c0.id + ")?$select=crf9c_sent_to_vendor_on").then(function (r) { return !!(r && r.crf9c_sent_to_vendor_on); }, function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }
  function issue(primaryControl) { return sentOf(primaryControl).then(function (s) { return issueCore(primaryControl, s); }); }
  function downloadPackage(primaryControl) { return sentOf(primaryControl).then(function (s) { return downloadCore(primaryControl, s); }); }

  function issueCore(primaryControl, sent) {
    var c;
    try { c = context(primaryControl); }
    catch (e) { return alertDialog("Issue PO for Approval", e.message); }

    if (c.stage === STAGE.CANCELLED) {
      return alertDialog("Issue PO for Approval",
        "This purchase order is Cancelled. Move it out of Cancelled before issuing it.");
    }

    /* Re-issuing something the vendor has already confirmed is a new revision.
       Approval on its own never bumps the rev — the line to the vendor is what
       does, which is Annie's rule from 27 Sep. */
    var reissue = (c.stage === STAGE.CONFIRMED) || !!sent;
    var why = (c.stage === STAGE.CONFIRMED) ? "is Confirmed" : "has already been sent to the vendor";
    var nextRev = reissue ? String(Number(c.rev || 0) + 1) : String(c.rev == null ? 0 : c.rev);

    if (reissue && !String(c.reason || "").trim()) {
      return alertDialog("Issue PO for Approval",
        "This purchase order " + why + ", so re-issuing it creates Rev " + nextRev + ".\n\n" +
        "Fill in Reason for Change on the Revision History tab first, then issue it.");
    }

    var ask = reissue
      ? ("This PO " + why + ". Re-issuing it will:\n\n" +
         "   •  raise it to Rev " + nextRev + "\n" +
         "   •  clear the approval, the order confirmation date and the sent-to-vendor record\n" +
         "   •  set the stage back to Issued for Approval\n\n" +
         "The Rev " + c.rev + " package stays on the record.")
      : ("Build the PO package and set the stage to Issued for Approval.\n\n" +
         "The package is the PO sheet followed by the attached PDFs, in filename order. " +
         "It is filed on this record and downloaded.");

    return confirmDialog("Issue PO for Approval", ask, reissue ? "Re-issue" : "Issue")
      .then(function (yes) {
        if (!yes) return null;
        return run(c, {
          title: "Issue PO for Approval",
          audience: "approval",
          rev: nextRev,
          fields: Object.assign(
            reissue
              ? { crf9c_postage: STAGE.ISSUED, crf9c_rev: nextRev, crf9c_revdate: today(), crf9c_orderconfirmationdate: null, crf9c_sent_to_vendor_on: null, crf9c_sent_to_vendor_via: null }
              : { crf9c_postage: STAGE.ISSUED },
            statusUpdate(c.status, STATUS.PENDING)),
          done: reissue
            ? "Issued for approval at Rev " + nextRev + "."
            : "Issued for approval."
        });
      });
  }

  /* -------------------------------------------------------------- stage 4 */

  function approve(primaryControl) {
    var c;
    try { c = context(primaryControl); }
    catch (e) { return alertDialog("Mark Approved", e.message); }

    if (c.stage !== STAGE.ISSUED) {
      return alertDialog("Mark Approved",
        "Only a purchase order that is Issued for Approval can be marked Approved.\n\n" +
        "This one is " + (STAGE_NAME[c.stage] || "not in the issuance flow") + ".");
    }

    return confirmDialog("Mark Approved",
      "Set the stage to Approved and rebuild the package at Rev " +
      (c.rev == null ? 0 : c.rev) + ".\n\n" +
      "The package is filed on this record and downloaded, ready to send to the vendor.",
      "Mark Approved")
      .then(function (yes) {
        if (!yes) return null;
        return run(c, {
          title: "Mark Approved",
          rev: String(c.rev == null ? 0 : c.rev),
          fields: Object.assign({ crf9c_postage: STAGE.APPROVED },
                                statusUpdate(c.status, STATUS.APPROVED)),
          done: "Approved."
        }).then(function (res) {
          /* The baseline is what the next revision is compared against, so it is saved at approval (what the vendor receives), not only at Confirmed. */
          return getJson(API + "crf9c_purchases(" + c.id + ")?$select=crf9c_postage").then(function (p) {
            if (!p || p.crf9c_postage !== STAGE.APPROVED) return res;
            return saveBaseline(c).then(function (err) {
              if (err) return alertDialog("Mark Approved", "The PO is approved, but the change baseline could not be saved: " + err + "\n\nThe next revision will not show change highlighting until a baseline exists. Tell Annie.");
              return res;
            });
          }).catch(function () { return res; });
        });
      });
  }

  /* -------------------------------------------------------------- stage 5 */

  function confirm(primaryControl) {
    var c;
    try { c = context(primaryControl); }
    catch (e) { return alertDialog("Mark Confirmed", e.message); }

    if (c.stage !== STAGE.APPROVED && c.stage !== STAGE.ISSUED) {
      return alertDialog("Mark Confirmed",
        "Only a purchase order that is Issued for Approval or Approved can be marked " +
        "Confirmed.\n\nThis one is " + (STAGE_NAME[c.stage] || "not in the issuance flow") + ".");
    }

    return confirmDialog("Mark Confirmed",
      "Record that the vendor has confirmed this purchase order.\n\n" +
      "No document is produced. After this, any change to the PO should go out as a " +
      "revision — set Reason for Change and use Issue PO for Approval again.",
      "Mark Confirmed")
      .then(function (yes) {
        if (!yes) return null;
        Xrm.Utility.showProgressIndicator("Marking confirmed…");
        var baselineErr = null;
        return saveBaseline(c)
          .then(function (err) {
            baselineErr = err;
            return setFields(c.id, Object.assign({ crf9c_postage: STAGE.CONFIRMED, crf9c_acknowledged: true, crf9c_orderconfirmationdate: today() },
                                            statusUpdate(c.status, STATUS.CONFIRMED)));
          })
          .then(function () {
            Xrm.Utility.closeProgressIndicator();
            var note = baselineErr
              ? "\n\nThe Rev " + (c.rev == null ? 0 : c.rev) + " baseline could not be saved (" + baselineErr +
                "). The next revision will print without change highlighting."
              : "\n\nRev " + (c.rev == null ? 0 : c.rev) + " saved as the baseline for change highlighting.";
            return alertDialog("Mark Confirmed", "Confirmed." + note).then(function () {
              try { c.ctx.data.refresh(false); } catch (e) { /* the form catches up */ }
            });
          })
          .catch(function (e) {
            Xrm.Utility.closeProgressIndicator();
            return alertDialog("Mark Confirmed",
              "Stage not changed.\n\n" + ((e && e.message) || "Unexpected error"));
          });
      });
  }

  /* ------------------------------------------------- build, file, download */

  function run(c, plan) {
    Xrm.Utility.showProgressIndicator("Building the PO package…");
    var highlight = "";      /* what the closing message says about change highlighting */

    return loadSheet()
      .then(function () {
        return Promise.all([
          window.APEXPreviewPO.loadAssets(),
          window.APEXPreviewPO.loadPO(c.id),
          loadAttachments(c.id, c.number)
        ]);
      })
      .then(function (all) {
        var assets = all[0], data = all[1], attachments = all[2];
        if (!data.lines.length) {
          throw new Error("This purchase order has no line items, so there is nothing to issue.");
        }
        /* The sheet must carry the rev this action is producing, not the one
           still on the record — the field is not written until afterwards. */
        data.po.rev = plan.rev;
        data.audience = plan.audience || "vendor";   /* the approval copy carries the Changes page */
        if (plan.fields.crf9c_revdate) data.po.revdate = plan.fields.crf9c_revdate;

        var filename = window.APEXPOSheet.filenameFor(data);
        /* From Rev 1 on, print against what the vendor last confirmed. Issue and
           Approve both use the same baseline, so internal edits made while a rev
           is going through approval never show up as their own changes. */
        return window.APEXPreviewPO.loadBaseline(c.id, data.po.number, plan.rev)
          .then(function (baseline) {
            data.prior = baseline;
            if (Number(plan.rev) >= 1) {
              highlight = baseline
                ? "   changes from Rev " + (Number(plan.rev) - 1) + " shown in red\n"
                : "   NO change highlighting: Rev " + (Number(plan.rev) - 1) +
                  " was never saved as a baseline on this record\n";
            }
            return window.APEXPOSheet.build(data, assets);
          })
          .then(function (sheetBytes) {
            if (!attachments.length) {
              return { bytes: sheetBytes, failed: [], pages: null, filename: filename, merged: 0 };
            }
            return buildPackage(assets.pdfLib, sheetBytes, attachments)
              .then(function (pkg) {
                pkg.filename = filename;
                pkg.merged = attachments.length - pkg.failed.length;
                return pkg;
              });
          });
      })
      .then(function (pkg) {
        return filePackage(c.id, pkg.filename, pkg.bytes).then(function (filed) {
          return setFields(c.id, plan.fields).then(function () {
            download(pkg.bytes, pkg.filename);
            return { pkg: pkg, filed: filed };
          });
        });
      })
      .then(function (r) {
        Xrm.Utility.closeProgressIndicator();
        var msg = plan.done + "\n\n" + r.pkg.filename + "\n";
        msg += r.pkg.merged
          ? ("   " + r.pkg.merged + " attachment" + (r.pkg.merged === 1 ? "" : "s") +
             " merged, " + r.pkg.pages + " pages in all\n")
          : "   no PDF attachments on this PO, so the package is the sheet alone\n";
        msg += r.filed.replaced ? "   filed on the record (replacing the previous copy at this rev)\n"
                                : "   filed on the record\n";
        msg += highlight;
        msg += "   downloaded\n";
        if (r.pkg.failed.length) {
          msg += "\n" + r.pkg.failed.length + " attachment" +
                 (r.pkg.failed.length === 1 ? "" : "s") + " could NOT be merged:\n";
          r.pkg.failed.forEach(function (f) { msg += "   " + f + "\n"; });
          msg += "\nThe package was still filed. Fix those and run this again.";
        }
        return alertDialog(plan.title, msg).then(function () {
          try { c.ctx.data.refresh(false); } catch (e) { /* the form catches up */ }
        });
      })
      .catch(function (e) {
        Xrm.Utility.closeProgressIndicator();
        return alertDialog(plan.title,
          "Stopped: " + ((e && e.message) || "Unexpected error") +
          "\n\nThe stage was not changed.");
      });
  }

  /* Headless Mark Approved for the Lap approval queue (7 Oct 2026): the same package build
   as approve() - vendor audience, baseline highlighting, filed at the current rev, stage
   Approved, Status Approved, Approved ticked - with no form, dialog or download. */
  function approveQueue(poId) {
    return getJson(API + "crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn,crf9c_postage,crf9c_status,crf9c_rev")
      .then(function (p) {
        if (p.crf9c_postage !== STAGE.ISSUED) {
          throw new Error("PO " + p.crf9c_newcolumn + " is no longer awaiting approval.");
        }
        var rev = String(p.crf9c_rev == null ? 0 : p.crf9c_rev);
        var fields = Object.assign({ crf9c_postage: STAGE.APPROVED, crf9c_approved: true },
          statusUpdate(p.crf9c_status, STATUS.APPROVED));
        return loadSheet()
          .then(function () {
            return Promise.all([
              window.APEXPreviewPO.loadAssets(),
              window.APEXPreviewPO.loadPO(poId),
              loadAttachments(poId, p.crf9c_newcolumn)
            ]);
          })
          .then(function (all) {
            var assets = all[0], data = all[1], attachments = all[2];
            if (!data.lines.length) throw new Error("PO " + p.crf9c_newcolumn + " has no line items.");
            data.po.rev = rev;
            data.audience = "vendor";
            var filename = window.APEXPOSheet.filenameFor(data);
            return window.APEXPreviewPO.loadBaseline(poId, data.po.number, rev)
              .then(function (baseline) {
                data.prior = baseline;
                return window.APEXPOSheet.build(data, assets);
              })
              .then(function (sheetBytes) {
                if (!attachments.length) {
                  return { bytes: sheetBytes, failed: [], pages: null, filename: filename, merged: 0 };
                }
                return buildPackage(assets.pdfLib, sheetBytes, attachments).then(function (pkg) {
                  pkg.filename = filename;
                  pkg.merged = attachments.length - pkg.failed.length;
                  return pkg;
                });
              });
          })
          .then(function (pkg) {
            return filePackage(poId, pkg.filename, pkg.bytes)
              .then(function () { return setFields(poId, fields); })
              /* Mark Approved from the queue must also keep the baseline, as the form does: the next revision prints its Changes page against it. */
              .then(function () { return saveBaseline({ id: poId }); })
              .then(function () {
                return { number: p.crf9c_newcolumn, rev: rev, filename: pkg.filename,
                         merged: pkg.merged, pages: pkg.pages, failed: pkg.failed };
              });
          });
      });
  }

  
  /* Download PO Package: builds the same package Issue PO for Approval would send out
     (sheet with the Changes page, plus every PDF attachment merged in filename order)
     and downloads it. Nothing is filed, no stage or revision changes. */
  function downloadCore(primaryControl, sent) {
    var c;
    try { c = context(primaryControl); }
    catch (e) { return alertDialog("Download PO Package", e.message); }
    var reissue = (c.stage === STAGE.CONFIRMED) || !!sent;
    var rev = reissue ? String(Number(c.rev || 0) + 1) : String(c.rev == null ? 0 : c.rev);
    Xrm.Utility.showProgressIndicator("Building the PO package...");
    return loadSheet()
      .then(function () {
        return Promise.all([window.APEXPreviewPO.loadAssets(), window.APEXPreviewPO.loadPO(c.id), loadAttachments(c.id, c.number)]);
      })
      .then(function (all) {
        var assets = all[0], data = all[1], attachments = all[2];
        if (!data.lines.length) throw new Error("This purchase order has no line items yet, so there is no package to build.");
        data.po.rev = rev;
        data.audience = "approval";
        if (reissue) data.po.revdate = today();
        var filename = window.APEXPOSheet.filenameFor(data);
        return window.APEXPreviewPO.loadBaseline(c.id, data.po.number, rev)
          .then(function (baseline) { data.prior = baseline; return window.APEXPOSheet.build(data, assets); })
          .then(function (sheetBytes) {
            if (!attachments.length) return { bytes: sheetBytes, failed: [], pages: null, filename: filename, merged: 0 };
            return buildPackage(assets.pdfLib, sheetBytes, attachments).then(function (pkg) {
              pkg.filename = filename; pkg.merged = attachments.length - pkg.failed.length; return pkg;
            });
          });
      })
      .then(function (pkg) {
        download(pkg.bytes, "CHECK COPY - " + pkg.filename);
        Xrm.Utility.closeProgressIndicator();
        var msg = "CHECK COPY - " + pkg.filename + "\n\n";
        msg += pkg.merged
          ? (pkg.merged + " attachment" + (pkg.merged === 1 ? "" : "s") + " merged, " + pkg.pages + " pages in all\n")
          : "No PDF attachments on this PO, so the package is the sheet alone.\n";
        msg += "\nThis is a check copy only. Nothing was filed and the PO stage has not changed.\n";
        if (pkg.failed.length) {
          msg += "\n" + pkg.failed.length + " attachment" + (pkg.failed.length === 1 ? "" : "s") + " could NOT be merged:\n";
          pkg.failed.forEach(function (f) { msg += "   " + f + "\n"; });
        }
        return alertDialog("Download PO Package", msg);
      })
      .catch(function (e) {
        Xrm.Utility.closeProgressIndicator();
        return alertDialog("Download PO Package", "Could not build the package.\n\n" + (e && e.message ? e.message : String(e)));
      });
  }

window.APEXIssuePO = { downloadPackage: downloadPackage, issue: issue, approve: approve, confirm: confirm, approveQueue: approveQueue, STAGE: STAGE };
})();

/* --- PO approval email hook (appended 30 Sep 2026) ------------------ */
(function () {
  if (!window.APEXIssuePO || window.APEXIssuePO.__emailWrapped) return;
  var inner = window.APEXIssuePO.issue;
  if (typeof inner !== "function") return;
  window.APEXIssuePO.__emailWrapped = true;
  function fire(poId) {
    if (!poId) return;
    try {
      (window.__apexPOA || (window.__apexPOA = new Promise(function (ok, no) {
        var t = document.createElement("script");
        t.src = "/WebResources/crf9c_/poapprovalemail.js";
        t.onload = ok; t.onerror = no; document.head.appendChild(t);
      }))).then(function () {
        if (window.APEXPOApproval) window.APEXPOApproval.issueHook(poId);
      });
    } catch (e) {}
  }
  window.APEXIssuePO.issue = function (primaryControl) {
    var poId = null;
    try { poId = String(primaryControl.data.entity.getId()).replace(/[{}]/g, ""); } catch (e) {}
    var r = inner.apply(this, arguments);
    if (r && typeof r.then === "function") { r.then(function () { fire(poId); }, function () {}); }
    else { fire(poId); }
    return r;
  };
})();



/*v1792443529226*/