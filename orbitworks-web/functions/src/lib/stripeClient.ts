import Stripe from "stripe";
import { defineSecret } from "firebase-functions/params";

// docs/custom-card-plan.md decision 4: the Stripe secret key reaches Cloud
// Functions only through Secret Manager (same secret name the website's App
// Hosting backend uses), never a params .env file or client code.
export const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");

// Same pinned API version as the website (lib/stripe/server.ts).
export const STRIPE_API_VERSION = "2024-06-20" as Stripe.LatestApiVersion;

let client: Stripe | null = null;
export function getStripe(): Stripe {
  if (!client) client = new Stripe(STRIPE_SECRET_KEY.value(), { apiVersion: STRIPE_API_VERSION });
  return client;
}
