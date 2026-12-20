# Release handover, hot lane, 20 Dec 2026 (browser flow, route 1)

Annie approved this Hot-lane release and chose the browser flow. Do not ask her to re-approve the scope.
Needs Claude in Chrome with a signed-in tab on Production. Follow CLAUDE.md and the `sitelap-web-resource-patch` skill.

## Publish
- `src/apexinvoice.html` -> `crf9c_/apexinvoice.html` (id 5e9a5f5e-50c7-f111-aaaf-6045bd019490). Qty and Unit price become inputs on Draft/returned invoices; saveLineAmt() recomputes amount and total; lowering a milestone line offers a Not Started balance milestone (Cancel reverts); raising offers to raise the milestone.
- `src/apexmilestone.html` -> `crf9c_/apexmilestone.html` (id e242d6e1-dfc7-f111-aaaf-6045bd019b4c). New "Repeat monthly" card creating future Not Started milestones. Never invoices or emails.
- Production https://org809cdebc.crm.dynamics.com; Sandbox https://org4289e219.crm.dynamics.com.

## Already done, do NOT redo
Invoice 1040-013 data is corrected in Production (see `hotfix-invoice-1040-013-2026-12-20.md`). Do not create more milestones and do not use Repeat monthly on job 1040.

## Status at hand-over
- Step 1 done (read-only, 20 Dec): Production modifiedon unchanged: apexinvoice.html 2026-11-01T15:51:31, apexmilestone.html 2026-10-17T19:27:06. Re-check before writing.
- Backups ALREADY EXIST in Production, created 20 Dec 13:11-13:12 by someone else, **VERIFIED 20 Dec: both are placeholders, NOT real backups.** Each holds only the 30-byte text `<!-- backup pending upload -->`:
  - `crf9c_/backup/apexinvoice_before_editableamount_20dec2026.html` (f991db35-a9fc-f111-a2d0-6045bd019b4c)
  - `crf9c_/backup/apexmilestone_before_repeatmonthly_20dec2026.html` (f691db35-a9fc-f111-a2d0-6045bd019b4c)
  They are useless for rollback. Do not publish until real backups exist. Do not delete them. Either fill them with the live content (PATCH content, then re-fetch and compare) or, if Annie prefers, create new records with a new name, e.g. `..._before_editableamount_20dec2026_v2.html`. Live content to back up: apexinvoice.html 93,557 bytes, apexmilestone.html 23,327 bytes.
- Inline scripts of both patched pages pass a syntax check (AsyncFunction): apexinvoice.html 2 scripts, apexmilestone.html 1 script, 0 errors. Syntax only; nothing has been run.
- The `ZZ-UNUSED_empty_placeholder_*` records named in the original instructions do not exist in Production. Searched 20 Dec for names containing UNUSED or placeholder, and for any `crf9c_/backup/` record created since 19 Dec: only the two `backup pending upload` records above matched (the rest were Microsoft editor-library files from July). Annie also could not find them. They were most likely those two placeholders. Nothing to void. If you see a ZZ-UNUSED record (e.g. in Sandbox), tell Annie.
- Nothing has been published to Production or Sandbox yet.

## Remaining steps
2. Verify the backups equal live content.
3. Syntax-check inline scripts (new Function / AsyncFunction), PATCH content (base64), PublishXml per id, then PublishAllXml. Re-fetch and compare with the repo files (stale copies for minutes).
4. Mirror to Sandbox in the same session. Sandbox is behind (`apexinvoice.html`, `invoicesheet.js` older; `apexmilestone.html` missing). Sync invoicesheet.js, invoicepay.js, mccsheet.js, redirectmilestone.js first, say what was synced, then publish the two pages.
5. Test only in Sandbox with `ZZ-TEST-` data: edit Draft line qty/unit price; lower a milestone line, check balance prompt and Cancel revert; run Repeat monthly on a ZZ-TEST- milestone. Production: only open the pages and check they load. Never test-save in Production. Say plainly what was seen working vs only syntax-checked.
6. Update `manifest.json` (modifiedon, bytes) and the Custom Code Register; commit and push. No PR unless asked.
7. Tell Annie: Ctrl+F5 or reopen SiteLap; press Preview Invoice on invoice 1040-013 to rebuild its PDF at $24,293.21 (old PDF shows $64,399.46).

Rules: never send emails; no permanent deletes; never clear browser site data/IndexedDB/app cache; keep Xrm/DOM dialogs.
