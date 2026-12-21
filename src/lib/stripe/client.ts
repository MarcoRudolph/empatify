import Stripe from 'stripe';

let client: Stripe | undefined;

/**
 * Stripe client for handling Pro plan subscriptions.
 *
 * Created on first use, not at module load, so `next build` can collect
 * route data in environments without STRIPE_SECRET_KEY (e.g. Vercel Preview).
 */
export function getStripe(): Stripe {
  if (client) return client;

  const apiKey = process.env.STRIPE_SECRET_KEY;
  if (!apiKey) {
    throw new Error('STRIPE_SECRET_KEY is not set');
  }

  client = new Stripe(apiKey, {
    apiVersion: '2025-10-29.clover',
    typescript: true,
  });
  return client;
}
