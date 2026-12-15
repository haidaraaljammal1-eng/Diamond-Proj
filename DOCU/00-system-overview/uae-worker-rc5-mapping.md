# UAE worker field map • RC5

Car-Out is the only creation trigger. The worker receives a server-hydrated snapshot, never an arbitrary path. “Tested” below refers to synthetic data. Every real operation remains closed. T = tourist, R = resident, G = GCC. Required means an internal precondition unless marked for observation. Missing data parks the job in Diamond.

| TARS field | Diamond source | Need and category | Conversion and validation | Offline support and remaining observation |
|---|---|---|---|---|
| Company and agency | Contract.companyId, company.code, TarsPortalAccount | Required all | Bind server company, device, job and account lease | Company tested. Confirm agency switch and unique agency marker |
| Plate | Vehicle.plateNumber | Required all | Exact full string. No partial match | Synthetic inventory. Confirm issuer, class and plate normalization |
| Code | Contract.officialReviewDraft.plateCode | Required all | Exact code joined to plate for synthetic selection | Confirm separate codes and other identity keys |
| Registration and availability | Portal inventory | Required all | One enabled exact option plus availability flag | Unique synthetic record. Identify real registration, availability and duplicate markers |
| Odometer | Contract.carOut.mileageOut | If present all | Use recorded value | Confirm unit and requiredness |
| Category | Customer.renterCategory, identityNumber, nationality | Required all | Stored category first. Legacy classification uses identity then GCC nationality tokens | T exercised. R and G stopped by categoryPolicy pending evidence |
| Passport number | Current passport extraction, Customer.passportNumber | Required T | Retain original string, preserve leading zeros | Whole value in first synthetic field only. Confirm split semantics |
| Passport issuer | Passport extraction.issuingCountry, Customer.passportIssuingCountry | Required T | No invented mapping | Confirm country vs authority and lookup values |
| Passport issue and expiry | Current extraction, customer passport dates | Required T | Preserve calendar day, reject invalid dates | Confirm date widgets and validity rules |
| Emirates ID | Customer.identityNumber | Required R, rules pending G | Retain original value. Never derive from passport | R and G blocked until exact category and ID rules are known |
| Licence | Current driving licence extraction, latest VALID verification, customer licence number | Required all | Preserve identifier string | First synthetic input only. Verify splits, type and country rules |
| Licence authority | Extraction.placeOfIssue, Customer.drivingLicensePlaceOfIssue | Required all | Exact supplied value | Verify issuing authority lookup |
| Licence dates | Extraction, VALID verification, Customer.drivingLicenseIssueDate and expiry | Expiry required all, issue if present | Calendar-only values, no Dubai time conversion | Confirm controls, validity and international licence requirements |
| English first and last names | Passport extraction, split Customer.name fallback | Both required all | Trim, no transliteration | Verify multi-part names. No independent proof that the fallback is English |
| Gender | Passport.sex, Customer.gender | Required all | Normalize known M/F values, reject unknown | Confirm option keys |
| Birth date | Passport, licence extraction, Customer.dateOfBirth | Required all | Calendar date | Confirm format and age rules |
| Nationality | Customer.nationality, passport, licence extraction | Required all | Retain source | Verify exact vocabulary |
| Address | Customer.address | Required all | Preserve value | Confirm field length and script |
| City | Customer.city | If present all | Preserve value | Confirm requiredness and lookup |
| Region | Customer.region | If present all | Unique exact select | Confirm region vs emirate |
| Country | Customer.country | If present all | Exact datalist match | Confirm keys and applicability |
| Mobile and prefix | Customer.mobile | Required all | Accept UAE 5 plus eight digits, optional 0, +971, 971 or 00971. Verify +971 separately | Unsupported international prefixes pause. Confirm alternatives |
| Email | None sent | Optional all | Leave empty | Confirm optional control |
| Agreement | Contract.contractNumber | Required all | Exact original number checked against job and summary | Confirm display and authoritative lookup |
| Actual start | Contract.activatedAt | Required all | Split instant after Asia/Dubai conversion | Test covers rollover, noon and midnight. Confirm portal precision |
| Expected return | Contract.endAt | Required all | Same conversion, later than start | Confirm format and rounding rules |
| Employee | Contract.carOut.performedBy → active User.tarsEmployeeName | Required all | Exactly one assigned company. Exact employee option | Missing value pauses. Verify unique TARS identifier per agency |
| Fuel | Contract.carOut.fuelOut | Required all | Known fractions to integer eighths. Zero, invalid or unsupported values stop | Confirm scale, empty and full behavior |
| Signed PDF | Acceptance, HIRER signature and existing contract PDF generator | Required all | Generate for the leased active contract. Validate bytes, size and digest | PDF exercised with generated fixture. Verify official final rendering and allowed MIME before enabling |
| Passport and licence uploads | Active ContractDocument of each type → Attachment | Required T | Require one current association, checksum and size. No browser path | Synthetic PNG uploads. Confirm permitted formats, counts, sides and limits |
| Identity upload | No independent ID attachment relation | Unresolved R/G | Reserved slot denied without an authoritative association | Blocked. Determine legal source and evidence needed |
| Driver fields | OfficialContractReviewDraft.additionalDriverName, additionalDriverNationality, additionalDriverLicenseNumber | Only if present | Require all three when any is present | One driver tested. Verify multiple drivers and other mandatory values |
| Driver documents | No current driver-specific attachment relation | Required when present in fixture | Separate driverIdentity and driverLicense slots. Never substitute renter documents | Synthetic uploads only. Business lookup blocked pending ownership model |
| Summary | Name, plate, agreement, start, employee, fuel, attachment counts | Required all | Stop on a mismatch before declaration | Confirm real fields, driver identity, return time and modal meanings |
| Declaration | No approved legal policy | Mandatory gate | Synthetic fixture only. No live grant exists | Require explicit agency authorization and reviewed text |
| Confirmation and recovery | TarsContractIntegration, TarsPortalJob, external DID and receipt | Required all | Existing DID prevents resubmit. Intent is durable before Submit. Missing confirmation is uncertain | Verify active marker, exact agreement and agency lookup before reconciliation. No real query implemented |

The official API provider is separate. Portal mode returns a non-required renter OTP state. Staff login challenges alone use the global Diamond card. No OTP is sent to a renter for portal creation, signing, payment or handover.
