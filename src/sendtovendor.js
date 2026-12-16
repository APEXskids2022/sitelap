/* SiteLap — Send to Vendor.
 *
 * Two commands on the Purchase Order form, sitting between "Mark Approved"
 * and "Mark Confirmed":
 *
 *   Send to Vendor        APEXSendVendor.draft
 *     Drafts the vendor email with the PO package attached and opens it.
 *     Nothing is stamped. Annie either presses Send in SiteLap, or copies the
 *     body into the existing quote chain and sends it from Outlook.
 *
 *   Mark Sent to Vendor   APEXSendVendor.markSent
 *     Records the send. Asks how it went out, defaulting from the vendor's
 *     Ordering Method. Online-ordered vendors never touch the email path.
 *
 * autoStamp() closes the loop for the simple case: if the SiteLap draft was
 * actually sent, the PO stamps itself. It only ever fires on a genuinely
 * completed outgoing email, so it cannot claim a send that did not happen.
 *
 * The dashboard tile reads crf9c_sent_to_vendor_on, which is channel
 * agnostic — an Amazon order placed in a browser clears it exactly like an
 * emailed PO does.
 */
var APEXSendVendor = (function () {
  "use strict";

  var API = location.origin + "/api/data/v9.2/";
  var H = {
    Accept: "application/json",
    "OData-MaxVersion": "4.0",
    "OData-Version": "4.0"
  };
  var HW = {
    "Content-Type": "application/json",
    "OData-MaxVersion": "4.0",
    "OData-Version": "4.0",
    Accept: "application/json"
  };

  var QUEUE_PURCHASING = "63ac3681-e2bc-f111-aaae-6045bd019bba";
  var PURCHASING_EMAIL = "purchasing@apexskids.com";
  var ANNIE            = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";

  var STAGE_APPROVED   = 241490002;
  var STAGE_CONFIRMED  = 241490003;

  var VIA = {
    SITELAP: 241490000, MANUAL: 241490001, ONLINE: 241490002,
    PHONE: 241490003, WILLCALL: 241490004, OTHER: 241490005
  };
  var VIA_LABEL = {};
  VIA_LABEL[VIA.SITELAP]  = "Email from SiteLap";
  VIA_LABEL[VIA.MANUAL]   = "Email sent manually";
  VIA_LABEL[VIA.ONLINE]   = "Vendor portal / online order";
  VIA_LABEL[VIA.PHONE]    = "Phone";
  VIA_LABEL[VIA.WILLCALL] = "Counter / Will Call";
  VIA_LABEL[VIA.OTHER]    = "Other";

  var ORD = { EMAIL: 241490000, ONLINE: 241490001, EITHER: 241490002 };

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var TERMS = {};
  TERMS[241490000] = "NET 30";   TERMS[241490001] = "NET 45";
  TERMS[241490002] = "NET 60";   TERMS[241490003] = "Credit Card";
  TERMS[241490004] = "COD";      TERMS[241490005] = "Prepayment";
  TERMS[241490006] = "TBD";      TERMS[241490007] = "Other";

  var SHIPM = {};
  SHIPM[241490000] = "PP&A-Standard";  SHIPM[241490001] = "PP&A-Expedited";
  SHIPM[241490002] = "Delivery";       SHIPM[241490003] = "Will Call";
  SHIPM[241490004] = "APEX HotShot";   SHIPM[241490005] = "APEX FedEx Account";
  SHIPM[241490006] = "N/A Electronic Deliverable";

  var SHIPP = {};
  SHIPP[241490000] = "Complete Shipments Only";
  SHIPP[241490001] = "Partial Shipment Allowed";

  /* ---------- plumbing ------------------------------------------------ */

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  /* Vendor names carry stray line breaks (ENVASCO, Bosco Machine Shop). */
  function flat(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  }

  function get(u) {
    return fetch(API + u, { headers: H }).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          throw new Error(r.status + " " + u + " " + t.slice(0, 200));
        });
      }
      return r.json();
    });
  }

  function post(u, body) {
    return fetch(API + u, { method: "POST", headers: HW, body: JSON.stringify(body) })
      .then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            throw new Error(r.status + " " + u + " " + t.slice(0, 300));
          });
        }
        var m = (r.headers.get("OData-EntityId") || "").match(/\(([0-9a-f-]{36})\)/i);
        return m ? m[1] : null;
      });
  }

  function patch(u, body) {
    return fetch(API + u, { method: "PATCH", headers: HW, body: JSON.stringify(body) })
      .then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            throw new Error(r.status + " " + u + " " + t.slice(0, 300));
          });
        }
        return true;
      });
  }

  function alertDialog(title, text) {
    try {
      return Xrm.Navigation.openAlertDialog({ title: title, text: text });
    } catch (e) {
      window.alert(title + "\n\n" + text);
      return Promise.resolve();
    }
  }

  function confirmDialog(title, text, yes) {
    try {
      return Xrm.Navigation.openConfirmDialog(
        { title: title, text: text, confirmButtonLabel: yes || "Yes", cancelButtonLabel: "Cancel" }
      ).then(function (r) { return !!(r && r.confirmed); });
    } catch (e) {
      return Promise.resolve(window.confirm(title + "\n\n" + text));
    }
  }

  function money(n) {
    if (n == null) return "";
    return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  var MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  function dateStr(v) {
    if (!v) return "";
    var d = new Date(v);
    if (isNaN(d.getTime())) return "";
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }

  function idOf(primaryControl) {
    try {
      return String(primaryControl.data.entity.getId()).replace(/[{}]/g, "");
    } catch (e) {
      return null;
    }
  }

  /* ---------- data ---------------------------------------------------- */

  function gather(poId) {
    var out = {};
    return get("crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn,crf9c_quotenumber," +
               "crf9c_postage,crf9c_status,crf9c_rev,crf9c_podate,crf9c_terms,crf9c_termsother," +
               "crf9c_shipmethod,crf9c_shippreference,crf9c_pototalcalc,crf9c_pototal," +
               "crf9c_docrequirements,crf9c_technicalrequirements,crf9c_additionalnotes," +
               "crf9c_sent_to_vendor_on,crf9c_sent_to_vendor_via,crf9c_vendor_order_reference," +
               "_crf9c_vendor_value,_crf9c_job_value")
      .then(function (po) {
        out.po = po;
        var jobs = po._crf9c_vendor_value
          ? get("crf9c_vendors(" + po._crf9c_vendor_value + ")?$select=crf9c_newcolumn," +
                "crf9c_salescontactname,crf9c_salescontactemail,crf9c_ordering_method")
          : Promise.resolve(null);
        return jobs;
      })
      .then(function (v) {
        out.vendor = v;
        return out.po._crf9c_job_value
          ? get("crf9c_jobs(" + out.po._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_jobname")
          : null;
      })
      .then(function (j) {
        out.job = j;
        return get("crf9c_purchaselineitems?$select=crf9c_newcolumn,crf9c_estdeliverydate," +
                   "crf9c_purchasingreference,crf9c_extpricecalc" +
                   "&$filter=_crf9c_po_value eq " + poId);
      })
      .then(function (l) {
        out.lines = (l && l.value) || [];
        return out;
      });
  }

  /* Purchasing Reference only becomes the subject's Summary segment when every
   * line agrees on it. Disagreement means no honest one-line summary exists. */
  function summaryOf(d) {
    var seen = {}, n = 0, last = "";
    d.lines.forEach(function (l) {
      var r = flat(l.crf9c_purchasingreference);
      if (!r) return;
      if (!seen[r]) { seen[r] = 1; n++; last = r; }
    });
    return n === 1 ? last : "";
  }

  function delivery(d) {
    var best = null;
    d.lines.forEach(function (l) {
      if (!l.crf9c_estdeliverydate) return;
      var t = new Date(l.crf9c_estdeliverydate).getTime();
      if (best == null || t > best) best = t;
    });
    return best == null ? "" : dateStr(new Date(best).toISOString());
  }

  function subjectOf(d) {
    var seg = ["PURCHASE ORDER", "PO # " + flat(d.po.crf9c_newcolumn)];
    var vn = d.vendor ? flat(d.vendor.crf9c_newcolumn) : "";
    if (vn) seg.push(vn.toUpperCase());
    var q = flat(d.po.crf9c_quotenumber);
    if (q) seg.push(q);
    var s = summaryOf(d);
    if (s) seg.push(s);
    return seg.join(" - ");
  }

  /* Header details only. The attached PDF carries every line — Annie's call,
   * so a forty-line PO does not become a forty-row email. */
  function body(d) {
    var contact = d.vendor ? flat(d.vendor.crf9c_salescontactname) : "";
    var first = contact ? contact.split(" ")[0] : "";
    var vn = d.vendor ? flat(d.vendor.crf9c_newcolumn) : "the vendor";
    var num = flat(d.po.crf9c_newcolumn);
    var rev = flat(d.po.crf9c_rev);
    var quote = flat(d.po.crf9c_quotenumber);
    var total = (d.lines || []).reduce(function (a, l) { return a + Number(l.crf9c_extpricecalc || 0); }, 0);

    var terms = TERMS[d.po.crf9c_terms] || "";
    if (d.po.crf9c_terms === 241490007 && flat(d.po.crf9c_termsother)) {
      terms = flat(d.po.crf9c_termsother);
    }
    var bits = [];
    if (terms) bits.push(terms);
    if (SHIPM[d.po.crf9c_shipmethod]) bits.push(SHIPM[d.po.crf9c_shipmethod]);
    if (SHIPP[d.po.crf9c_shippreference]) bits.push(SHIPP[d.po.crf9c_shippreference]);

    var dd = delivery(d);
    var blk = "margin:16px 0 0;padding:12px 14px;background:#eef1f6;border-radius:6px";

    var h = '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">';
    h += '<p>' + (first ? esc(first) + "," : "Hello,") + '</p>';
    h += '<p>Please find attached APEX Purchase Order <strong>' + esc(num) + '</strong>' +
         (rev ? ' Rev ' + esc(rev) : '') +
         (quote ? ', issued against your quote <strong>' + esc(quote) + '</strong>' : '') +
         '.</p>';

    h += '<p style="margin:16px 0 4px"><strong>PO ' + esc(num) + '</strong>' +
         (d.po.crf9c_podate ? ' &middot; ' + esc(dateStr(d.po.crf9c_podate)) : '') + '<br>';
    if (bits.length) h += esc(bits.join(" · ")) + '<br>';
    if (dd) h += 'Requested delivery <strong>' + esc(dd) + '</strong><br>';
    if (total != null) h += 'PO total <strong>$' + esc(money(total)) + ' USD</strong>';
    h += '</p>';

    if (flat(d.po.crf9c_docrequirements)) {
      h += '<div style="' + blk + '"><strong>Documentation required</strong><br>' +
           esc(flat(d.po.crf9c_docrequirements)) + '</div>';
    }
    if (flat(d.po.crf9c_technicalrequirements)) {
      h += '<div style="' + blk + '"><strong>Technical requirements</strong><br>' +
           esc(flat(d.po.crf9c_technicalrequirements)) + '</div>';
    }
    if (flat(d.po.crf9c_additionalnotes)) {
      h += '<div style="' + blk + '"><strong>Notes</strong><br>' +
           esc(flat(d.po.crf9c_additionalnotes)) + '</div>';
    }

    h += '<p style="margin-top:18px">Please acknowledge receipt of this order and confirm the ' +
         'delivery date by return email. Reference PO ' + esc(num) + ' on all correspondence, ' +
         'packing lists, certifications and invoices.</p>';
    h += '<p>Thank you,<br>APEX Manufactured Solutions &middot; Purchasing</p>';
    h += '<p style="margin-top:16px;color:#666;font-size:12px">' +
         'Raised from SiteLap when the purchase order was sent to ' + esc(vn) + '.</p></div>';
    return h;
  }

  /* Newest PDF filed on the PO. 1103-006's package is stored as
   * application/octet-stream, so match on the filename, never the mime type. */
  function addSheets(emailId, poId) {
    return get("crf9c_purchaserequisitions?$select=crf9c_purchaserequisitionid,crf9c_requestsheet_name&$filter=" + encodeURIComponent("_crf9c_po_value eq " + poId + " and crf9c_requestsheet_name ne null")).then(function (j) {
      var chain = Promise.resolve();
      (j.value || []).forEach(function (q) {
        chain = chain.then(function () {
          return fetch("/api/data/v9.2/crf9c_purchaserequisitions(" + q.crf9c_purchaserequisitionid + ")/crf9c_requestsheet/$value").then(function (x) { if (!x.ok) throw new Error("HTTP " + x.status); return x.arrayBuffer(); }).then(function (buf) {
            var b = new Uint8Array(buf), bin = "";
            for (var i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
            return post("activitymimeattachments", { "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email", filename: q.crf9c_requestsheet_name, mimetype: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: btoa(bin) });
          }).catch(function () {});
        });
      });
      return chain;
    }).catch(function () {});
  }
  function poPdf(poId) {
    return get("annotations?$select=annotationid,filename,mimetype,filesize,createdon" +
               "&$filter=_objectid_value eq " + poId + " and isdocument eq true" +
               "&$orderby=createdon desc")
      .then(function (a) {
        var hit = null;
        (a.value || []).forEach(function (n) {
          if (hit) return;
          /* attach the newest PO PACKAGE ("PO # n ... _REVx.pdf"), never a later quote or other PDF (7 Oct 2026) */
if (n.filename && /^PO\s*#?\s*\S.*_REV\d+\.pdf$/i.test(n.filename)) hit = n;
        });
        return hit;
      })
      .catch(function () { return null; });
  }

  /* ---------- resolving the vendor contact ---------------------------- */

  /* The org has allowunresolvedpartiesonemailsend = false, so an email cannot
   * be sent to a raw address string — every recipient has to be a record.
   * Vendors are crf9c_vendor rows, not Contacts, so we look up a Contact by the
   * vendor's sales contact email and create one the first time.
   *
   * The address is validated first, deliberately. Leaving the org guard on is
   * the point: A&M Equipment had the part number 12MP7-MAB8LPK-V-SSP sitting in
   * its sales contact email field, and auto-creating a Contact from that would
   * defeat the very check we are preserving. */
  function ensureContact(vendor) {
    var addr = flat(vendor.crf9c_salescontactemail);
    var vname = flat(vendor.crf9c_newcolumn);
    if (!EMAIL_RE.test(addr)) {
      return Promise.reject(new Error("SKIP:" + vname + " has no usable sales contact email."));
    }
    return get("contacts?$select=contactid,fullname,emailaddress1" +
               "&$filter=emailaddress1 eq '" + addr.replace(/'/g, "''") + "'&$top=1")
      .then(function (r) {
        if (r.value && r.value.length) return r.value[0].contactid;
        var name = flat(vendor.crf9c_salescontactname);
        var first = "", last = "";
        if (name) {
          var parts = name.split(" ");
          last = parts.pop();
          first = parts.join(" ");
        }
        /* Contacts need a last name to be recognisable. With no contact name on
         * the vendor record, fall back to the vendor's own name. */
        if (!last) last = vname || addr;
        var payload = {
          lastname: last,
          emailaddress1: addr,
          description: "Vendor sales contact for " + vname + ". Created by SiteLap when a " +
                       "purchase order was first sent to this vendor."
        };
        if (first) payload.firstname = first;
        if (vname) payload.jobtitle = vname;
        return post("contacts", payload);
      });
  }

  /* ---------- draft the vendor email ---------------------------------- */

  function buildDraft(poId) {
    var d;
    return gather(poId)
      .then(function (g) {
        d = g;
        if (d.po.crf9c_postage !== STAGE_APPROVED) {
          throw new Error("SKIP:Only an Approved purchase order can be sent to the vendor. " +
                          "This one is at a different stage.");
        }
        if (!d.vendor) throw new Error("SKIP:This purchase order has no vendor on it.");
        var addr = flat(d.vendor.crf9c_salescontactemail);
        if (!EMAIL_RE.test(addr)) {
          throw new Error("SKIP:" + flat(d.vendor.crf9c_newcolumn) +
                          " has no usable sales contact email on the vendor record" +
                          (addr ? " \u2014 it reads \"" + addr + "\", which is not an email address" : "") +
                          ". Fix the vendor record, or record this PO with Mark Sent to Vendor.");
        }
        /* Don't stack duplicate drafts. */
        return get("emails?$select=activityid,subject&$filter=_regardingobjectid_value eq " + poId +
                   " and statecode eq 0");
      })
      .then(function (open) {
        var dupe = null;
        (open.value || []).forEach(function (e) {
          if (!dupe && /^PURCHASE ORDER - /.test(String(e.subject || ""))) dupe = e;
        });
        if (dupe) {
          throw new Error("OPEN:" + dupe.activityid +
            "|There is already an unsent vendor email on this PO. Opening it rather than " +
            "drafting a second one.");
        }
        return poPdf(poId);
      })
      .then(function (pdf) {
        return ensureContact(d.vendor).then(function (cid) {
          return { pdf: pdf, contactId: cid };
        });
      })
      .then(function (ctx) {
        var pdf = ctx.pdf, contactId = ctx.contactId;
        var payload = {
          subject: subjectOf(d),
          description: body(d),
          directioncode: true,
          "regardingobjectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")",
          email_activity_parties: [
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")",
              participationtypemask: 1 },
            { "partyid_contact@odata.bind": "/contacts(" + contactId + ")",
              participationtypemask: 2 },
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 4 },
            { "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")",
              participationtypemask: 4 }
          ]
        };
        return post("emails", payload).then(function (id) { return { id: id, pdf: pdf }; });
      })
      .then(function (r) { return addSheets(r.id, poId).then(function () { return r; }); })
    .then(function (r) {
        if (!r.pdf) return r.id;
        return get("annotations(" + r.pdf.annotationid + ")?$select=documentbody,filename,mimetype")
          .then(function (full) {
            return post("activitymimeattachments", {
              "objectid_email@odata.bind": "/emails(" + r.id + ")",
              objecttypecode: "email",
              filename: full.filename,
              mimetype: "application/pdf",
              body: full.documentbody
            });
          })
          .then(function () { return r.id; })
          .catch(function () { return r.id; });
      });
  }

  function openEmail(emailId) {
    try {
      return Xrm.Navigation.openForm({ entityName: "email", entityId: emailId, openInNewWindow: true });
    } catch (e) {
      window.open("/main.aspx?pagetype=entityrecord&etn=email&id=" + emailId, "_blank");
      return Promise.resolve();
    }
  }

  /* Popup with a "Go to the Draft" button, matching the approval-email popup. Opens the draft in a
   * new tab only when clicked; nothing opens on its own. */
  /* A modern command's JavaScript does not necessarily run against the document on screen, so a
   * popup appended to the script's own document is built perfectly and never seen. Resolve the host
   * document once (same fix as transmittalemail.js). */
  var DOC = null;
  function D() {
    if (DOC) return DOC;
    try { if (window.top && window.top.document && window.top.document.body) return (DOC = window.top.document); } catch (e) {}
    try { if (window.parent && window.parent.document && window.parent.document.body) return (DOC = window.parent.document); } catch (e2) {}
    return (DOC = document);
  }

  function draftBox(title, text, emailId) {
    return new Promise(function (resolve) {
      var old = D().getElementById("apexvdlg"); if (old) old.remove();
      var bar = "#1b2a4a";
      var url = (D().location || location).origin + "/main.aspx?pagetype=entityrecord&etn=email&id=" + emailId;
      var paras = String(text || "").split(/\n\n/).map(function (t) {
        return "<p style=\"margin:0 0 10px\">" + esc(t) + "</p>";
      }).join("");
      var w = D().createElement("div"); w.id = "apexvdlg";
      w.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      w.innerHTML = '<div style="background:#fff;border-radius:10px;max-width:560px;width:90%;box-shadow:0 18px 50px rgba(0,0,0,.3);overflow:hidden">' +
        '<div style="background:' + bar + ';color:#fff;padding:14px 20px;font-size:15px;font-weight:600">' + esc(title) + '</div>' +
        '<div style="padding:18px 20px 8px;font-size:14px;color:#222;line-height:1.5">' + paras + '</div>' +
        '<div style="padding:0 20px 18px;text-align:right">' +
        '<a id="apexvgo" href="' + url + '" target="_blank" style="display:inline-block;background:' + bar + ';color:#fff;border-radius:6px;padding:8px 18px;font-size:14px;font-weight:600;text-decoration:none;margin-right:10px">Go to the Draft</a>' +
        '<button id="apexvok" style="background:#fff;color:' + bar + ';border:1px solid ' + bar + ';border-radius:6px;padding:7px 18px;font-size:14px;cursor:pointer">Close</button></div></div>';
      D().body.appendChild(w);
      var done = function () { w.remove(); resolve(); };
      D().getElementById("apexvok").onclick = done;
      D().getElementById("apexvgo").onclick = function () { setTimeout(done, 0); };
    });
  }

  function recalcDates(poId) {
    var p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    return get("crf9c_purchases(" + poId + ")?$select=crf9c_sent_to_vendor_on").then(function (po) {
      if (po.crf9c_sent_to_vendor_on) return;
      return get("crf9c_purchaselineitems?$select=crf9c_purchaselineitemid,crf9c_estdeliverydate,crf9c_leadtime,crf9c_leadtimeunit,crf9c_duelocked,crf9c_promiseddate&$filter=_crf9c_po_value eq " + poId + "&$top=500").then(function (r) {
        var chain = Promise.resolve();
        (r.value || []).forEach(function (x) {
          var due = x.crf9c_estdeliverydate || "";
          var locked = x.crf9c_duelocked === true || (x.crf9c_duelocked == null && !!due);
          if (!locked && x.crf9c_leadtime != null) {
            var d = new Date(); d.setHours(12, 0, 0, 0);
            var n = Math.round(+x.crf9c_leadtime), u = x.crf9c_leadtimeunit == null ? 0 : x.crf9c_leadtimeunit - 241490000;
            if (u === 1) d.setDate(d.getDate() + 7 * n); else if (u === 2) d.setMonth(d.getMonth() + n); else d.setDate(d.getDate() + n);
            due = d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
          }
          if (!due) return;
          if (due === x.crf9c_estdeliverydate && due === x.crf9c_promiseddate) return;
          chain = chain.then(function () {
            return patch("crf9c_purchaselineitems(" + x.crf9c_purchaselineitemid + ")", { crf9c_estdeliverydate: due, crf9c_promiseddate: due });
          });
        });
        return chain;
      });
    }).catch(function () {});
  }

  function draft(primaryControl) {
    var poId = idOf(primaryControl);
    if (!poId) return alertDialog("Send to Vendor", "Save the purchase order first.");
    return recalcDates(poId).then(function () { return buildDraft(poId); })
      .then(function (emailId) {
        return draftBox("Vendor email drafted",
          "A draft vendor email is waiting \u2014 nothing has been sent.\n\n" +
          "Send it from here and the PO records itself as sent. If you'd rather paste it into " +
          "the quote chain and send from Outlook, do that and then press Mark Sent to Vendor.", emailId);
      })
      .catch(function (e) {
        var m = String(e.message || e);
        if (m.indexOf("SKIP:") === 0) return alertDialog("Send to Vendor", m.slice(5));
        if (m.indexOf("OPEN:") === 0) {
          var parts = m.slice(5).split("|");
          return draftBox("Already drafted", parts[1] || "", parts[0]);
        }
        return alertDialog("Send to Vendor failed", m.slice(0, 400));
      });
  }

  /* ---------- record the send ----------------------------------------- */

  /* when: the moment the PO actually went out. autoStamp passes the email's
   * senton so the stamp records the send, not the moment SiteLap noticed it —
   * otherwise a reply that arrived before the sweep looks like it predates the
   * send. */
  function stamp(poId, via, ref, userId, when) {
    var p = {
      crf9c_sent_to_vendor_on: when || new Date().toISOString(),
      crf9c_sent_to_vendor_via: via
    };
    if (ref) p.crf9c_vendor_order_reference = ref;
    /* Navigation property is the SchemaName, not the logical name:
     * crf9c_Sent_to_Vendor_By. Lowercase gives 0x80048d19 undeclared property. */
    if (userId) p["crf9c_Sent_to_Vendor_By@odata.bind"] = "/systemusers(" + userId + ")";
    return patch("crf9c_purchases(" + poId + ")", p);
  }

  function whoAmI() {
    return get("WhoAmI").then(function (w) { return w.UserId; }).catch(function () { return null; });
  }

  function askHow(d) {
    var vn = flat(d.vendor ? d.vendor.crf9c_newcolumn : "the vendor");
    var method = d.vendor ? d.vendor.crf9c_ordering_method : null;

    if (method === ORD.ONLINE) {
      return confirmDialog("Mark Sent to Vendor",
        "Record PO " + flat(d.po.crf9c_newcolumn) + " as ordered online from " + vn + "?\n\n" +
        "Add their order number in Vendor Order Reference on the PO afterwards.",
        "Record it").then(function (ok) { return ok ? VIA.ONLINE : null; });
    }

    return confirmDialog("Mark Sent to Vendor",
      "Did you send PO " + flat(d.po.crf9c_newcolumn) + " to " + vn + " yourself — pasted into " +
      "the quote chain, or any other way outside SiteLap?\n\n" +
      "If you sent the draft from inside SiteLap, you don't need this: the PO stamps itself.",
      "Yes, I sent it").then(function (ok) {
        if (ok) return VIA.MANUAL;
        return confirmDialog("Mark Sent to Vendor",
          "Was it ordered online or over the counter instead?",
          "Yes, ordered online").then(function (o) { return o ? VIA.ONLINE : null; });
      });
  }

  function markSent(primaryControl) {
    var poId = idOf(primaryControl);
    if (!poId) return alertDialog("Mark Sent to Vendor", "Save the purchase order first.");
    var d;
    return gather(poId)
      .then(function (g) {
        d = g;
        if (d.po.crf9c_sent_to_vendor_on) {
          throw new Error("SKIP:This PO was already recorded as sent on " +
            dateStr(d.po.crf9c_sent_to_vendor_on) + " (" +
            (VIA_LABEL[d.po.crf9c_sent_to_vendor_via] || "method not recorded") + ").");
        }
        if (d.po.crf9c_postage !== STAGE_APPROVED && d.po.crf9c_postage !== STAGE_CONFIRMED) {
          throw new Error("SKIP:Only an Approved purchase order can be recorded as sent.");
        }
        return askHow(d);
      })
      .then(function (via) {
        if (!via) return null;
        return whoAmI().then(function (uid) {
          return stamp(poId, via, null, uid).then(function () { return via; });
        });
      })
      .then(function (via) {
        if (!via) return null;
        try { primaryControl.data.refresh(false); } catch (e) {}
        return alertDialog("Recorded",
          "PO " + flat(d.po.crf9c_newcolumn) + " is recorded as sent to the vendor — " +
          VIA_LABEL[via] + ".");
      })
      .catch(function (e) {
        var m = String(e.message || e);
        if (m.indexOf("SKIP:") === 0) return alertDialog("Mark Sent to Vendor", m.slice(5));
        return alertDialog("Mark Sent to Vendor failed", m.slice(0, 400));
      });
  }

  /* ---------- auto-stamp ---------------------------------------------- */

  /* Fires only on a genuinely completed outgoing vendor email, so it can never
   * claim a send that did not happen. Safe to call repeatedly. */
  function autoStamp(poId) {
    var d;
    return gather(poId)
      .then(function (g) {
        d = g;
        if (d.po.crf9c_sent_to_vendor_on) return null;
        /* Only a vendor email sent on or after this revision Rev Date counts. A revision clears the sent date, and without this the sweep re-stamped it from the earlier revision email (24 Nov 2026, PO 1103-008). */
        return get("crf9c_purchases(" + poId + ")?$select=crf9c_rev,crf9c_revdate")
          .catch(function () { return {}; })
          .then(function (pr) {
        var rv = parseInt(pr && pr.crf9c_rev, 10) || 0;
        var floor = (rv >= 1 && pr && pr.crf9c_revdate) ? Date.parse(pr.crf9c_revdate + "T00:00:00") : 0;
        /* Match on what is reliable: a SiteLap-raised vendor email regarding
         * this PO, outgoing and Sent. Not on the recipient address — recipients
         * are Contact records now, so addressused is not consistently populated,
         * and a check that silently never matches is worse than no check. */
        return get("emails?$select=activityid,subject,statecode,statuscode,_ownerid_value,senton" +
                   "&$filter=_regardingobjectid_value eq " + poId +
                   " and directioncode eq true and statecode eq 1" +
                   "&$expand=email_activity_parties($select=participationtypemask,addressused)")
          .then(function (res) {
            var hit = null;
            (res.value || []).forEach(function (e) {
              if (hit) return;
              if (!/^PURCHASE ORDER - /.test(String(e.subject || ""))) return;
              if (floor && Date.parse(e.senton || e.createdon || "") < floor) return;   /* sent before this revision */
              if (e.statuscode !== 3) return;   /* 3 = Sent */
              hit = e;
            });
            if (!hit) return null;
            return stamp(poId, VIA.SITELAP, null, hit._ownerid_value || null,
                         hit.senton || hit.createdon || null)
              .then(function () { return { po: flat(d.po.crf9c_newcolumn) }; });
          });
        });
      })
      .catch(function () { return null; });
  }

  /* Sweep every Approved PO with no stamp. Cheap enough for the dashboard,
   * and it catches POs nobody reopens. */
  function sweep() {
    return get("crf9c_purchases?$select=crf9c_purchaseid,crf9c_newcolumn" +
               "&$filter=crf9c_postage eq " + STAGE_APPROVED + " and crf9c_sent_to_vendor_on eq null")
      .then(function (r) {
        var rows = (r.value || []);
        var done = [];
        function next(i) {
          if (i >= rows.length) return done;
          return autoStamp(rows[i].crf9c_purchaseid).then(function (x) {
            if (x) done.push(x.po);
            return next(i + 1);
          });
        }
        return next(0);
      })
      .catch(function () { return []; });
  }

  /* ---------- dashboard data ------------------------------------------ */

  /* Two questions the purchasing dashboard asks:
   *   notSent  — Approved, but nothing recorded as sent to the vendor.
   *   awaiting — sent, but the vendor has not been confirmed yet. replied=true
   *              means an inbound email has landed on the PO since the send,
   *              i.e. there is something waiting to be read and confirmed.
   *
   * replied is a fact about the mailbox, not a judgement about the reply. A
   * vendor saying "we cannot hit that date" sets it exactly like a clean
   * confirmation does — reading it is a person's job. */
  function pipeline() {
    var out = { notSent: [], awaiting: [] };
    var vendors = {};
    return get("crf9c_vendors?$select=crf9c_vendorid,crf9c_newcolumn")
      .then(function (v) {
        (v.value || []).forEach(function (x) { vendors[x.crf9c_vendorid] = flat(x.crf9c_newcolumn); });
        return get("crf9c_purchases?$select=crf9c_purchaseid,crf9c_newcolumn,crf9c_postage," +
                   "crf9c_sent_to_vendor_on,crf9c_sent_to_vendor_via,crf9c_vendor_order_reference," +
                   "_crf9c_vendor_value&$filter=crf9c_postage eq " + STAGE_APPROVED);
      })
      .then(function (r) {
        (r.value || []).forEach(function (p) {
          p.vendorName = vendors[p._crf9c_vendor_value] || "";
          if (p.crf9c_sent_to_vendor_on) out.awaiting.push(p); else out.notSent.push(p);
        });
        var i = 0;
        function next() {
          if (i >= out.awaiting.length) return out;
          var p = out.awaiting[i++];
          return get("emails?$select=activityid,subject,createdon" +
                     "&$filter=_regardingobjectid_value eq " + p.crf9c_purchaseid +
                     /* The vendor thread only. Inbound copies of the PLEASE APPROVE
                      * emails also sit against the PO and would otherwise read as a
                      * vendor reply. */
                     " and directioncode eq false and contains(subject,'PURCHASE ORDER - ')" +
                     "&$orderby=createdon desc&$top=1")
            .then(function (e) {
              var hit = (e.value || [])[0];
              p.replied = !!hit;
              p.repliedOn = hit ? hit.createdon : null;
              return next();
            })
            .catch(function () { p.replied = false; return next(); });
        }
        return next();
      })
      .then(function () { return out; })
      .catch(function () { return out; });
  }

  return {
    draft: draft,
    pipeline: pipeline,
    markSent: markSent,
    autoStamp: autoStamp,
    sweep: sweep,
    gather: gather,
    subjectOf: subjectOf,
    body: body,
    _via: VIA
  };
})();
