# Authorized UAE observation • 16 December 2026

The office operator owns the interactive session. Record written scope, approved agencies, network, observer and reviewer in the restricted change record. Use a clean operator-controlled browser in the UAE. Stop all screen sharing during secrets, OTP entry and identity approval. No recording, clipboard transfer, screenshots, HAR, HTML, cookies, QR codes, raw customer data or personal profiles. Use approved synthetic records. Do not start the test worker against real systems.

| Priority and dependency | Component and reason observation is needed | Safe procedure and acceptance |
|---|---|---|
| P0 • Entry, redirects, agency | portal.template.json trusted, paths, authentication. IdP and tenant transitions are unknown. | Operator opens the approved entry point. Record only HTTPS origins, static paths and agency markers. Verify approved tenant and reject mismatches. Treat /app/business/rental/dashboard as a candidate until observed. |
| P0 • Staff login | session-recovery.ts and authentication. Send, delivery hints, expiry and rate limits need portal evidence. | Observe one authorized login with SMS preferred. Identify email fallback without sending a second message. Operator handles MFA privately. Confirm unique controls, masked hint, Send boundary, expiry, Verify and authenticated marker. Document human-only steps and error states from allowed evidence. Never provoke a lockout. |
| P0 • Reuse and expiry | portal-profile.ts, context-manager.ts. Session lifetime and storage type are unknown. | Revisit the dashboard in the same authorized session. Identify reuse, timeout, re-authentication and agency mismatch without exporting storage. Confirm a valid revisit makes no additional OTP request. |
| P0 • Existing agreement and reconciliation | confirmation, uae-policy.ts, create-rental.flow.ts. A click cannot prove registration. | With approved test data inspect read-only search for the full Diamond number within one agency. Identify exact agreement, company, active state, DID and receipt. Record zero, multiple, pending and rejected semantics where available. Ambiguity stays UNKNOWN_OUTCOME. |
| P1 • Vehicle and customer | wizard, selectors.template.json, field-adapters.ts. Actual lists, ID splits and validation are unknown. | Observe permitted screens only. Verify one registered, available plate and code with all additional keys. Identify Tourist, Resident and GCC requirements, English names, ID, passport, licence, dates, phone prefix, address, region and country controls. Confirm each exact selection and duplicate handling. |
| P1 • Agreement and staff | tars.mapper.ts, tars-create-rental.payload.ts. Date formats, fuel choices and employee identifiers require observation. | Compare an authorized test agreement with Car-Out, expected return in Dubai time and the agency employee list. Record calendar, minute precision, AM/PM, fuel range and unambiguous employee key. |
| P1 • Files and drivers | uploads, job-document.ts and field-adapters.ts. MIME types, limits, upload side effects and required identity relations are unknown. | Inspect accepted types, size, signatures, upload receipt and failure indicators. Verify when drivers appear and which files belong to each. Use dummy uploads only in a separately authorized test environment. Leave unsupported slots blocked. |
| P1 • Summary and declaration | wizard, confirmation, portal-external-mutation.ts. The step-four dialog, policy and actual write boundary are unknown. | Identify every write boundary before interacting. Stop before a possible write, declaration or Submit. Verify summary fields and documented company authority. Obtain success and rejection markers only from approved existing test records or a separately approved supervised test. Confirm staff-only login OTP. |
| P2 • Update, return, closure, settlement, cancellation | operations and matching flows. State preconditions and irreversible effects are unverified. | Inspect each permitted screen separately. Record navigation, inputs, confirmation, authoritative result, rejection, lookup and partial outcome for each. Never infer one operation from another. |
| P2 • Traffic fines | operations.fines and tars-fines.flow.ts. Query range, pagination, keys and export schema require evidence. | Review authorized synthetic examples. Confirm stable IDs, timezone, pagination, duplicate rules and error indicators. Keep scheduled cycles off. |

## Offline worksheet

From the discovery folder in a disposable verified extraction, use Windows PowerShell. No elevation or installation is required.

~~~powershell
$runtime = (Resolve-Path ..).Path
$work = Join-Path $env:LOCALAPPDATA ('Diamond-discovery-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work
& "$runtime\node.exe" .\evidence.cjs init "$work\observations.json"
& "$runtime\node.exe" .\evidence.cjs choices
Copy-Item .\selectors.template.json "$work\selectors.json"
Copy-Item .\portal.template.json "$work\portal.json"
& "$runtime\node.exe" .\evidence.cjs check "$work\observations.json"
& "$runtime\node.exe" .\check-profile.cjs "$work\portal.json"
& "$runtime\node.exe" "$runtime\validate.cjs" "$work\selectors.json"
~~~

Enter only stable CSS candidates, static paths, approved origins without query strings, and capability limits. Accepted MIME lists use commas without spaces. Never embed live values. Leave unknown fields blank. Exit 2 means incomplete, 1 means invalid, 0 means structurally complete. The selector checker uses a blank local page. None of these tools grants authorization.

After observation, sign out, close the browser and end AnyDesk. Have a second reviewer check the sanitized worksheet. Keep files outside the repository and release. Implement only matching adapter changes on the feature branch with synthetic tests. Approval requires an independently reviewed profile digest, agency and device binding, expiring operation grant, signed-off declaration policy where applicable, and supervised acceptance. No such grant or verified live adapter ships here.
