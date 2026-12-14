# RC3 installer verification

This unsigned internal release corrects service registration in Windows PowerShell 5.1. The developer acceptance session for RC2 verified the manifest and confirmed installation, then sc.exe displayed usage. A native argument probe reproduced the split at the space in Program Files. The equivalent RC2 config invocation returned 1639 before looking up the service.

The corrected create and config commands were inspected in a native child process under Windows PowerShell 5.1. Six path cases covered paths with and without spaces plus Unicode and punctuation. The quoted image path and dedicated virtual account each occupied one argument. No password option was supplied. The remaining four service command vectors and four invalid paths passed. The real sc.exe config parser reached the intentional invalid-name check and returned 123.

After service changes, the installer runs sc.exe qc and checks the quoted path, account, automatic start and delayed flag. These checks require administrator consent and actual installation. Record their result in the Windows acceptance report. No successful SCM installation or live portal operation is claimed here.

RC2 synthetic runtime results are historical. See the accompanying RC3 evidence for final artifact verification.
