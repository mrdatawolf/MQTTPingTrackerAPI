import * as webpush from 'web-push';

// Prints a new VAPID key pair for .env (PLAN.md §8). Generate once per
// deployment and keep it: new keys invalidate every phone's subscription.
const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com   # a contact address for the push services');
