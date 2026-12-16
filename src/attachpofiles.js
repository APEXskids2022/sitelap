/*  APEX SiteLap Blue — Attach PO Files
 *  Web resource: crf9c_/attachpofiles.js
 *  Command:      Purchase main form  →  APEXAttachPO.run   (parameter: PrimaryControl)
 *
 *  Pick many files at once and file them all against this PO as notes, in one pass.
 *  Modelled on Attach Returned Files (crf9c_/bulkattachreturns.js), minus the
 *  filename-to-line-item matching — here every file belongs to the PO in front of you,
 *  so there is nothing to work out and nothing to get wrong.
 *
 *  Rules it holds to, and why:
 *    - Nothing is written until the list has been shown and confirmed.
 *    - A file already attached under the same name is skipped, so running it again
 *      after adding two more files does not duplicate the first ten.
 *    - Anything over the environment limit is reported and skipped, never half-written.
 *    - Generated PO packages (PO <number> - <VENDOR>_REV<n>.pdf) are skipped on sight:
 *      re-attaching a package into the record it came from is how a package ends up
 *      swallowing itself on the next issue.
 *    - A file that fails is named. Silence about a failure is worse than the failure.
 */
(function () {
  "use strict";

  var MAX_FILES = 100;

  /* ---------------------------------------------------------------- helpers */

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function kb(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  function alertDialog(title, text) {
    return Xrm.Navigation.openAlertDialog(
      { title: title, text: text },
      { height: 200, width: 460 }
    );
  }

  function confirmDialog(title, text, confirmLabel) {
    return Xrm.Navigation.openConfirmDialog(
      { title: title, text: text, confirmButtonLabel: confirmLabel, cancelButtonLabel: "Cancel" },
      { height: 320, width: 520 }
    ).then(function (r) { return !!(r && r.confirmed); });
  }

  /* Reads one File into base64, without the data: prefix Dataverse rejects. */
  function readAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || "");
        var comma = s.indexOf(",");
        resolve(comma >= 0 ? s.slice(comma + 1) : s);
      };
      fr.onerror = function () { reject(new Error("could not be read")); };
      fr.readAsDataURL(file);
    });
  }

  /* Opens the OS picker. Resolves to [] if the user cancels or closes it. */
  function pickFiles() {
    return new Promise(function (resolve) {
      var input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.style.position = "fixed";
      input.style.left = "-10000px";
      document.body.appendChild(input);

      var settled = false;
      function finish(files) {
        if (settled) return;
        settled = true;
        try { document.body.removeChild(input); } catch (e) { /* already gone */ }
        resolve(files);
      }

      input.addEventListener("change", function () {
        finish(Array.prototype.slice.call(input.files || []));
      });
      /* Cancel fires no change event in most browsers; window focus is the only signal. */
      window.addEventListener("focus", function onFocus() {
        window.removeEventListener("focus", onFocus);
        setTimeout(function () { finish(Array.prototype.slice.call(input.files || [])); }, 600);
      });

      input.click();
    });
  }

  /* A generated package carries the PO number and _REV<n>. Never re-file one. */
  function looksLikeGeneratedPackage(name, poNumber) {
    if (!poNumber) return false;
    var n = String(name).toUpperCase();
    return n.indexOf("PO ") === 0 &&
           n.indexOf(String(poNumber).toUpperCase()) >= 0 &&
           /_REV\d+\.PDF$/.test(n);
  }

  /* ------------------------------------------------------------------- main */

  function run(primaryControl) {
    var formCtx = primaryControl;
    if (!formCtx || !formCtx.data || !formCtx.data.entity) {
      return alertDialog("Attach PO Files", "Open a purchase order first.");
    }

    var idRaw = formCtx.data.entity.getId();
    if (!idRaw) {
      return alertDialog("Attach PO Files", "Save this purchase order before attaching files to it.");
    }
    var poId = idRaw.replace(/[{}]/g, "");

    var poNumber = "";
    var poNumAttr = formCtx.getAttribute("crf9c_newcolumn");
    if (poNumAttr && poNumAttr.getValue()) poNumber = poNumAttr.getValue();

    var maxBytes = 5242880; /* replaced below by the org's real limit */
    var existingNames = {};

    /* Org limit and the notes already on this PO, before anything is chosen. */
    Xrm.WebApi.retrieveMultipleRecords("organization", "?$select=maxuploadfilesize&$top=1")
      .then(function (orgs) {
        if (orgs && orgs.entities && orgs.entities.length && orgs.entities[0].maxuploadfilesize) {
          maxBytes = orgs.entities[0].maxuploadfilesize;
        }
        return Xrm.WebApi.retrieveMultipleRecords(
          "annotation",
          "?$select=filename&$filter=_objectid_value eq " + poId + " and isdocument eq true"
        );
      })
      .then(function (notes) {
        (notes && notes.entities ? notes.entities : []).forEach(function (n) {
          if (n.filename) existingNames[String(n.filename).toLowerCase()] = true;
        });
        return pickFiles();
      })
      .then(function (files) {
        if (!files.length) return null; /* cancelled — say nothing, do nothing */

        if (files.length > MAX_FILES) {
          return alertDialog(
            "Attach PO Files",
            files.length + " files selected. The most this will take at once is " +
            MAX_FILES + ". Attach them in smaller batches."
          ).then(function () { return null; });
        }

        var toAttach = [], skipped = [];
        files.forEach(function (f) {
          if (existingNames[String(f.name).toLowerCase()]) {
            skipped.push(f.name + " — already attached");
          } else if (looksLikeGeneratedPackage(f.name, poNumber)) {
            skipped.push(f.name + " — this is a generated PO package");
          } else if (f.size > maxBytes) {
            skipped.push(f.name + " — " + kb(f.size) + ", over the " + kb(maxBytes) + " limit");
          } else if (f.size === 0) {
            skipped.push(f.name + " — empty file");
          } else {
            toAttach.push(f);
          }
        });

        var lines = [];
        if (toAttach.length) {
          lines.push("Attaching " + toAttach.length + " file" + (toAttach.length === 1 ? "" : "s") +
                     (poNumber ? " to " + poNumber : "") + ":");
          toAttach.forEach(function (f) { lines.push("   " + f.name + "  (" + kb(f.size) + ")"); });
        }
        if (skipped.length) {
          if (lines.length) lines.push("");
          lines.push("Skipping " + skipped.length + ":");
          skipped.forEach(function (s) { lines.push("   " + s); });
        }
        if (!toAttach.length) {
          return alertDialog("Attach PO Files", lines.join("\n") + "\n\nNothing to attach.")
            .then(function () { return null; });
        }

        return confirmDialog("Attach PO Files", lines.join("\n"), "Attach")
          .then(function (yes) { return yes ? toAttach : null; });
      })
      .then(function (toAttach) {
        if (!toAttach) return null;

        /* Sequential, not parallel: keeps creation order stable so the merge order
           of the PO package is the order shown in the dialog, and stays clear of
           concurrent-write throttling. */
        var done = [], failed = [];
        var chain = Promise.resolve();

        toAttach.forEach(function (f) {
          chain = chain.then(function () {
            return readAsBase64(f)
              .then(function (b64) {
                return Xrm.WebApi.createRecord("annotation", {
                  subject: f.name,
                  filename: f.name,
                  mimetype: f.type || "application/octet-stream",
                  documentbody: b64,
                  isdocument: true,
                  "objectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")"
                });
              })
              .then(function () { done.push(f.name); })
              .catch(function (e) {
                failed.push(f.name + " — " + ((e && e.message) || "failed"));
              });
          });
        });

        return chain.then(function () { return { done: done, failed: failed }; });
      })
      .then(function (result) {
        if (!result) return;
        var msg = result.done.length + " file" + (result.done.length === 1 ? "" : "s") + " attached.";
        if (result.failed.length) {
          msg += "\n\n" + result.failed.length + " did not attach:\n";
          result.failed.forEach(function (x) { msg += "   " + x + "\n"; });
        }
        return alertDialog("Attach PO Files", msg).then(function () {
          if (result.done.length) {
            try { formCtx.data.refresh(false); } catch (e) { /* timeline refreshes on its own */ }
          }
        });
      })
      .catch(function (e) {
        alertDialog("Attach PO Files", "Stopped: " + ((e && e.message) || "unexpected error") +
                    "\n\nNothing partial was left behind beyond the files already reported as attached.");
      });
  }

  window.APEXAttachPO = { run: run };
})();
