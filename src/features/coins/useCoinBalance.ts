import { useSyncExternalStore } from 'react'
import { authStore } from '../auth/store'
import { localProgressStore } from '../progress/store'
import { useDevMode } from '../../services/devMode'

/** What the player can spend right now: the account balance signed in, the
 * on-device one signed out. Null while the session is still resolving, when
 * neither is known to be right yet. */
export function useCoinBalance(): number | null {
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const local = useSyncExternalStore(localProgressStore.subscribe, localProgressStore.getState)
  const dev = useDevMode()
  if (dev) return Infinity
  if (auth.status === 'signedIn') return auth.coins
  return auth.status === 'signedOut' ? local.coins : null
}
