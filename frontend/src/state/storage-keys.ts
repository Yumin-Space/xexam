// Browser local storage key names. Since v0.2 everything uses the xexam.* prefix.
// Since v0.6 the unfinished exam and the settings cache belong to the signed-in user: their keys carry the user id, so
// another user signing in on the same browser never sees them. The owner is set when a user signs in (setStorageOwner).
export const paths = {
  /** The unfinished exam before v0.6 (one user); moved once to the first administrator who signs in on this browser */
  legacySession: 'xexam.session.v1',
  /** Before v0.5 the question language lived only here; now it is a server-side setting (read once for migration) */
  lang: 'xexam.lang.v1',
  /** First-paint cache of the server-side settings before v0.6 (one user); still read for the sign-in page */
  legacySettings: 'xexam.settings.v1',
  /** Id of the user who signed in last on this browser: their cached settings paint the page before the sign-in is known */
  lastUser: 'xexam.lastUser.v1',
  /**
   * sessionStorage: the language picked on the sign-in page, carried across the page reload that follows a sign-in after
   * someone else's sign-out (read and removed once at startup)
   */
  pendingLang: 'xexam.pendingLang.v1',
  /** v3.9, sessionStorage: what was chosen with the keys of the sign-in page (JSON `{theme?, uiLang?, handMode?}`), until somebody signs in in
   *  this tab (boot.js reads it too) */
  pendingLook: 'xexam.pendingLook.v1',
  /** Until v3.9 the hand-written look belonged to the browser ('1' / '0'). Everybody who used it takes it into their account once; then it is removed */
  legacyHand: 'xexam.handMode',
  /** The sign-in page's "Keep me signed in" tick, per browser ('1' / '0'; ticked when missing) */
  remember: 'xexam.remember',
  /** v3.1: the phone setup guide of this browser: JSON `{dismissed?, skippedInstall?}` (closed card, skipped install step) */
  guide: 'xexam.guide.v1',
} as const;

/** The unfinished exam of one user */
export const sessionKey = (userId: number): string => `xexam.u${userId}.session.v1`;
/** v3.8: what the server still has to hear about other unfinished sessions of one user (session-storage.ts `SyncExtras`) */
export const syncKey = (userId: number): string => `xexam.u${userId}.sync.v1`;
/** v3.9: what was chosen for the newest record that this browser saved (state/last-choice.ts) */
export const choiceKey = (userId: number): string => `xexam.u${userId}.choice.v1`;
/** v3.5: finished exams / practices of one user that still have to be sent (unsent-results.ts) */
export const unsentKey = (userId: number): string => `xexam.u${userId}.unsent.v1`;
/** Whether the answer sheet of the practice / exam page is expanded on phones (QZ-5): per user and browser */
export const sheetOpenKey = (userId: number): string => `xexam.u${userId}.sheetOpen.v1`;
/** v3.1: the setup guide's test notification of one user on this browser: '1' = sent, '2' = confirmed as arrived */
export const guideTestKey = (userId: number): string => `xexam.u${userId}.guideTest.v1`;
/** v3.1: when this browser last confirmed its push subscription to the server for one user (JSON `{e: endpoint, t: unix seconds}`) */
export const pushConfirmKey = (userId: number): string => `xexam.u${userId}.pushConfirmed.v1`;
/** v3.1: one user already answered the notification gate's choice on this browser ('1'): it is not asked again */
export const pushChoiceKey = (userId: number): string => `xexam.u${userId}.pushChoice.v1`;
/** v3.8: the half-written AI Chat messages of one user (domain/ai-drafts.ts); removed on sign-out */
export const aiDraftsKey = (userId: number): string => `xexam.u${userId}.aiDrafts.v1`;
/** v3.8: when this user last signed out here (ms): a window still open from before stores no AI Chat drafts any more */
export const aiDraftsOutKey = (userId: number): string => `xexam.u${userId}.aiDraftsOut.v1`;
/** First-paint cache of one user's settings */
export const settingsKey = (userId: number): string => `xexam.u${userId}.settings.v1`;

let owner: number | null = null;

/** The user whose browser data (unfinished exam, settings cache) is read and written; null = nobody signed in */
export function storageOwner(): number | null {
  return owner;
}

export function setStorageOwner(userId: number | null): void {
  owner = userId;
}
