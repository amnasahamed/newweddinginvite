// Shared "Sign in with Google" button for the studio, partner and admin pages.
// Uses Google Identity Services in popup mode, so the page (and any unsaved editor state) stays put.
// The button only appears when the Worker reports a GOOGLE_CLIENT_ID.

const GSI_SRC = 'https://accounts.google.com/gsi/client';
// Google blocks sign-in inside Instagram and Facebook in-app browsers; those visitors use the email code instead.
const IN_APP_BROWSER = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Messenger/i;

export function googleSignInSupported(userAgent = navigator.userAgent) {
  return !IN_APP_BROWSER.test(userAgent || '');
}

let configPromise = null;
let scriptPromise = null;
let initialisedFor = '';
let activeHandler = null;

function loadClientId() {
  configPromise ||= fetch('/api/auth/google/config', { headers: { Accept: 'application/json' } })
    .then((response) => (response.ok ? response.json() : {}))
    .then((data) => String(data?.clientId || ''))
    .catch(() => '');
  return configPromise;
}

function loadScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  scriptPromise ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Google sign-in could not load.'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * Renders a Google button into `container` and calls `onCredential(idToken)` after the person picks an account.
 * Resolves to true when the button is shown, false when Google sign-in is not configured or cannot load.
 * One page shares a single Google callback: the most recently mounted handler receives credentials.
 */
export async function mountGoogleSignIn(container, onCredential, { theme = 'outline', text = 'continue_with', width } = {}) {
  if (!container || !googleSignInSupported()) return false;
  const clientId = await loadClientId();
  if (!clientId) return false;
  try {
    await loadScript();
  } catch {
    return false;
  }
  activeHandler = onCredential;
  if (initialisedFor !== clientId) {
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (response) => { if (response?.credential) activeHandler?.(response.credential); },
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true
    });
    initialisedFor = clientId;
  }
  const measured = container.parentElement?.clientWidth || container.clientWidth || 0;
  const buttonWidth = Math.round(Math.min(400, Math.max(220, width || measured || 320)));
  container.replaceChildren();
  window.google.accounts.id.renderButton(container, {
    type: 'standard', theme, size: 'large', text, shape: 'pill', logo_alignment: 'left', width: buttonWidth
  });
  container.hidden = false;
  container.classList.remove('hidden');
  container.closest('[data-google-signin-group]')?.classList.remove('hidden');
  return true;
}

/** Posts a Google credential to a sign-in endpoint and returns the parsed JSON, throwing with the server's message. */
export async function postGoogleCredential(path, credential, extra = {}) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ ...extra, credential })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Google sign-in failed. Please try again.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
