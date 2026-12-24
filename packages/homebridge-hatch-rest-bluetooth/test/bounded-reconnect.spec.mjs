import { describe, expect, it, vi } from 'vitest'
const library = await import('../rest.ts')
describe('dedicated Rest Bluetooth transport', () => {
  it('lets a Home command fail and the next command reconnect when the native connect callback never fires', async () => {
    vi.useFakeTimers()
    try {
      let attempts = 0
      const write = vi.fn((_bytes, _response, callback) => callback()),
        peripheral = {
          state: 'disconnected',
          advertisement: { localName: 'Test Rest' },
          connect(callback) {
            attempts++
            if (attempts === 1) {
              this.state = 'connecting'
            } else {
              this.state = 'connected'
              callback()
            }
          },
          disconnect() {
            this.state = 'disconnected'
          },
          cancelConnect() {
            this.state = 'disconnected'
          },
          discoverAllServicesAndCharacteristics(callback) {
            callback(null, [
              {
                uuid: '02240001-5efd-47eb-9c1a-de53f7a2b232',
                characteristics: [
                  { uuid: '02240002-5efd-47eb-9c1a-de53f7a2b232', write },
                ],
              },
            ])
          },
        },
        rest = Object.create(library.Rest.prototype)
      rest.writeTail = Promise.resolve()
      rest.onUsingConnection = { next() {} }
      rest.getDevice = () => Promise.resolve(peripheral)
      rest.device = peripheral
      const first = rest.setPower(false).then(
          () => 'resolved',
          () => 'rejected',
        ),
        current = vi.fn()
      first.then(current)
      await vi.advanceTimersByTimeAsync(10000)
      expect(current).toHaveBeenCalledWith('rejected')
      const second = rest.setPower(true)
      await vi.advanceTimersByTimeAsync(1000)
      await expect(second).resolves.toBeUndefined()
      expect(attempts).toBe(2)
      expect(write).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
