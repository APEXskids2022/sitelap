/* APEX Notice of Inspection - draft from a shop router step, fill the job's Word NOI template. */
var APEXNOI = (function () {
  function clean(id) { return String(id || "").replace(/[{}]/g, "").toLowerCase(); }
  function pad(n, w) { n = String(n); while (n.length < w) n = "0" + n; return n; }
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  function longDate(v) { if (!v) return ""; var s = String(v).substring(0, 10).split("-"); return MONTHS[parseInt(s[1], 10) - 1] + " " + parseInt(s[2], 10) + ", " + s[0]; }
  function todayIso() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2) + "T12:00:00Z"; }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function base() { return Xrm.Utility.getGlobalContext().getClientUrl() + "/api/data/v9.2/"; }
  function alertBox(t) { return Xrm.Navigation.openAlertDialog({ text: t }); }

  async function draftFromStep(pc) {
    var fc = (pc && pc.data) ? pc : (pc && pc.getFormContext ? pc.getFormContext() : null);
    if (!fc) { return alertBox("Open the router step first."); }
    var stepId = clean(fc.data.entity.getId());
    return draftForStep(stepId);
  }
  async function draftFromGrid(ids) {
    if (!ids || !ids.length) return alertBox("Select a router step first.");
    return draftForStep(clean(ids[0]));
  }
  async function draftForStep(stepId) {
    try {
      var step = await Xrm.WebApi.retrieveRecord("crf9c_shoprouteractivities", stepId, "?$select=crf9c_newcolumn,_crf9c_router_value");
      if (!step._crf9c_router_value) return alertBox("This step is not on a router.");
      var router = await Xrm.WebApi.retrieveRecord("crf9c_shoprouters", step._crf9c_router_value, "?$select=_crf9c_job_value");
      var jobId = router._crf9c_job_value;
      if (!jobId) return alertBox("The router has no job.");
      var sres = await Xrm.WebApi.retrieveMultipleRecords("crf9c_noisetup", "?$filter=_crf9c_job_value eq " + jobId + " and statecode eq 0&$top=1");
      var setup = sres.entities[0];
      if (!setup) return alertBox("This job has no NOI Setup yet. Create one under Quality > NOI Setup (contacts, PO, template, numbering), then try again.");
      var cf = await Xrm.Navigation.openConfirmDialog({ title: "Draft Notification of Inspection", text: "Start a new Notice of Inspection for:\n" + (step.crf9c_newcolumn || "") + "\n\nIt will be filed under Quality > Notices of Inspection." });
      if (!cf.confirmed) return;
      var seq = setup.crf9c_next_notice_number || 1;
      var number = (setup.crf9c_notice_prefix || "NOI-") + pad(seq, 4);
      var nm = step.crf9c_newcolumn || "";
      var m = /ITP\s*#?\s*(\d+)/i.exec(nm);
      var itp = (setup.crf9c_itp_number || "") + (m ? ", Activity - " + m[1] : "");
      var act = nm.indexOf("|") >= 0 ? nm.split("|").slice(1).join("|").replace(/\s*-?\s*ITP\s*#?\s*\d+\s*$/i, "").trim() : nm;
      var rec = {
        crf9c_name: number, crf9c_notice_sequence: seq, crf9c_notice_status: 241490000, crf9c_notice_date: todayIso(),
        crf9c_inspection_time: setup.crf9c_default_inspection_time || "", crf9c_itp_references: itp, crf9c_inspection_activity: act,
        crf9c_po_line_item_no: setup.crf9c_po_line_item_no || "", crf9c_equipment_tag_no: setup.crf9c_equipment_tag_no || "", crf9c_drawing_no: setup.crf9c_drawing_no || "", crf9c_witness_facility: setup.crf9c_witness_facility || "",
        "crf9c_Job@odata.bind": "/crf9c_jobs(" + jobId + ")", "crf9c_Router_Step@odata.bind": "/crf9c_shoprouteractivitieses(" + stepId + ")"
      };
      var created = await Xrm.WebApi.createRecord("crf9c_noi", rec);
      await Xrm.WebApi.updateRecord("crf9c_noisetup", setup.crf9c_noisetupid, { crf9c_next_notice_number: seq + 1 });
      Xrm.Navigation.openForm({ entityName: "crf9c_noi", entityId: created.id });
    } catch (e) { alertBox("Could not draft the notice: " + (e.message || e)); }
  }

  var CRC = null;
  function crc32(u8) {
    if (!CRC) { CRC = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) crc = CRC[(crc ^ u8[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  async function streamBytes(u8, Ctor, fmt) {
    var s = new Blob([u8]).stream().pipeThrough(new Ctor(fmt));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  function readZip(buf) {
    var dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), i = buf.length - 22;
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error("Template is not a valid .docx");
    var cnt = dv.getUint16(i + 10, true), cdOff = dv.getUint32(i + 16, true), p = cdOff, ents = [], dec = new TextDecoder();
    for (var k = 0; k < cnt; k++) {
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      var e = { method: dv.getUint16(p + 10, true), time: dv.getUint16(p + 12, true), date: dv.getUint16(p + 14, true), crc: dv.getUint32(p + 16, true), csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true), off: dv.getUint32(p + 42, true), name: dec.decode(buf.subarray(p + 46, p + 46 + nl)) };
      var lnl = dv.getUint16(e.off + 26, true), lel = dv.getUint16(e.off + 28, true);
      e.data = buf.subarray(e.off + 30 + lnl + lel, e.off + 30 + lnl + lel + e.csize);
      ents.push(e); p += 46 + nl + el + cl;
    }
    return ents;
  }
  function writeZip(ents) {
    var enc = new TextEncoder(), parts = [], cd = [], off = 0;
    ents.forEach(function (e) {
      var nb = enc.encode(e.name), h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, e.method, true); h.setUint16(10, e.time, true); h.setUint16(12, e.date, true);
      h.setUint32(14, e.crc, true); h.setUint32(18, e.data.length, true); h.setUint32(22, e.usize, true); h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), nb, e.data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, e.method, true); c.setUint16(12, e.time, true); c.setUint16(14, e.date, true);
      c.setUint32(16, e.crc, true); c.setUint32(20, e.data.length, true); c.setUint32(24, e.usize, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      cd.push(new Uint8Array(c.buffer), nb); off += 30 + nb.length + e.data.length;
    });
    var cdLen = cd.reduce(function (s, x) { return s + x.length; }, 0);
    var end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, ents.length, true); end.setUint16(10, ents.length, true); end.setUint32(12, cdLen, true); end.setUint32(16, off, true);
    return new Blob(parts.concat(cd, [new Uint8Array(end.buffer)]), { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }
  async function fillDocx(bytes, map) {
    var ents = readZip(bytes), dec = new TextDecoder(), enc = new TextEncoder();
    for (var i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (e.name === "word/document.xml") {
        var raw = e.method === 8 ? await streamBytes(e.data, DecompressionStream, "deflate-raw") : e.data;
        var xml = dec.decode(raw);
        xml = xml.replace(/(Notification Notice:(?:<[^>]+>)*?)5 day/, function (m, p) { return p + esc(map.NOTICE_PERIOD || "5 day"); });
        xml = xml.replace(/\{\{(\w+)\}\}/g, function (m, k) { return map.hasOwnProperty(k) ? esc(map[k]) : ""; });
        var nu = enc.encode(xml);
        e.crc = crc32(nu); e.usize = nu.length; e.data = await streamBytes(nu, CompressionStream, "deflate-raw"); e.method = 8;
      }
    }
    return writeZip(ents);
  }

  async function generate(pc) {
    var fc = (pc && pc.data) ? pc : (pc && pc.getFormContext ? pc.getFormContext() : null);
    if (!fc) return alertBox("Open the notice first.");
    try {
      if (fc.data.getIsDirty()) await fc.data.save();
      var id = clean(fc.data.entity.getId());
      var n = await Xrm.WebApi.retrieveRecord("crf9c_noi", id, "?$select=crf9c_witness_facility,crf9c_name,crf9c_notice_date,crf9c_inspection_date,crf9c_inspection_time,crf9c_itp_references,crf9c_inspection_activity,crf9c_po_line_item_no,crf9c_equipment_tag_no,crf9c_drawing_no,_crf9c_job_value,crf9c_revision,crf9c_stage,crf9c_notification_notice,crf9c_completed_by");
      var sres = await Xrm.WebApi.retrieveMultipleRecords("crf9c_noisetup", "?$filter=_crf9c_job_value eq " + n._crf9c_job_value + " and statecode eq 0&$top=1");
      var s = sres.entities[0];
      if (!s) return alertBox("No NOI Setup for this job.");
      var bytes = null;
      try {
        var fr = await fetch(Xrm.Utility.getGlobalContext().getClientUrl() + "/api/data/v9.2/crf9c_noisetups(" + s.crf9c_noisetupid + ")/crf9c_noi_template/$value");
        if (fr.ok) { var fbuf = new Uint8Array(await fr.arrayBuffer()); if (fbuf.length > 4 && fbuf[0] === 80 && fbuf[1] === 75) bytes = fbuf; }
      } catch (ex) { bytes = null; }
      if (!bytes) {
        var tn = await Xrm.WebApi.retrieveMultipleRecords("annotation", "?$select=filename,documentbody&$filter=_objectid_value eq " + s.crf9c_noisetupid + " and isdocument eq true and endswith(filename,'.docx')&$orderby=createdon desc&$top=1");
        if (!tn.entities.length) return alertBox("This job's NOI template is not attached yet. Open Quality > NOI Setup for this job and upload the Word template (.docx) in the NOI Template field.");
        var bin = atob(tn.entities[0].documentbody); bytes = new Uint8Array(bin.length);
        for (var bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
      }
      var fac = String(n.crf9c_witness_facility || s.crf9c_witness_facility || "").split(/\r?\n/);
      var map = {
        NOTICE_NO: n.crf9c_name, NOTICE_DATE: longDate(n.crf9c_notice_date), INSP_DATE: longDate(n.crf9c_inspection_date), INSP_TIME: n.crf9c_inspection_time,
        ITP_REFS: n.crf9c_itp_references, INSP_ACTIVITY: n.crf9c_inspection_activity, PO_LINE: n.crf9c_po_line_item_no, TAG: n.crf9c_equipment_tag_no, DRAWING: n.crf9c_drawing_no,
        TO_NAME: s.crf9c_to_name, TO_TITLE: s.crf9c_to_title, TO_PHONE: s.crf9c_to_phone, TO_EMAIL: s.crf9c_to_email, CUST_PO: s.crf9c_customer_po_no,
        SUPPLIER: s.crf9c_supplier, FACILITY_1: fac[0] || "", FACILITY_2: fac.slice(1).join(", "), CONTACT_NAME: s.crf9c_contact_name, CONTACT_EMAIL: s.crf9c_contact_email, CONTACT_PHONE: s.crf9c_contact_phone,
        SHOP_ORDER: s.crf9c_shop_order_no, FROM_NAME: s.crf9c_signer_name, FROM_PHONE: s.crf9c_notice_from_phone, FROM_EMAIL: s.crf9c_notice_from_email, SIGNER_NAME: s.crf9c_signer_name, SIGNER_TITLE: s.crf9c_signer_title
      };
      var CP = { tiago: { name: "Tiago Salies", title: "President / CEO", email: "tiago.salies@apexskids.com", phone: "918-808-5405" }, chris: { name: "Chris Pinto", title: "Production Manager", email: "chris.pinto@apexskids.com", phone: "832-235-5549" } }; var cbn = String(n.crf9c_completed_by || "").toLowerCase(); for (var cpk in CP) { if (cbn.indexOf(cpk) >= 0) { var cp = CP[cpk]; map.FROM_NAME = cp.name; map.FROM_EMAIL = cp.email; map.FROM_PHONE = cp.phone; map.SIGNER_NAME = cp.name; map.SIGNER_TITLE = cp.title; map.CONTACT_NAME = cp.name; map.CONTACT_EMAIL = cp.email; map.CONTACT_PHONE = cp.phone; } } map.STAGE = n.crf9c_stage || "In Process"; map.NOTICE_PERIOD = n.crf9c_notification_notice || "5 day"; map.TYPE_INSP = n.crf9c_type_of_inspection || ""; var blob = await fillDocx(bytes, map);
      var fname = n.crf9c_name + (n.crf9c_revision ? " Rev " + n.crf9c_revision : "") + " Notice of Inspection.docx";
      var b64 = await new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(String(fr.result).split(",")[1]); }; fr.onerror = rej; fr.readAsDataURL(blob); });
      var up = { ok: true };
      try { await Xrm.WebApi.createRecord("annotation", { subject: n.crf9c_name + " Notice of Inspection (generated)", filename: fname, mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", isdocument: true, documentbody: b64, "objectid_crf9c_noi@odata.bind": "/crf9c_nois(" + id + ")" }); } catch (e2) { up.ok = false; }
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      try { fc.ui.setFormNotification(up.ok ? "NOI document created, filed on this notice and downloaded." : "NOI document downloaded, but could not be filed on the notice.", up.ok ? "INFO" : "WARNING", "noigen"); } catch (e) {}
      try { fc.data.refresh(false); } catch (e) {}
    } catch (e) { alertBox("Could not generate the document: " + (e.message || e)); }
  }

  function attachTemplate(pc) {
    var fc = pc && pc.data ? pc : (pc && pc.getFormContext ? pc.getFormContext() : pc);
    var id = clean(fc.data.entity.getId());
    if (!id) { return Xrm.Navigation.openAlertDialog({ text: "Save the NOI Setup record first." }); }
    var inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".docx"; inp.style.display = "none";
    document.body.appendChild(inp);
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      document.body.removeChild(inp);
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        var body = String(rd.result).split(",")[1];
        var rec = { subject: "NOI Template", filename: f.name, mimetype: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", isdocument: true, documentbody: body };
        rec["objectid_crf9c_noisetup@odata.bind"] = "/crf9c_noisetups(" + id + ")";
        Xrm.WebApi.createRecord("annotation", rec).then(function () {
          Xrm.Navigation.openAlertDialog({ text: "Template attached: " + f.name + ". Generate NOI Document will use it." });
          try { fc.data.refresh(false); } catch (e) {}
        }, function (er) { Xrm.Navigation.openAlertDialog({ text: "Could not attach: " + er.message }); });
      };
      rd.readAsDataURL(f);
    };
    inp.click();
  }
  return { draftFromStep: draftFromStep, draftFromGrid: draftFromGrid, generate: generate, attachTemplate: attachTemplate, _fill: fillDocx };
})();

/*v1792434917262*/
//v1792611854268
//v1792612076964