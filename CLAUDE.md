# SiteLap Blue: working rules

SiteLap Blue is APEX Manufactured Solutions' internal app. It runs on Microsoft Dataverse as `crf9c_/` web resources (HTML pages and JS ribbon/form scripts) in the solution **SiteLapCloud**. The user is Annie (owner and product lead). Tiago is the other owner for flows. Gracie and Kirby are real end users.

## Source of truth
- **Dataverse is the source of truth, not this repo.** `src/` is a mirror of Production as of the baseline in `manifest.json`. Re-pull before editing if the manifest is old, and check `modifiedon` before any release.
- Environments: Production `https://org809cdebc.crm.dynamics.com`; Sandbox `https://org4289e219.crm.dynamics.com`.
- Web resource names in Dataverse have the `crf9c_/` prefix; in `src/` it is dropped (`src/cancelpo.js` = `crf9c_/cancelpo.js`).

## Sandbox status (16 Dec 2026)
Sandbox is **behind Production**: 26 files are older, 41 are missing. See `docs/sandbox-vs-production-2026-12-16.md`. Sync the Sandbox copy of any file you are about to change before testing it there, and re-check the diff before release.

## Change process (see the `sitelap-web-resource-patch` skill for the mechanics)
1. Confirm the lane with Annie: **Normal** (build and test in Sandbox, release at the 6 PM release with her approval) or **Hot** (only if something blocks work today, with her explicit OK, and mirrored to Sandbox in the same session).
2. State scope in 1-2 lines (file, change, how to test) and get a yes.
3. Check the Sandbox copy matches Production before releasing.
4. Back up first as `crf9c_/backup/<name>_before_<change>_<ddmonyyyy>` in Dataverse.
5. Edit with exact-match anchors (must match exactly once); syntax-check inline scripts.
6. Publish, re-fetch and compare (the app serves stale copies for up to a few minutes).
7. Update this repo (`src/`, `manifest.json`) and the Custom Code Register in the same change, then commit.

## Annie's rules
- Fix properly, no band-aids. Keep the look close to the Access originals; buttons stand out; data-entry forms do not collapse.
- **Never send emails.** System emails are drafts only; customers in To, APEX people in Cc.
- **No permanent deletes.** Use Cancelled or Void.
- **Never test-save in Production.** Notice and recount flows email real people and change real PO lines. Test writes go in Sandbox with the `ZZ-TEST-` prefix.
- Never clear her browser site data, IndexedDB or app cache.
- Flows live in SiteLapCloud, use the shared connection reference, hold no secrets, and are shared with Tiago as co-owner.
- Be plain about what was seen working, what was only syntax-checked, and what needs a real user.

## Code conventions seen in the codebase
- Vanilla ES5-style JS in IIFEs, exposed as `window.APEXxxx` or `var APEXxxx`. Web API at `/api/data/v9.2/`. Tables/columns are `crf9c_*`.
- Dialogs are built as DOM divs (`APEXDialog` in `addpolines.js`), not `alert/confirm/prompt`.
- Pages are single self-contained HTML files; shared libs live in `lib/` (pdf-lib, pdf.js, jszip, jsQR, zxing, fontkit, Inter).
- `apexcar/apexmoc/apexncr/apexqrecord.html` are ~250-byte wrappers around `apexqms.js` (`QMS.dash("...")`). `redirect*.js` are form-open redirects to the matching page.
- File header comments record decisions and dates; keep that habit.

## Repo tooling
- `tools/extract_webresources.py <saved read_query json>` decodes Dataverse web resource rows (base64 `content`) into `src/` and updates `manifest.json`.
- Pulling content: `read_query` on `webresource` returns base64 `content`; large results are saved to disk. Do not paste resource content into the conversation. `file_download` on `contentfileref` gives a SAS URL (UTF-16 base64) that needs the Production host allowed.
- This session type cannot drive Chrome. Publishing to Dataverse needs the browser flow in the patch skill, or an explicit decision to write via the Dataverse tools.
