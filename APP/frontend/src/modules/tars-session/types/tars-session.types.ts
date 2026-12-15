export type TarsPortalKind = "TARS" | "SALIK";

export type TarsPortalSessionStatus =
  | "NOT_CONFIGURED"
  | "LOGGED_OUT"
  | "LOGGING_IN"
  | "WAITING_OTP"
  | "ACTIVE"
  | "ERROR";

export interface TarsSessionRow {
  companyId: number;
  companyCode: string;
  companyName: string;
  portal: TarsPortalKind;
  sessionStatus: TarsPortalSessionStatus;
  sessionExpiresAt: string | null;
  lastLoginAt: string | null;
  lastFailureCode: string | null;
  enabled: boolean;
  dryRun: boolean;
  credentialsConfigured: boolean;
  loginUsername: string | null;
  passwordHint: string | null;
  maskedDestination?: string | null;
  challengeId?: string | null;
  otpState?: "pending" | "verifying" | null;
  loginOtpExpiresAt: string | null;
  activeLoginJobId: string | null;
}
