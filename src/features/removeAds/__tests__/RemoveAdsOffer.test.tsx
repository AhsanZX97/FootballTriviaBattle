import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { createRemoveAdsStore } from '../store'
import { RemoveAdsOffer } from '../components/RemoveAdsOffer'

function makeStore(opts: { owns?: boolean; price?: string | null } = {}) {
  return createRemoveAdsStore({
    billing: {
      owns: async () => opts.owns ?? false,
      fetchPrice: async () => (opts.price === undefined ? '$2.99' : opts.price),
      purchase: async () => 'ok',
    },
    setBannersRemoved: vi.fn(),
    track: vi.fn(),
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })
}

describe('RemoveAdsOffer', () => {
  it('shows the price, then confirms once bought', async () => {
    render(<RemoveAdsOffer store={makeStore()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ads for $2.99' }))
    expect(await screen.findByText('ADS REMOVED')).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says bonus ads stay available, so the player knows what they are buying', async () => {
    render(<RemoveAdsOffer store={makeStore()} />)
    expect(await screen.findByText(/bonus ads stay optional/i)).toBeDefined()
  })

  it('offers nothing when Play has no price for it', async () => {
    const store = makeStore({ price: null })
    const { container } = render(<RemoveAdsOffer store={store} />)
    await store.refresh()
    expect(container.innerHTML).toBe('')
  })
})
