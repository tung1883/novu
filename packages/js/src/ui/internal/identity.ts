import type { Novu } from '../../novu';

/**
 * Names the app, subscriber and context a client is signed in as, or `undefined` until the subscriber is known.
 * Encoded as a JSON tuple: ids may contain any separator, and two different identities must never read alike.
 */
export function getIdentityKey(novu: Novu): string | undefined {
  const { subscriberId } = novu;
  if (subscriberId === undefined) {
    return undefined;
  }

  return JSON.stringify([novu.applicationIdentifier, subscriberId, novu.contextKey]);
}

export function subscribeToIdentity(novu: Novu, onChange: () => void): () => void {
  return novu.on('session.initialize.resolved', onChange);
}

export function subscribeToSignIn(novu: Novu, onChange: () => void): () => void {
  const offPending = novu.on('session.initialize.pending', onChange);
  const offResolved = subscribeToIdentity(novu, onChange);

  return () => {
    offPending();
    offResolved();
  };
}

export type IdentitySwitchHandlers = {
  reset: () => void;
  refetch: () => void;
};

type ShownIdentity =
  | { kind: 'none' }
  | { kind: 'unavailable' }
  | { kind: 'signedIn'; key: string }
  | { kind: 'signedOut' };

const readShown = (novu: Novu): ShownIdentity => {
  const key = getIdentityKey(novu);
  if (key !== undefined) {
    return { kind: 'signedIn', key };
  }
  const { kind } = novu.signInState;

  return kind === 'signedOut' || kind === 'unavailable' ? { kind } : { kind: 'none' };
};

type Transition = { shown: ShownIdentity; reset: boolean; refetch: boolean };

/**
 * The first sign-in is not a switch: the view's own mount fetch covers it. A sign-in after an outage only refetches, as
 * the mount fetch failed with it. A sign-out only resets. Another subscriber or context, or any sign-in after a
 * sign-out, resets and refetches. A sign-in still running changes nothing.
 */
const transition = (shown: ShownIdentity, next: ShownIdentity): Transition => {
  const stay = { shown, reset: false, refetch: false };
  if (next.kind === 'none') {
    return stay;
  }
  if (next.kind !== 'signedIn') {
    if (shown.kind === 'signedOut' || (shown.kind === 'unavailable' && next.kind === 'unavailable')) {
      return stay;
    }

    return { shown: next, reset: shown.kind === 'signedIn', refetch: false };
  }
  switch (shown.kind) {
    case 'none':
      return { shown: next, reset: false, refetch: false };
    case 'unavailable':
      return { shown: next, reset: false, refetch: true };
    case 'signedIn':
      return shown.key === next.key ? stay : { shown: next, reset: true, refetch: true };
    case 'signedOut':
      return { shown: next, reset: true, refetch: true };
    default: {
      const unhandled: never = shown;

      return unhandled;
    }
  }
};

export function subscribeToIdentitySwitch(novu: Novu, { reset, refetch }: IdentitySwitchHandlers): () => void {
  let shown = readShown(novu);

  return subscribeToIdentity(novu, () => {
    const next = transition(shown, readShown(novu));
    shown = next.shown;
    if (next.reset) {
      reset();
    }
    if (next.refetch) {
      refetch();
    }
  });
}
