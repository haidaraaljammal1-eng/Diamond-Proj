# Authorized TARS discovery session

This kit is for manual observation. It never grants access or enables automation.

## Before the session

- Record the approval reference, session date, authorized UAE operator, independent reviewer, permitted agencies, tenant, approved hostnames, allowed reads and explicit stop conditions in the organization's restricted change record.
- Confirm the office PC is physically in the UAE and uses the approved local connection. Record only the region verdict and approval reference. Do not copy IP addresses or infrastructure details into the worksheet.
- Keep the DEMO service stopped. Never transfer its ProgramData, API key, browser state or test database. Use a separate approved operator-controlled clean browser. No saved employee profile.
- Agree the AnyDesk time window. Use an attended session with recording, clipboard and file transfer off. Keep the operator in control. Pause screen sharing during secrets, OTP, human challenges or any customer record display. End access immediately if scope changes.
- Use only approved synthetic sandbox records for any observation that could submit a transaction. No scheduled cycles or automatic clicks. Stop before any submit, fee, OTP request, resend or other external effect outside written scope.

## Observe with the operator

1. Confirm login path category, identity-provider transition and agency selection. Check that the selected agency stays visible and distinguishable. Record roles only.
2. Identify staff and renter verification separately. Determine CREATE timing relative to the renter challenge. Record sequence and challenge category in the approved change record. Leave all challenges to the operator.
3. Observe expiry, logout and failed authentication without provoking a lockout. Stop on CAPTCHA, permission errors, unexpected redirects or unrecognized tenants.
4. For create, modification, return, closure, settlement and cancellation identify the last reversible step, first possible mutation, success indicator, validation state and authoritative lookup after interruption. Never repeat an ambiguous submit. Escalate for reconciliation.
5. For fines and Salik, identify explicitly allowed filters, pagination, read versus export behavior and the type of authoritative identifier for deduplication. Never collect actual identifiers or file contents.
6. Have a second reviewer confirm the observation and match count. Unknowns stay unknown. Keep success and error states distinct.

## Offline files

Extract a disposable copy of the verified RC4 ZIP. Use its bundled runtime and discovery folder. No service installation is necessary for observation. From PowerShell in this kit directory use an approved private working folder outside the kit and Git.

~~~powershell
$runtime = (Resolve-Path ..).Path
$work = Join-Path $env:LOCALAPPDATA ('Diamond-discovery-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work
& "$runtime\node.exe" .\evidence.cjs init "$work\observations.json"
& "$runtime\node.exe" .\evidence.cjs choices
Copy-Item .\selectors.template.json "$work\selectors.json"
& "$runtime\node.exe" .\evidence.cjs check "$work\observations.json"
~~~

The worksheet accepts only the listed categories. Exit 2 means review is incomplete, 1 means invalid, and 0 means structurally reviewed. No exit code authorizes live access. Keep the restricted approval record separate.

Record only stable, non-identifying static CSS candidates in the selector copy. Leave unavailable selectors blank. Never copy page text, OTP, query strings, cookies, HTML, HAR, screenshot, database, QR, session tokens or customer-specific values. If an observed operation has no corresponding selector key, leave it unresolved in the review record. Use the disposable RC4 extraction for syntax checks only.

~~~powershell

& "$runtime\node.exe" "$runtime\validate.cjs" "$work\selectors.json"
~~~

The selector validator opens a blank headless page. Exit 2 means incomplete. Syntax does not establish a match on the real portal. Verify matches manually in the authorized session. Do not substitute synthetic selectors or edit the release.

## Close

Sign out, close the clean browser, end AnyDesk and confirm remote access ended. Transfer only reviewed sanitized observations through an approved channel. Record unresolved steps, operator sign-off, reviewer and next approval in the change record. Require separate authorization, verified selectors, reconciliation checks, a production configuration review and supervised acceptance before any live operation.
