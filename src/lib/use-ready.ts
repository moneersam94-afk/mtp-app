import { useSyncExternalStore } from 'react';

const noSubscription = () => () => {};

/**
 * False in the HTML from the server, true once the page runs. Until then a form's buttons
 * cannot submit: the browser would send the form by itself, with its fields in the address.
 */
export function useReady(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
