# RC5 scope

Synthetic TARS only. Consult the separate RC5 evidence report for actual runs. Prior results below are historical. Reboot and pre-login execution remain deferred.

# RC4 acceptance scope

RC4 includes the corrected Config.ps1 writer. Windows PowerShell 5.1 can serialize Get-Content provider properties around the device UUID. Reading and trimming the file directly keeps the validated ID a JSON string. Require a strict identity match on save and on the next authenticated heartbeat. The installer and dashboard share the corrected writer.

RC3 elevated acceptance passed delayed-auto registration with the dedicated account, Session 0 browser checks and the synthetic chain (11 successes, one expected UNKNOWN_OUTCOME). The operator subsequently confirmed all seven dashboard buttons, network recovery, export, original encrypted configuration restoration and cleanup. RC3 reboot and pre-login execution are DEFERRED. These results belong to RC3. See the accompanying release report for tests run on the final RC4 files.

## Historical registration checks

This unsigned internal release corrects service registration in Windows PowerShell 5.1. The developer acceptance session for RC2 verified the manifest and confirmed installation, then sc.exe displayed usage. A native argument probe reproduced the split at the space in Program Files. The equivalent RC2 config invocation returned 1639 before looking up the service.

The corrected create and config commands were inspected in a native child process under Windows PowerShell 5.1. Six path cases covered paths with and without spaces plus Unicode and punctuation. The quoted image path and dedicated virtual account each occupied one argument. No password option was supplied. The remaining four service command vectors and four invalid paths passed. The real sc.exe config parser reached the intentional invalid-name check and returned 123.

After service changes, the installer runs sc.exe qc and checks the quoted path, account, automatic start and delayed flag.
