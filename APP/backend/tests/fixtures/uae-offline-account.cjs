// Preload only in the isolated TARS integration test with its fake payment provider.
if (process.env.NODE_ENV !== "test" || process.env.RUN_INTEGRATION !== "true" ||
    new URL(process.env.DATABASE_URL).pathname !== "/haidara_test" ||
    process.env.STRIPE_SECRET_KEY !== "sk_test_integration_fake") throw Error("Test configuration required");
const Stripe = require("stripe");
Stripe.resources.Accounts.prototype.retrieve = async () => ({ id:"acct_offline_fixture" });
