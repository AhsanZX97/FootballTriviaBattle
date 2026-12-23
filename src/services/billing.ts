import { isNative } from './platform'

/**
 * Google Play Billing, wrapped so the rest of the app never imports the plugin
 * directly. Same shape as ads.ts: the native module is imported lazily on
 * first use, so the web build never downloads it and boot is never slowed by
 * a store that most sessions won't touch.
 *
 * Nothing here decides what a purchase is worth or whether it was real — that
 * is the verify-coin-purchase edge function's job. This module only drives the
 * store UI and hands the resulting token over.
 */

let billingModule: Promise<typeof import('@capgo/native-purchases')> | null = null
function billing() {
  billingModule ??= import('@capgo/native-purchases')
  return billingModule
}

/** The one-time "Remove Ads" product. Unlike a coin pack it is never consumed:
 * Play remembering it is what makes it permanent. */
export const REMOVE_ADS_PRODUCT_ID = 'remove_ads'

/** One permanent product per level (`level_unlock_2`, `level_unlock_3`, ...),
 * each created in the Play Console. Separate products so that Play itself
 * remembers which levels were bought, with no account needed. */
const LEVEL_UNLOCK_PREFIX = 'level_unlock_'
export const levelUnlockProductId = (level: number): string => `${LEVEL_UNLOCK_PREFIX}${level}`
const isLevelUnlock = (productId: string): boolean => /^level_unlock_\d+$/.test(productId)

// The Android plugin keeps a single billing connection and every call starts
// by tearing down the last one, so two overlapping calls cancel each other.
// Its own connection retries take up to 11s; past this, no answer is coming.
const QUERY_TIMEOUT_MS = 20_000

let queue: Promise<unknown> = Promise.resolve()
function serial<T>(call: () => Promise<T>): Promise<T> {
  const run = queue.then(call)
  queue = run.catch(() => {})
  return run
}

/** For everything but a purchase, which waits on the player for as long as they
 * take. Without a limit, one lost reply would block every later call. */
function serialQuery<T>(call: () => Promise<T>): Promise<T> {
  return serial(
    () =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('billing timed out')), QUERY_TIMEOUT_MS)
        call()
          .then(resolve, reject)
          .finally(() => clearTimeout(timer))
      }),
  )
}

/** True when this device can actually take a payment. False on web, on an
 * emulator without Play Services, and when the Play Store app is too old. */
export async function isBillingAvailable(): Promise<boolean> {
  if (!isNative) return false
  try {
    const { NativePurchases } = await billing()
    const { isBillingSupported } = await serialQuery(() => NativePurchases.isBillingSupported())
    return isBillingSupported
  } catch {
    return false
  }
}

/**
 * Localized price strings from the Play Store, keyed by product id. Products
 * Play doesn't know about are simply absent from the result — the caller must
 * not offer those. One batched call: the plugin explicitly warns that
 * concurrent single-product lookups race.
 */
export async function fetchPrices(productIds: string[]): Promise<Record<string, string>> {
  if (!isNative || productIds.length === 0) return {}
  try {
    const { NativePurchases, PURCHASE_TYPE } = await billing()
    const { products } = await serialQuery(() =>
      NativePurchases.getProducts({
        productIdentifiers: productIds,
        productType: PURCHASE_TYPE.INAPP,
      }),
    )
    return Object.fromEntries(products.map((p) => [p.identifier, p.priceString]))
  } catch {
    // No prices means no buy buttons, which is the right failure: better to
    // show nothing than a price we can't stand behind.
    return {}
  }
}

/** How a Play purchase attempt ended. `cancelled` covers the player backing
 * out, which is not an error and must not be reported as one. */
export type PurchaseAttempt =
  | { status: 'ok'; purchaseToken: string }
  | { status: 'cancelled' }
  /** A deferred payment (e.g. cash) that hasn't cleared yet. */
  | { status: 'pending' }
  | { status: 'unavailable' }

/** The Android plugin rejects for every outcome but success, and its message is
 * all there is to tell them apart. "not purchased" covers the player closing
 * the sheet and errors Play has already shown them, so neither needs repeating. */
function failedAttempt(err: unknown): 'cancelled' | 'pending' | 'unavailable' {
  const message = err instanceof Error ? err.message.toLowerCase() : ''
  if (message.includes('cancel') || message.includes('not purchased')) return 'cancelled'
  return message.includes('pending') ? 'pending' : 'unavailable'
}

/**
 * Run the Play purchase sheet for one consumable coin pack.
 *
 * Both flags matter and are deliberately non-default:
 *
 * `isConsumable: false` and `autoAcknowledgePurchases: false` stop the plugin
 * from consuming or acknowledging the purchase for us. Consuming destroys the
 * token, which is the only proof of payment — it must not happen until our
 * server has verified it and banked the coins. `consume()` below is what
 * closes the loop, and consuming also acknowledges, which Google requires
 * within 3 days or it auto-refunds the player.
 */
export async function purchasePack(productId: string): Promise<PurchaseAttempt> {
  if (!isNative) return { status: 'unavailable' }
  try {
    const { NativePurchases, PURCHASE_TYPE } = await billing()
    const transaction = await serial(() =>
      NativePurchases.purchaseProduct({
        productIdentifier: productId,
        productType: PURCHASE_TYPE.INAPP,
        isConsumable: false,
        autoAcknowledgePurchases: false,
      }),
    )
    return transaction.purchaseToken
      ? { status: 'ok', purchaseToken: transaction.purchaseToken }
      : { status: 'unavailable' }
  } catch (err) {
    return { status: failedAttempt(err) }
  }
}

/** How a permanent (never consumed) purchase ended. */
export type PermanentPurchase = 'ok' | 'cancelled' | 'pending' | 'unavailable'
export type RemoveAdsPurchase = PermanentPurchase

/** Run the Play purchase sheet for a product the player keeps. Acknowledged on
 * the spot: there is nothing for our server to credit, so nothing to wait for. */
async function purchasePermanent(productId: string): Promise<PermanentPurchase> {
  if (!isNative) return 'unavailable'
  try {
    const { NativePurchases, PURCHASE_TYPE } = await billing()
    await serial(() =>
      NativePurchases.purchaseProduct({
        productIdentifier: productId,
        productType: PURCHASE_TYPE.INAPP,
        isConsumable: false,
        autoAcknowledgePurchases: true,
      }),
    )
    return 'ok'
  } catch (err) {
    return failedAttempt(err)
  }
}

/**
 * Which matching products Play holds a completed purchase of, for this Google
 * account.
 *
 * Empty also means "couldn't find out": the plugin reports a failed query as an
 * empty list. Don't revoke anything on an empty answer alone.
 */
async function ownedProducts(matches: (productId: string) => boolean): Promise<string[]> {
  if (!isNative) return []
  try {
    const { NativePurchases, PURCHASE_TYPE } = await billing()
    const { purchases } = await serialQuery(() =>
      NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP }),
    )
    // "1" is PURCHASED; a pending payment is listed too, under another state.
    const held = purchases.filter((p) => matches(p.productIdentifier) && p.purchaseState === '1')
    for (const { isAcknowledged, purchaseToken } of held) {
      if (isAcknowledged || !purchaseToken) continue
      // Google refunds anything left unacknowledged for 3 days. A failure here
      // is retried on the next check.
      await serialQuery(() => NativePurchases.acknowledgePurchase({ purchaseToken })).catch((err) =>
        console.error('[billing] acknowledge failed', err),
      )
    }
    return held.map((p) => p.productIdentifier)
  } catch {
    return []
  }
}

export const purchaseRemoveAds = (): Promise<RemoveAdsPurchase> => purchasePermanent(REMOVE_ADS_PRODUCT_ID)

/** False also means "couldn't find out"; see `ownedProducts`. */
export async function ownsRemoveAds(): Promise<boolean> {
  return (await ownedProducts((id) => id === REMOVE_ADS_PRODUCT_ID)).length > 0
}

export const purchaseLevelUnlock = (level: number): Promise<PermanentPurchase> =>
  purchasePermanent(levelUnlockProductId(level))

/** Levels bought on this Google account. Empty also means "couldn't find out". */
export async function ownedLevelUnlocks(): Promise<number[]> {
  const ids = await ownedProducts(isLevelUnlock)
  return ids.map((id) => Number(id.slice(LEVEL_UNLOCK_PREFIX.length)))
}

/** Play's localized price for each level it can sell, keyed by level. */
export async function fetchLevelUnlockPrices(levels: number[]): Promise<Record<number, string>> {
  const prices = await fetchPrices(levels.map(levelUnlockProductId))
  return Object.fromEntries(
    levels.flatMap((level) => {
      const price = prices[levelUnlockProductId(level)]
      return price ? [[level, price]] : []
    }),
  )
}

/**
 * Consume a purchase so the pack can be bought again, and — as a side effect
 * Google treats as equivalent — acknowledge it.
 *
 * Call this ONLY after the server has credited the coins. Never throws: a
 * failed consume leaves an unconsumed purchase, which the next
 * `listUnconsumed()` sweep picks up.
 */
export async function consume(purchaseToken: string): Promise<void> {
  if (!isNative) return
  try {
    const { NativePurchases } = await billing()
    await serialQuery(() => NativePurchases.consumePurchase({ purchaseToken }))
  } catch (err) {
    console.error('[billing] consume failed', err)
  }
}

/** A purchase Play still holds against this account, i.e. one that was paid
 * for but never consumed. */
export interface PendingPurchase {
  productId: string
  purchaseToken: string
}

/**
 * Purchases Play is still holding — the app crashed between paying and
 * crediting, the verify call failed, or the consume did. Under Play Billing 8
 * a consumed purchase vanishes from this list entirely, so anything returned
 * here is by definition still owed to the player.
 *
 * Driving this on app open is what makes the money path recoverable: without
 * it a player who lost connectivity mid-purchase is simply out of pocket.
 */
export async function listUnconsumed(): Promise<PendingPurchase[]> {
  if (!isNative) return []
  try {
    const { NativePurchases, PURCHASE_TYPE } = await billing()
    const { purchases } = await serialQuery(() =>
      NativePurchases.getPurchases({ productType: PURCHASE_TYPE.INAPP }),
    )
    return purchases
      // Owned for good, not owed: consuming it would take it off the player.
      .filter((p) => p.productIdentifier !== REMOVE_ADS_PRODUCT_ID && !isLevelUnlock(p.productIdentifier))
      .filter((p): p is typeof p & { purchaseToken: string } => Boolean(p.purchaseToken))
      .map((p) => ({ productId: p.productIdentifier, purchaseToken: p.purchaseToken }))
  } catch (err) {
    console.error('[billing] listUnconsumed failed', err)
    return []
  }
}
