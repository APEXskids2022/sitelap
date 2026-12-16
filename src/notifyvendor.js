/* SiteLap — Send to Vendor.
 *
 * Two commands on the Purchase Order form, sitting between "Mark Approved"
 * and "Mark Confirmed":
 *
 *   Send to Vendor        APEXNotifyVendor.draft
 *     Drafts the vendor email with the PO package attached and opens it.
 *     Nothing is stamped. Annie either presses Send in SiteLap, or copies the
 *     body into the existing quote chain and sends it from Outlook.
 *
 *   Mark Sent to Vendor   APEXNotifyVendor.markSent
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
var APEXNotifyVendor = (function () {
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

  function draft(primaryControl) {
    var poId = idOf(primaryControl);
    if (!poId) return alertDialog("Send to Vendor", "Save the purchase order first.");
    return buildDraft(poId)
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
              if (e.statuscode !== 3) return;   /* 3 = Sent */
              hit = e;
            });
            if (!hit) return null;
            return stamp(poId, VIA.SITELAP, null, hit._ownerid_value || null,
                         hit.senton || hit.createdon || null)
              .then(function () { return { po: flat(d.po.crf9c_newcolumn) }; });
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

  
  /* ---------- Chase Vendor (A11): drafts a documents-still-needed email ---------- */
  function cl(s) { return String(s == null ? "" : s).replace(/[^\x20-\x7E\xA0-\xFF]/g, "?"); }
  function loadLib(url) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = url; s.onload = res; s.onerror = function () { rej(new Error("Could not load " + url)); };
      document.head.appendChild(s);
    });
  }
  function chaseRows(poId) {
    var lines = {};
    return get("crf9c_purchaselineitems?$select=crf9c_purchaselineitemid,crf9c_partnumber,crf9c_description&$filter=_crf9c_po_value eq " + poId)
      .then(function (L) {
        (L.value || []).forEach(function (l) { lines[l.crf9c_purchaselineitemid] = l; });
        var ids = Object.keys(lines), chunks = [];
        for (var i = 0; i < ids.length; i += 15) chunks.push(ids.slice(i, i + 15));
        var rows = [];
        var p = Promise.resolve();
        chunks.forEach(function (c) {
          p = p.then(function () {
            var f = c.map(function (id) { return "_crf9c_purchaseline_value eq " + id; }).join(" or ");
            return fetch(API + "crf9c_linedocumentrequirements?$select=crf9c_name,crf9c_description,_crf9c_purchaseline_value&$filter=statecode eq 0 and crf9c_received eq false and (" + f + ")",
              { headers: H }).then(function (r) { return r.json(); }).then(function (rq) {
                (rq.value || []).forEach(function (q) {
                  var l = lines[q._crf9c_purchaseline_value] || {};
                  rows.push({ part: flat(l.crf9c_partnumber), desc: flat(l.crf9c_description),
                              doc: flat(q.crf9c_name), note: flat(q.crf9c_description) });
                });
              });
          });
        });
        return p.then(function () {
          rows.sort(function (a, b) { return (a.part + a.doc).localeCompare(b.part + b.doc); });
          return rows;
        });
      });
  }
  async function chasePdf(PDFLib, info) {
    var pdf = await PDFLib.PDFDocument.create();
    var bold = await pdf.embedFont(PDFLib.StandardFonts.HelveticaBold);
    var reg = await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
    var rgb = PDFLib.rgb, page, y;
    function fit(t, f, sz, w) { t = cl(t); while (t.length > 1 && f.widthOfTextAtSize(t, sz) > w) t = t.slice(0, -1); return t; }
    function head() {
      page = pdf.addPage([612, 792]); y = 745;
      page.drawText("DOCUMENTS STILL NEEDED", { x: 40, y: y, size: 20, font: bold, color: rgb(0.1, 0.16, 0.29) });
      y -= 22;
      page.drawText(cl("PO # " + info.po + (info.vendor ? "   -   " + info.vendor : "")), { x: 40, y: y, size: 12, font: bold });
      y -= 16;
      page.drawText(cl("APEX Manufactured Solutions   -   " + info.date), { x: 40, y: y, size: 10, font: reg, color: rgb(0.4, 0.4, 0.4) });
      y -= 26;
      page.drawRectangle({ x: 40, y: y - 5, width: 532, height: 20, color: rgb(0.1, 0.16, 0.29) });
      page.drawText("PART #", { x: 46, y: y, size: 10, font: bold, color: rgb(1, 1, 1) });
      page.drawText("DESCRIPTION", { x: 180, y: y, size: 10, font: bold, color: rgb(1, 1, 1) });
      page.drawText("DOCUMENT NEEDED", { x: 400, y: y, size: 10, font: bold, color: rgb(1, 1, 1) });
      y -= 22;
    }
    head();
    info.rows.forEach(function (r, i) {
      if (y < 60) head();
      if (i % 2 === 0) page.drawRectangle({ x: 40, y: y - 5, width: 532, height: 18, color: rgb(0.95, 0.95, 0.95) });
      page.drawText(fit(r.part, reg, 10, 128), { x: 46, y: y, size: 10, font: reg });
      page.drawText(fit(r.desc, reg, 10, 210), { x: 180, y: y, size: 10, font: reg });
      page.drawText(fit(r.doc + (r.note ? " - " + r.note : ""), bold, 10, 168), { x: 400, y: y, size: 10, font: bold });
      y -= 18;
    });
    if (y < 80) head();
    y -= 14;
    page.drawText("Please send these documents to purchasing@apexskids.com, referencing the PO number above.",
      { x: 40, y: y, size: 10, font: reg, color: rgb(0.3, 0.3, 0.3) });
    return await pdf.saveAsBase64();
  }
  function chaseBody(d, rows) {
    var contact = d.vendor ? flat(d.vendor.crf9c_salescontactname) : "";
    var first = contact ? contact.split(" ")[0] : "";
    var num = flat(d.po.crf9c_newcolumn);
    var th = "padding:4px 8px;border:1px solid #999;background:#1b2a4a;color:#fff;text-align:left";
    var td = "padding:4px 8px;border:1px solid #999";
    var t = "<table style=\"border-collapse:collapse;font-size:13px\"><tr><th style=\"" + th + "\">Part #</th><th style=\"" + th + "\">Description</th><th style=\"" + th + "\">Document needed</th></tr>";
    rows.forEach(function (r) {
      t += "<tr><td style=\"" + td + "\">" + esc(r.part) + "</td><td style=\"" + td + "\">" + esc(r.desc) +
           "</td><td style=\"" + td + "\"><b>" + esc(r.doc) + "</b>" + (r.note ? " - " + esc(r.note) : "") + "</td></tr>";
    });
    t += "</table>";
    return "<div style=\"font-family:Calibri,Arial,sans-serif;font-size:14px\"><p>" + (first ? "Hi " + esc(first) + "," : "Hello,") + "</p>" +
      "<p>We are still waiting on the documents listed below for PO # " + esc(num) +
      ". Please send them as soon as you can so we can receive the material and close out the order.</p>" + t +
      "<p>The same list is attached as a one-page PDF, along with the PO for reference.</p>" +
      "<p>Thank you,<br>Purchasing<br>APEX Manufactured Solutions</p></div>";
  }
  function chase(primaryControl) {
    var poId = idOf(primaryControl);
    if (!poId) return alertDialog("Chase Vendor", "Save the purchase order first.");
    var d, rows, pdfB64, poPdfRec, contactId;
    return gather(poId)
      .then(function (g) {
        d = g;
        if (!d.vendor) throw new Error("SKIP:This purchase order has no vendor on it.");
        var addr = flat(d.vendor.crf9c_salescontactemail);
        if (!EMAIL_RE.test(addr)) {
          throw new Error("SKIP:" + flat(d.vendor.crf9c_newcolumn) + " has no usable sales contact email on the vendor record" +
            (addr ? " - it reads \"" + addr + "\", which is not an email address" : "") + ". Fix the vendor record first.");
        }
        return chaseRows(poId);
      })
      .then(function (r) {
        rows = r;
        if (!rows.length) throw new Error("SKIP:Nothing to chase - this PO has no documents still outstanding.");
        return get("emails?$select=activityid,subject&$filter=_regardingobjectid_value eq " + poId + " and statecode eq 0&$top=20");
      })
      .then(function (open) {
        var dupe = null;
        (open.value || []).forEach(function (e) { if (!dupe && /^DOCUMENTS NEEDED - /.test(String(e.subject || ""))) dupe = e; });
        if (dupe) throw new Error("OPEN:" + dupe.activityid + "|There is already an unsent chase email on this PO. Opening it rather than drafting a second one.");
        var base = (D().location || location).origin;
        return (typeof PDFLib === "undefined" ? loadLib(base + "/WebResources/crf9c_/lib/pdf-lib.min.js") : Promise.resolve())
          .then(function () {
            return chasePdf(window.PDFLib, { po: flat(d.po.crf9c_newcolumn), vendor: d.vendor ? flat(d.vendor.crf9c_newcolumn) : "",
              date: new Date().toLocaleDateString("en-US"), rows: rows });
          });
      })
      .then(function (b64) { pdfB64 = b64; return poPdf(poId); })
      .then(function (p) { poPdfRec = p; return ensureContact(d.vendor); })
      .then(function (cid) {
        contactId = cid;
        var payload = {
          subject: "DOCUMENTS NEEDED - PO # " + flat(d.po.crf9c_newcolumn) + (d.vendor ? " - " + flat(d.vendor.crf9c_newcolumn).toUpperCase() : ""),
          description: chaseBody(d, rows),
          directioncode: true,
          "regardingobjectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")",
          email_activity_parties: [
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 1 },
            { "partyid_contact@odata.bind": "/contacts(" + contactId + ")", participationtypemask: 2 },
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 4 },
            { "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 4 }
          ]
        };
        return post("emails", payload);
      })
      .then(function (emailId) {
        var att = function (name, b64) {
          return post("activitymimeattachments", { "objectid_email@odata.bind": "/emails(" + emailId + ")",
            objecttypecode: "email", filename: name, mimetype: "application/pdf", body: b64 });
        };
        var p = att("Documents Still Needed - PO " + cl(flat(d.po.crf9c_newcolumn)) + ".pdf", pdfB64);
        if (poPdfRec) {
          p = p.then(function () { return get("annotations(" + poPdfRec.annotationid + ")?$select=documentbody,filename"); })
               .then(function (full) { return att(full.filename, full.documentbody); });
        }
        return p.then(function () {
          var who = "";
          try { who = Xrm.Utility.getGlobalContext().userSettings.userName; } catch (e) {}
          return patch("crf9c_purchases(" + poId + ")", { crf9c_docslastchasedon: new Date().toISOString(), crf9c_docslastchasedby: who });
        }).then(function () { return emailId; });
      })
      .then(function (emailId) {
        return draftBox("Chase email drafted",
          "A draft email to the vendor is waiting with " + rows.length + " missing document" + (rows.length === 1 ? "" : "s") +
          " listed. Nothing has been sent.\n\nThe PO and a one-page list are attached. Review it and send when you are ready.", emailId);
      })
      .catch(function (e) {
        var m = String(e.message || e);
        if (m.indexOf("SKIP:") === 0) return alertDialog("Chase Vendor", m.slice(5));
        if (m.indexOf("OPEN:") === 0) {
          var parts = m.slice(5).split("|");
          return draftBox("Chase email already drafted", parts[1] || "", parts[0]);
        }
        return alertDialog("Chase Vendor", "The chase email could not be drafted: " + m);
      });
  }

  
  /* ---------- Notify Vendor (A11): quarantine problem email with photos ---------- */
  function shrinkImage(b64, mime, maxSide) {
    return new Promise(function (resolve) {
      try {
        var bin = atob(b64), u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        var blob = new Blob([u8], { type: mime });
        var url = URL.createObjectURL(blob), img = new Image();
        img.onload = function () {
          var sc = Math.min(1, maxSide / Math.max(img.width, img.height));
          var c = document.createElement("canvas");
          c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          var out = c.toDataURL("image/jpeg", 0.8).split(",")[1];
          URL.revokeObjectURL(url);
          resolve(out.length < b64.length ? out : b64);
        };
        img.onerror = function () { URL.revokeObjectURL(url); resolve(b64); };
        img.src = url;
      } catch (e) { resolve(b64); }
    });
  }
  function notify(primaryControl) {
    var qid = idOf(primaryControl);
    if (!qid) return alertDialog("Notify Vendor", "Save the quarantine receipt first.");
    var q, d, line, photos = [], ctxEmail;
    var FV = { headers: { Accept: "application/json", Prefer: "odata.include-annotations=\"OData.Community.Display.V1.FormattedValue\"" } };
    return fetch(API + "crf9c_quarantinereceipts(" + qid + ")", FV).then(function (r) { return r.json(); })
      .then(function (r) {
        q = r;
        if (!q._crf9c_purchase_value) throw new Error("SKIP:This quarantine receipt is not tied to a purchase order, so there is no vendor to notify.");
        return gather(q._crf9c_purchase_value);
      })
      .then(function (g) {
        d = g;
        if (!d.vendor) throw new Error("SKIP:The purchase order has no vendor on it.");
        var addr = flat(d.vendor.crf9c_salescontactemail);
        if (!EMAIL_RE.test(addr)) {
          throw new Error("SKIP:" + flat(d.vendor.crf9c_newcolumn) + " has no usable sales contact email on the vendor record" +
            (addr ? " - it reads \"" + addr + "\", which is not an email address" : "") + ". Fix the vendor record first.");
        }
        return q._crf9c_poline_value ? get("crf9c_purchaselineitems(" + q._crf9c_poline_value + ")?$select=crf9c_partnumber,crf9c_description") : {};
      })
      .then(function (l) {
        line = l;
        return get("emails?$select=activityid,subject&$filter=_regardingobjectid_value eq " + qid + " and statecode eq 0&$top=20");
      })
      .then(function (open) {
        if ((open.value || []).length) throw new Error("OPEN:" + open.value[0].activityid + "|There is already an unsent vendor notice on this quarantine receipt. Opening it rather than drafting a second one.");
        return get("annotations?$select=annotationid,filename,mimetype&$filter=_objectid_value eq " + qid + " and isdocument eq true&$orderby=createdon asc");
      })
      .then(function (a) { photos = a.value || []; return ensureContact(d.vendor); })
      .then(function (cid) {
        var num = flat(d.po.crf9c_newcolumn), vn = d.vendor ? flat(d.vendor.crf9c_newcolumn) : "";
        var contact = flat(d.vendor.crf9c_salescontactname), first = contact ? contact.split(" ")[0] : "";
        var reason = q["crf9c_reason@OData.Community.Display.V1.FormattedValue"] || "";
        var disp = q.crf9c_disposition;
        var ask = disp === 241490000 ? "Please ship a replacement and let us know the expected date."
                : disp === 241490003 ? "Please send return instructions (RMA) or arrange to collect it, and tell us how the credit will be handled."
                : "Please let us know how you would like to handle it: replace, issue a credit, or collect it.";
        var rowsH = [["PO", esc(num)], ["Line", esc([flat(line.crf9c_partnumber), flat(line.crf9c_description)].filter(Boolean).join(" - "))],
          ["Quantity", esc(q.crf9c_quantity == null ? "" : String(q.crf9c_quantity))],
          ["Problem", esc([reason, flat(q.crf9c_reasondetail)].filter(Boolean).join(" - "))],
          ["Reference", esc(flat(q.crf9c_quarantinenumber))]].filter(function (r) { return r[1]; });
        var tb = "<table style=\"border-collapse:collapse;font-size:13px\">" + rowsH.map(function (r) {
          return "<tr><td style=\"padding:4px 8px;border:1px solid #999;background:#eee\"><b>" + r[0] + "</b></td><td style=\"padding:4px 8px;border:1px solid #999\">" + r[1] + "</td></tr>";
        }).join("") + "</table>";
        var html = "<div style=\"font-family:Calibri,Arial,sans-serif;font-size:14px\"><p>" + (first ? "Hi " + esc(first) + "," : "Hello,") + "</p>" +
          "<p>We have a problem with material received on PO # " + esc(num) + ". We are holding it in quarantine and will not use it.</p>" + tb +
          "<p>" + (photos.length ? "Photos are attached. " : "") + esc(ask) + "</p>" +
          "<p>Thank you,<br>Purchasing<br>APEX Manufactured Solutions</p></div>";
        var payload = {
          subject: "QUALITY ISSUE - PO # " + num + (vn ? " - " + vn.toUpperCase() : "") + " - " + flat(q.crf9c_quarantinenumber),
          description: html,
          directioncode: true,
          "regardingobjectid_crf9c_quarantinereceipt_email@odata.bind": "/crf9c_quarantinereceipts(" + qid + ")",
          email_activity_parties: [
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 1 },
            { "partyid_contact@odata.bind": "/contacts(" + cid + ")", participationtypemask: 2 },
            { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 4 },
            { "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 4 }
          ]
        };
        return post("emails", payload);
      })
      .then(function (emailId) {
        ctxEmail = emailId;
        var p = Promise.resolve();
        photos.forEach(function (n) {
          p = p.then(function () { return get("annotations(" + n.annotationid + ")?$select=documentbody,filename,mimetype"); })
            .then(function (full) {
              var isImg = /^image\//i.test(full.mimetype || "");
              return (isImg ? shrinkImage(full.documentbody, full.mimetype, 1600) : Promise.resolve(full.documentbody)).then(function (b64) {
                var name = full.filename || "photo";
                if (isImg && b64 !== full.documentbody) name = name.replace(/\.[A-Za-z0-9]+$/, "") + ".jpg";
                return post("activitymimeattachments", { "objectid_email@odata.bind": "/emails(" + emailId + ")",
                  objecttypecode: "email", filename: name,
                  mimetype: isImg && b64 !== full.documentbody ? "image/jpeg" : full.mimetype, body: b64 });
              });
            });
        });
        return p.then(function () { return patch("crf9c_quarantinereceipts(" + qid + ")", { crf9c_vendornotifiedon: new Date().toISOString() }); })
                .then(function () { return emailId; });
      })
      .then(function (emailId) {
        return draftBox("Vendor notice drafted",
          "A draft email to the vendor is waiting" + (photos.length ? " with " + photos.length + " photo" + (photos.length === 1 ? "" : "s") + " attached" : " (no photos were found on this receipt, so none are attached)") +
          ". Nothing has been sent.\n\nReview it and send when you are ready.", emailId);
      })
      .catch(function (e) {
        var m = String(e.message || e);
        if (m.indexOf("SKIP:") === 0) return alertDialog("Notify Vendor", m.slice(5));
        if (m.indexOf("OPEN:") === 0) { var parts = m.slice(5).split("|"); return draftBox("Vendor notice already drafted", parts[1] || "", parts[0]); }
        return alertDialog("Notify Vendor", "The vendor notice could not be drafted: " + m);
      });
  }

  return {
    notify: notify,
    chase: chase,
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
