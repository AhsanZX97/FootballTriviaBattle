/**
 * Creates the "unlock this level" products in Google Play.
 *
 *   npx tsx scripts/createLevelProducts.ts           # dry run: says what it would do
 *   npx tsx scripts/createLevelProducts.ts --apply   # creates and activates them
 *
 * One permanent product per level that starts locked, named by
 * `levelUnlockProductId`. $0.99, converted to local prices by Google. Safe to
 * re-run: products that already exist keep their price and text, and are only
 * activated if still a draft. Run it again after adding levels.
 *
 * Uses the service account in android/play.properties. It needs "Manage store
 * presence" in the Play Console on top of its release permissions.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { importPKCS8, SignJWT } from 'jose'
import { LEVELS } from '../src/game/levels/manifest'
import { unlockAt } from '../src/game/levels/rewards'
import { levelUnlockProductId } from '../src/services/billing'

const PACKAGE_NAME = 'com.degreatahsan.footballtriviabattle'
const PRICE: Money = { currencyCode: 'USD', units: '0', nanos: 990_000_000 }
const PURCHASE_OPTION_ID = 'unlock'
const ROOT = join(import.meta.dirname, '..')
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE_NAME}`

interface Money {
  currencyCode: string
  units?: string
  nanos?: number
}

interface PurchaseOption {
  purchaseOptionId: string
  state?: string
}

interface OneTimeProduct {
  productId: string
  purchaseOptions?: PurchaseOption[]
}

interface ConvertedPrices {
  convertedRegionPrices: Record<string, { regionCode: string; price: Money }>
  convertedOtherRegionsPrice: { usdPrice: Money; eurPrice: Money }
  regionVersion: { version: string }
}

async function accessToken(): Promise<string> {
  const properties = await readFile(join(ROOT, 'android', 'play.properties'), 'utf8')
  const keyFile = /^\s*serviceAccountFile\s*=\s*(.+?)\s*$/m.exec(properties)?.[1]
  if (!keyFile) throw new Error('serviceAccountFile is missing from android/play.properties')
  const account = JSON.parse(await readFile(keyFile, 'utf8')) as { client_email: string; private_key: string }

  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/androidpublisher' })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(account.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(await importPKCS8(account.private_key, 'RS256'))
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!res.ok) throw new Error(`Google sign-in failed: ${res.status} ${await res.text()}`)
  return ((await res.json()) as { access_token: string }).access_token
}

const token = await accessToken()

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 403) {
    console.error(
      `Google refused ${path.split('?')[0]}. Give the service account in android/play.properties the ` +
        '"Manage store presence" permission for this app (Play Console > Users and permissions), then try again.',
    )
    process.exit(1)
  }
  if (!res.ok) throw new Error(`${path} failed: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

async function listProducts(): Promise<Map<string, OneTimeProduct>> {
  const found = new Map<string, OneTimeProduct>()
  let pageToken = ''
  do {
    const query = new URLSearchParams({ pageSize: '1000', ...(pageToken && { pageToken }) })
    const page = await call<{ oneTimeProducts?: OneTimeProduct[]; nextPageToken?: string }>(
      `/oneTimeProducts?${query}`,
    )
    for (const product of page.oneTimeProducts ?? []) found.set(product.productId, product)
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return found
}

function newProduct(level: number, title: string, prices: ConvertedPrices) {
  return {
    packageName: PACKAGE_NAME,
    productId: levelUnlockProductId(level),
    listings: [
      {
        languageCode: 'en-US',
        title: `Unlock Level ${level}`,
        description: `Open Level ${level} (${title}) right away. One-time purchase, yours to keep.`,
      },
    ],
    purchaseOptions: [
      {
        purchaseOptionId: PURCHASE_OPTION_ID,
        // Legacy compatible, or the app's billing plugin may not see a price.
        buyOption: { legacyCompatible: true },
        regionalPricingAndAvailabilityConfigs: Object.values(prices.convertedRegionPrices).map(
          ({ regionCode, price }) => ({ regionCode, price, availability: 'AVAILABLE' }),
        ),
        newRegionsConfig: { ...prices.convertedOtherRegionsPrice, availability: 'AVAILABLE' },
      },
    ],
  }
}

const formatPrice = ({ currencyCode, units = '0', nanos = 0 }: Money) =>
  `${(Number(units) + nanos / 1e9).toFixed(2)} ${currencyCode}`

const apply = process.argv.includes('--apply')
const levels = LEVELS.filter(({ level }) => unlockAt(level) > 0)
const existing = await listProducts()
const prices = await call<ConvertedPrices>('/pricing:convertRegionPrices', { price: PRICE })
const missing = levels.filter(({ level }) => !existing.has(levelUnlockProductId(level)))

console.log(`Level products: ${levels.length} wanted, ${levels.length - missing.length} already in Play.`)
for (const { level, title } of missing) console.log(`  create ${levelUnlockProductId(level)}  ${title}`)
const samples = ['US', 'GB', 'DE', 'IN'].flatMap((code) => {
  const region = prices.convertedRegionPrices[code]
  return region ? [`${code} ${formatPrice(region.price)}`] : []
})
console.log(`Price: ${samples.join(', ')} (${Object.keys(prices.convertedRegionPrices).length} regions)`)

if (apply && missing.length > 0) {
  await call('/oneTimeProducts:batchUpdate', {
    requests: missing.map(({ level, title }) => ({
      oneTimeProduct: newProduct(level, title, prices),
      allowMissing: true,
      updateMask: 'listings,purchaseOptions',
      regionsVersion: prices.regionVersion,
    })),
  })
  console.log(`Created ${missing.length}.`)
}

// Products are created as drafts, which the app can't sell until activated.
const current = apply ? await listProducts() : existing
const drafts = levels.flatMap(({ level }) => {
  const productId = levelUnlockProductId(level)
  return (current.get(productId)?.purchaseOptions ?? [])
    .filter((option) => option.state === 'DRAFT')
    .map(({ purchaseOptionId }) => ({ packageName: PACKAGE_NAME, productId, purchaseOptionId }))
})
if (apply && drafts.length > 0) {
  await call('/oneTimeProducts/-/purchaseOptions:batchUpdateStates', {
    requests: drafts.map((option) => ({ activatePurchaseOptionRequest: option })),
  })
  console.log(`Activated ${drafts.length}.`)
}

if (apply) {
  const final = await listProducts()
  const notLive = levels
    .map(({ level }) => levelUnlockProductId(level))
    .filter((id) => !final.get(id)?.purchaseOptions?.some((option) => option.state === 'ACTIVE'))
  if (notLive.length > 0) {
    console.error(`Not active: ${notLive.join(', ')}`)
    process.exitCode = 1
  } else console.log(`All ${levels.length} level products are active.`)
} else {
  if (drafts.length > 0) console.log(`${drafts.length} existing drafts would be activated.`)
  console.log('Dry run, nothing changed. Add --apply to create them.')
}
