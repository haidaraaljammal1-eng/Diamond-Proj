/**
 * Side-effect import placed FIRST in Whapi unit tests: `src/config/env` parses
 * once, so the provider selection must be pinned before any module loads it.
 * No token is configured; connection rows carry credentials, and every HTTP
 * call in these tests goes through an injected fetch.
 */
process.env.WHATSAPP_PROVIDER = "WHAPI";
process.env.WHAPI_TOKEN = "";
process.env.WHAPI_API_URL = "https://gate.whapi.cloud";
