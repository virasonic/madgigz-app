// A one-shot note between two client components on a past show's page: the
// "Were you here?" toggle (which sits a screen and a half down on a phone) and
// the "Your night" block that appears at the top once the fan has said yes.
// sessionStorage rather than state, because the block does not exist until the
// server re-renders the page - there is nothing mounted to hand a prop to.
const KEY = "mgz-my-night-focus";

export function requestMyNightFocus(eventId: string) {
  try {
    sessionStorage.setItem(KEY, eventId);
  } catch {
    // Private mode or storage disabled: the block still appears, just unannounced.
  }
}

/** True once, for the show that asked. */
export function takeMyNightFocus(eventId: string): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== eventId) return false;
    sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
