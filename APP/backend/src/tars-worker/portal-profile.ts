// Only the synthetic adapter is compiled for execution. Discovery input is inert.
export function fixtureProfile(base: string) {
  const u = new URL(base);
  if (
    process.env.NODE_ENV !== "test" ||
    Number(u.port) < 1024 ||
    u.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(u.hostname) ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    return null;
  return {
    origins: [u.origin],
    login: "/",
    dashboard: "/home",
    challenge: "/otp",
    authenticated: '[data-testid="session-active"]',
    expired: '[data-testid="session-expired"]',
    rejected: '[data-testid="otp-error"]',
    sms: "#staff-sms",
    email: "#staff-email",
    send: "#staff-send",
    blocks: [
      ["#challenge-human", "HUMAN_VERIFICATION_REQUIRED"],
      ["#challenge-locked", "AUTH_LOCKED"],
      ["#challenge-rate", "AUTH_RATE_LIMITED"],
      ["#challenge-expired", "PORTAL_LOGIN_OTP_TIMEOUT"],
    ] as const,
  };
}
