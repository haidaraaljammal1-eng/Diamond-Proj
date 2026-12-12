/**
 * TARS intake lookups for the renter form.
 *
 * TARS_COUNTRIES mirrors the country list the TARS portal's searchable Country
 * dropdown uses (full country names, as observed on the portal and encoded in
 * the backend fake-portal fixture). TARS_EMIRATES mirrors the portal's Emirate
 * select. Keep both aligned with
 * APP/backend/tests/fixtures/fake-tars-portal/pages/contract-form.html.
 */
export const TARS_COUNTRIES = [
  "Afghanistan",
  "Albania",
  "Algeria",
  "Argentina",
  "Armenia",
  "Australia",
  "Austria",
  "Azerbaijan",
  "Bahrain",
  "Bangladesh",
  "Belarus",
  "Belgium",
  "Brazil",
  "Bulgaria",
  "Canada",
  "China",
  "Egypt",
  "France",
  "Georgia",
  "Germany",
  "Greece",
  "India",
  "Indonesia",
  "Iran",
  "Iraq",
  "Ireland",
  "Italy",
  "Japan",
  "Jordan",
  "Kazakhstan",
  "Kenya",
  "Kuwait",
  "Lebanon",
  "Malaysia",
  "Morocco",
  "Nepal",
  "Netherlands",
  "Nigeria",
  "Oman",
  "Pakistan",
  "Palestine",
  "Philippines",
  "Qatar",
  "Russia",
  "Saudi Arabia",
  "Singapore",
  "South Africa",
  "Spain",
  "Sri Lanka",
  "Sudan",
  "Syria",
  "Thailand",
  "Tunisia",
  "Turkey",
  "Ukraine",
  "United Arab Emirates",
  "United Kingdom",
  "United States",
  "Yemen",
] as const;

export const TARS_EMIRATES = [
  "Abu Dhabi",
  "Dubai",
  "Sharjah",
  "Ajman",
  "Umm Al Quwain",
  "Ras Al Khaimah",
  "Fujairah",
] as const;

export const TARS_GENDERS = ["MALE", "FEMALE"] as const;

export type TarsGender = (typeof TARS_GENDERS)[number];
