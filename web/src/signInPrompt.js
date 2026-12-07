import { onSignedOut, signIn, canAutoSignIn } from './api.js';

// What the page does when an /api call finds the Cloudflare Access session
// gone: go to the login straight away if the app is on screen, otherwise wait
// until it is. If that was just tried, show a "Sign in" banner instead, so a
// failed sign-in can't turn into a redirect loop. DOM wiring only; the
// decisions are in api.js.
export function setupSignInPrompt({ banner, button }) {
  let signedOut = false;

  function attempt() {
    if (!signedOut || document.visibilityState !== 'visible') return;
    if (canAutoSignIn()) signIn();
    else banner.hidden = false;
  }

  button.addEventListener('click', () => signIn());
  document.addEventListener('visibilitychange', attempt);
  onSignedOut(() => {
    if (signedOut) return;
    signedOut = true;
    attempt();
  });

  // Call after any /api call succeeds: the session is fine again.
  return function signedIn() {
    signedOut = false;
    banner.hidden = true;
  };
}
