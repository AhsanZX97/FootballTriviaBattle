import { useEffect } from 'react'
import type { ShopItem } from '../../../types/customization'
import { Sprite } from '../../../components/Sprite'
import { AdBonusButton } from '../../coins/components/AdBonusButton'
import './ShopConfirm.css'
import { useT } from '../../../services/i18n/store'

/** `buy` asks to spend coins; `owned` is the post-purchase (or already-bought)
 * state that offers to equip. */
export type ConfirmMode = 'buy' | 'owned'

type Props = {
  item: ShopItem
  mode: ConfirmMode
  /** True while the purchase/equip RPC is in flight. */
  busy?: boolean
  /** Failure from the last attempt, shown in place rather than behind the popup. */
  error?: string | null
  /** True when this item is already the equipped one. */
  equipped?: boolean
  /** Coins still needed to afford the item; 0 when it can be bought now. */
  shortBy?: number
  /** Opens the get-coins popup, offered in place of BUY while short. */
  onGetCoins: () => void
  onBuy: () => void
  onEquip: () => void
  onCancel: () => void
}

/** Buy/equip confirmation. Presentational — ShopPopup owns the store calls.
 * Sits above the shop popup (z 200) on the same layer as the challenge modal,
 * and borrows its panel/button skin so the app's confirmations look alike. */
export function ShopConfirm({
  item,
  mode,
  busy,
  error,
  equipped,
  shortBy = 0,
  onGetCoins,
  onBuy,
  onEquip,
  onCancel,
}: Props) {
  const t = useT()
  // Escape cancels, matching the app's other dismissable overlays.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  const buying = mode === 'buy'
  const short = buying && shortBy > 0

  return (
    <div
      className="shop-confirm"
      role="dialog"
      aria-modal="true"
      aria-label={buying ? t('shop.confirmBuyAria') : t('shop.confirmEquipAria')}
      onClick={onCancel}
    >
      <div className="shop-confirm__panel" onClick={(e) => e.stopPropagation()}>
        {/* The price is its own element rather than being spliced into the
            sentence: languages order "buy X for N coins" differently, and a
            template with the coin sprite mid-sentence can't be translated. */}
        <p className="shop-confirm__headline">
          {buying ? (
            <>
              {t('shop.confirmBuy', { name: item.name })}
              <span className="shop-confirm__price">
                <Sprite name="coin" />
                {item.price}
              </span>
            </>
          ) : (
            <>
              <strong>{item.name}</strong>
              <span className="shop-confirm__owned">
                {equipped ? t('shop.equipped') : t('shop.purchased')}
              </span>
            </>
          )}
        </p>

        {short ? (
          <div className="shop-confirm__short">
            <p className="shop-confirm__need">{`YOU NEED ${shortBy} MORE`}</p>
            <AdBonusButton repeatable />
          </div>
        ) : (
          error && <p className="shop-confirm__error">{error}</p>
        )}

        <div className="shop-confirm__actions">
          {short ? (
            <button
              type="button"
              className="shop-confirm__btn shop-confirm__btn--go"
              onClick={onGetCoins}
            >
              GET COINS
            </button>
          ) : buying ? (
            <button
              type="button"
              className="shop-confirm__btn shop-confirm__btn--go"
              disabled={busy}
              onClick={onBuy}
            >
              {busy ? t('shop.buying') : t('shop.buy')}
            </button>
          ) : (
            <button
              type="button"
              className="shop-confirm__btn shop-confirm__btn--go"
              disabled={busy || equipped}
              onClick={onEquip}
            >
              {busy ? t('shop.equipping') : equipped ? t('shop.equipped') : t('shop.equip')}
            </button>
          )}
          <button
            type="button"
            className="shop-confirm__btn shop-confirm__btn--cancel"
            onClick={onCancel}
          >
            {buying ? t('common.cancel') : t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
