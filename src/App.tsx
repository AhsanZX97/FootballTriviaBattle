import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { IntroScreen } from './features/menu/IntroScreen'
import { TopBar } from './features/menu/components/TopBar'
import { SettingsPopup } from './features/menu/components/SettingsPopup'
import { MatchScreen } from './features/match/MatchScreen'
import { matchStore } from './features/match/store'
import { LobbyScreen } from './features/lobby/LobbyScreen'
import { lobbyStore } from './features/lobby/store'
import { DailyQuestionScreen } from './features/dailyQuestion/DailyQuestionScreen'
import { LevelScreen } from './features/levels/LevelScreen'
import { LevelQuestion } from './features/levels/LevelQuestion'
import { LevelUnlockPopup } from './features/levels/LevelUnlockPopup'
import { levelUnlockStore } from './features/levels/unlockStore'
import { AuthScreen } from './features/auth/AuthScreen'
import { authStore } from './features/auth/store'
import { presenceStore } from './features/friends/presenceStore'
import { friendsStore } from './features/friends/store'
import { ChallengeOverlay } from './features/friends/components/ChallengeOverlay'
import { ChallengeCountdown } from './features/friends/components/ChallengeCountdown'
import { FriendsPopup } from './features/friends/components/FriendsPopup'
import { ShopPopup } from './features/shop/components/ShopPopup'
import { GetCoinsPopup } from './features/coins/components/GetCoinsPopup'
import { coinsStore } from './features/coins/store'
import { removeAdsStore } from './features/removeAds/store'
import { DailyRewardPopup } from './features/challenges/components/DailyRewardPopup'
import { localProgressStore } from './features/progress/store'
import { claimableReward } from './services/dailyChallenges'
import type { MatchReadySession } from './features/lobby/store'
import { playTheme, stopTheme } from './services/sound'
import { isNative } from './services/platform'
import { devMode } from './services/devMode'

type Screen = 'intro' | 'lobby' | 'match' | 'auth' | 'test' | 'level' | 'levelQuestion' | 'dailyQuestion'

// `null` in release builds, so the import and its chunk are dropped entirely.
const TestModeScreen = __TEST_MODE__
  ? lazy(() => import('./features/testMode/TestModeScreen').then((m) => ({ default: m.TestModeScreen })))
  : null

// Dev-account controls. `import.meta.env.DEV` is a build-time constant, so this
// is `null` in every production build and the chunk is never emitted.
const DevPanel = import.meta.env.DEV
  ? lazy(() => import('./features/dev/DevPanel').then((m) => ({ default: m.DevPanel })))
  : null

function App() {
  const [screen, setScreen] = useState<Screen>('intro')
  // The test-mode sandbox is a pitch on screen too: same music, top bar and wake lock as a match.
  const onPitch = screen === 'match' || screen === 'test'
  // Where the current match exits to. Captured at launch so it can't be
  // disturbed by the store reset the exit buttons trigger before onExit runs.
  const [matchExit, setMatchExit] = useState<'intro' | 'lobby'>('intro')
  // The level grid being browsed, and the card opened from it.
  const [level, setLevel] = useState(1)
  const [levelQuestionId, setLevelQuestionId] = useState<string | null>(null)
  // The locked level being offered for sale, opened from the home ladder.
  const [lockedLevel, setLockedLevel] = useState<number | null>(null)
  // Friends picker opened from the lobby's FRIENDLY MATCH button. App owns it so
  // the lobby screen stays free of the friends/presence module graph.
  const [friendsPickerOpen, setFriendsPickerOpen] = useState(false)
  // Shop opened from the intro menu. App owns it for the same reason as the
  // friends picker — the intro screen stays free of the shop's module graph.
  const [shopOpen, setShopOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // "Get coins" popup, opened by tapping the top-bar coin counter. App owns it
  // for the same reason as the shop, and because the counter lives in TopBar.
  const [getCoinsOpen, setGetCoinsOpen] = useState(false)
  // An accepted challenge waits here through the 3-2-1 overlay, then starts.
  const [challengeMatch, setChallengeMatch] = useState<MatchReadySession | null>(null)
  // Daily login reward: auto-shows once per app session when a claim is waiting.
  // Dismissing (claim or close) sets this so it doesn't reappear this session.
  const [dailyDismissed, setDailyDismissed] = useState(false)

  const auth = useSyncExternalStore(authStore.subscribe, authStore.getState)
  const local = useSyncExternalStore(localProgressStore.subscribe, localProgressStore.getState)
  // Signed out, the same cycle runs against on-device state — a player with no
  // account is exactly who this reward is meant to bring back tomorrow. Never
  // while `loading`: the session may still resolve into a signed-in profile
  // whose streak is the real one.
  const dailyClaimable =
    auth.status === 'signedIn'
      ? claimableReward(auth.dailyRewardStreak, auth.lastDailyRewardDate).claimable
      : auth.status === 'signedOut' &&
        claimableReward(local.dailyRewardStreak, local.lastDailyRewardDate).claimable
  const showDailyReward =
    screen === 'intro' &&
    dailyClaimable &&
    !dailyDismissed &&
    !shopOpen &&
    !settingsOpen &&
    !getCoinsOpen &&
    lockedLevel === null &&
    !challengeMatch

  // theme plays over the menus, stops for the match, resumes on the way back
  useEffect(() => {
    if (onPitch) stopTheme()
    else playTheme()
  }, [onPitch])

  // A friend challenge (from either side) resolves to a live match: hold the
  // session so the 3-2-1 overlay can play (same pre-match beat as quick match),
  // then start it. The presence socket is already this session's match socket.
  useEffect(() => {
    return presenceStore.onMatchReady((session) => setChallengeMatch(session))
  }, [])

  // Wire the two friends stores together without either importing the other:
  // outgoing friend actions ping the other user via presence; an incoming ping
  // refreshes our friends list live (so the request badge appears at once).
  useEffect(() => {
    friendsStore.setNotifier((ids) => void presenceStore.notifyFriends(ids))
    return presenceStore.onFriendsChanged(() => void friendsStore.refresh())
  }, [])

  // Keep the presence watch list in step with the friends list so the online
  // dots track live (watchPresence no-ops when the ids haven't changed).
  useEffect(() => {
    const push = () =>
      presenceStore.watchPresence(friendsStore.getState().friends.map((f) => f.id))
    push()
    return friendsStore.subscribe(push)
  }, [])

  // The presence socket hands itself to the match on a challenge, so it needs
  // re-opening whenever we're back on a menu screen and still signed in (the
  // initial connect is driven by the auth store; this covers post-match).
  useEffect(() => {
    if (screen !== 'match' && authStore.getState().status === 'signedIn') {
      void presenceStore.connect()
    }
    // the lobby-only friends picker shouldn't survive a screen change
    if (screen !== 'lobby') setFriendsPickerOpen(false)
    // nor should the intro-only shop and level unlock offer
    if (screen !== 'intro') {
      setShopOpen(false)
      setLockedLevel(null)
    }
  }, [screen])

  // Android hardware back button (native only). Registered once; a ref feeds it
  // the live screen so it doesn't need re-subscribing on every navigation.
  const screenRef = useRef(screen)
  useEffect(() => {
    screenRef.current = screen
  }, [screen])
  // Same trick for the shop: back should dismiss it rather than quit the game.
  const shopOpenRef = useRef(shopOpen)
  useEffect(() => {
    shopOpenRef.current = shopOpen
  }, [shopOpen])
  const lockedLevelRef = useRef(lockedLevel)
  useEffect(() => {
    lockedLevelRef.current = lockedLevel
  }, [lockedLevel])
  const getCoinsOpenRef = useRef(getCoinsOpen)
  useEffect(() => {
    getCoinsOpenRef.current = getCoinsOpen
  }, [getCoinsOpen])
  const settingsOpenRef = useRef(settingsOpen)
  useEffect(() => {
    settingsOpenRef.current = settingsOpen
  }, [settingsOpen])

  // A match can start while the popup is open (an accepted friend challenge
  // runs its countdown over the top of it), so close it on the way in rather
  // than have it reappear when the match ends.
  useEffect(() => {
    if (screen === 'match') {
      setGetCoinsOpen(false)
      setSettingsOpen(false)
    }
  }, [screen])

  // Finish any coin-pack purchase the app died in the middle of — paid for at
  // Google but never credited here. Keyed on sign-in because crediting needs an
  // account, and a purchase easily outlives the session that made it. A no-op
  // on web and when Play is holding nothing.
  useEffect(() => {
    if (auth.status === 'signedIn') void coinsStore.recoverPurchases()
  }, [auth.status])

  // Restores Remove Ads and bought levels on a fresh install, and notices a refund.
  useEffect(() => {
    void removeAdsStore.refresh()
    void levelUnlockStore.refresh()
  }, [])
  useEffect(() => {
    if (!isNative) return
    let handle: { remove: () => void } | undefined
    let cancelled = false
    void import('@capacitor/app').then(({ App: CapApp }) => {
      void CapApp.addListener('backButton', () => {
        const s = screenRef.current
        // The coins popup can be open over intro, lobby or auth, and back
        // should dismiss it before it navigates anywhere.
        if (s !== 'match' && getCoinsOpenRef.current) setGetCoinsOpen(false)
        else if (s !== 'match' && settingsOpenRef.current) setSettingsOpen(false)
        else if (s === 'intro' && lockedLevelRef.current !== null) setLockedLevel(null)
        else if (s === 'intro' && shopOpenRef.current) setShopOpen(false)
        else if (s === 'intro') void CapApp.exitApp()
        else if (s === 'levelQuestion') setScreen('level')
        else if (s === 'lobby') {
          // Leaving mid-search or mid-countdown has to drop the socket too, or
          // the server plays the match on without us.
          lobbyStore.cancel()
          setScreen('intro')
        } else if (s === 'auth' || s === 'test' || s === 'level' || s === 'dailyQuestion') setScreen('intro')
        // in a match the on-screen buttons own every exit
      }).then((h) => {
        if (cancelled) h.remove()
        else handle = h
      })
    })
    return () => {
      cancelled = true
      handle?.remove()
    }
  }, [])

  // Keep the screen awake during a match (native only) — the opponent's kick
  // can leave the player watching without touching the screen.
  useEffect(() => {
    if (!isNative) return
    void import('@capacitor-community/keep-awake').then(({ KeepAwake }) => {
      if (onPitch) void KeepAwake.keepAwake()
      else void KeepAwake.allowSleep()
    })
  }, [onPitch])

  let content
  if (screen === 'match') {
    content = (
      <MatchScreen onExit={() => setScreen(matchExit)} onMainMenu={() => setScreen('intro')} />
    )
  } else if (screen === 'lobby') {
    content = (
      <LobbyScreen
        onBack={() => setScreen('intro')}
        onFriendlyMatch={() => setFriendsPickerOpen(true)}
        onMatchReady={(session) => {
          matchStore.start1v1(session)
          // Lobby's job is done — clear it so returning here shows the name
          // form, not a replay of this match's found/countdown sequence.
          lobbyStore.reset()
          setMatchExit('lobby')
          setScreen('match')
        }}
      />
    )
  } else if (screen === 'test' && TestModeScreen) {
    content = (
      <Suspense fallback={null}>
        <TestModeScreen onExit={() => setScreen('intro')} />
      </Suspense>
    )
  } else if (screen === 'level') {
    content = (
      <LevelScreen
        level={level}
        onBack={() => setScreen('intro')}
        onOpen={(questionId) => {
          setLevelQuestionId(questionId)
          setScreen('levelQuestion')
        }}
      />
    )
  } else if (screen === 'levelQuestion' && levelQuestionId) {
    content = (
      <LevelQuestion
        key={levelQuestionId}
        questionId={levelQuestionId}
        onBack={() => setScreen('level')}
        onNext={(id) => setLevelQuestionId(id)}
      />
    )
  } else if (screen === 'dailyQuestion') {
    content = <DailyQuestionScreen onBack={() => setScreen('intro')} />
  } else if (screen === 'auth') {
    content = <AuthScreen onBack={() => setScreen('intro')} onAuthenticated={() => setScreen('intro')} />
  } else {
    content = (
      <IntroScreen
        onPlayNow={() => {
          // fresh identity each visit — the lobby never reuses last session's name
          lobbyStore.rerollName()
          setScreen('lobby')
        }}
        onOpenLevel={(n) => {
          setLevel(n)
          setScreen('level')
        }}
        onLockedLevel={setLockedLevel}
        onDailyQuestion={() => setScreen('dailyQuestion')}
        onShop={() => setShopOpen(true)}
      />
    )
  }

  return (
    <>
      <TopBar
        screen={onPitch ? 'match' : screen}
        onGetCoins={() => setGetCoinsOpen(true)}
        onSettings={() => setSettingsOpen(true)}
      />
      {!onPitch && <ChallengeOverlay />}
      {content}
      {friendsPickerOpen && screen === 'lobby' && (
        <FriendsPopup
          onClose={() => setFriendsPickerOpen(false)}
          onChallenge={(friendId, username) => {
            void presenceStore.challenge(friendId, username)
            setFriendsPickerOpen(false)
          }}
        />
      )}
      {shopOpen && screen === 'intro' && (
        <ShopPopup onClose={() => setShopOpen(false)} onGetCoins={() => setGetCoinsOpen(true)} />
      )}
      {lockedLevel !== null && screen === 'intro' && (
        <LevelUnlockPopup
          level={lockedLevel}
          onClose={() => setLockedLevel(null)}
          onUnlocked={() => {
            setLevel(lockedLevel)
            setScreen('level')
          }}
        />
      )}
      {settingsOpen && screen !== 'match' && (
        <SettingsPopup
          onClose={() => setSettingsOpen(false)}
          onSignIn={() => setScreen('auth')}
          onTestMode={TestModeScreen ? () => setScreen('test') : undefined}
        />
      )}
      {getCoinsOpen && screen !== 'match' && (
        <GetCoinsPopup onClose={() => setGetCoinsOpen(false)} />
      )}
      {DevPanel && devMode.isAvailable() && (
        <Suspense fallback={null}>
          <DevPanel />
        </Suspense>
      )}
      {showDailyReward && <DailyRewardPopup onClose={() => setDailyDismissed(true)} />}
      {challengeMatch && screen !== 'match' && (
        <ChallengeCountdown
          session={challengeMatch}
          onDone={() => {
            matchStore.start1v1(challengeMatch)
            setMatchExit('intro')
            setScreen('match')
            setChallengeMatch(null)
          }}
        />
      )}
    </>
  )
}

export default App
