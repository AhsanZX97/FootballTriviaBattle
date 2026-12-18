import { useSyncExternalStore } from 'react'
import { authStore } from '../auth/store'
import { localProgressStore } from '../progress/store'
import { claimableReward } from '../../services/dailyChallenges'

/** Today's login-reward position, from the account when signed in and from the
 * device when signed out. */
export function useRewardStatus() {
  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const local = useSyncExternalStore(localProgressStore.subscribe, localProgressStore.getState)
  // While `loading`, neither source is settled — read the account's (zeroed)
  // state rather than offering a local claim the session is about to replace.
  const useLocal = auth.status === 'signedOut'
  const source = useLocal ? local : auth
  return {
    signedIn: auth.status === 'signedIn',
    useLocal,
    status: claimableReward(source.dailyRewardStreak, source.lastDailyRewardDate),
  }
}
