import { URL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as hap from '@homebridge/hap-nodejs'
import { BehaviorSubject } from 'rxjs'
import type { PlatformAccessory as PlatformAccessoryType } from 'homebridge'
import { setHap } from '../../shared/hap.ts'
import { audioTracks, AudioTrack } from '../../shared/hatch-sleep-types.ts'
import { configureNamedSounds, namedSounds } from '../named-sounds.ts'
const { PlatformAccessory } = (await import(
    new URL('./platformAccessory.js', import.meta.resolve('homebridge')).href
  )) as { PlatformAccessory: typeof PlatformAccessoryType },
  { Characteristic: C, Service: S, HAPStatus } = hap
function fixture(initiallyOn = false, track: number = AudioTrack.Rain) {
  const device = {
      name: 'Test Rest',
      onIsPowered: new BehaviorSubject(initiallyOn),
      onAudioTrack: new BehaviorSubject(track),
      setAudioTrack: vi.fn(async (_id: number) => {}),
      setPower: vi.fn(),
      setVolume: vi.fn(),
      setHsb: vi.fn(),
    },
    accessory = new PlatformAccessory(
      'Test Rest Sounds',
      hap.uuid.generate('fixture'),
      hap.Categories.AUDIO_RECEIVER,
    )
  configureNamedSounds(device, accessory)
  const tv = accessory.getService(S.Television)!
  return {
    device,
    accessory,
    tv,
    active: tv.getCharacteristic(C.Active),
    selected: tv.getCharacteristic(C.ActiveIdentifier),
  }
}
beforeEach(() => setHap(hap))
describe('named sounds for the original Bluetooth Hatch Rest', () => {
  it('uses the existing twelve device track IDs, with stable names and linked sources', () => {
    const { accessory, tv } = fixture(),
      sources = accessory.services.filter((s) => s.UUID === S.InputSource.UUID)
    expect(sources.map((s) => s.getCharacteristic(C.Identifier).value)).toEqual(
      audioTracks,
    )
    expect(
      sources.map((s) => s.getCharacteristic(C.ConfiguredName).value),
    ).toEqual([
      'No Sound',
      'Stream',
      'Pink Noise',
      'Dryer',
      'Ocean',
      'Wind',
      'Rain',
      'Birds',
      'Crickets',
      'Brahms Lullaby',
      'Twinkle Twinkle',
      'Rock-a-Bye Baby',
    ])
    expect(tv.linkedServices).toEqual(sources)
    expect(tv.isPrimaryService).toBe(true)
    expect(namedSounds.map((s) => s.id)).toEqual(audioTracks)
  })
  it('reports Off and No Sound when the master is off, then remembers feedback without any write', async () => {
    const { device, active, selected } = fixture()
    expect(await active.handleGetRequest()).toBe(C.Active.INACTIVE)
    expect(await selected.handleGetRequest()).toBe(AudioTrack.None)
    device.onAudioTrack.next(AudioTrack.Bird)
    expect(selected.value).toBe(AudioTrack.None)
    device.onIsPowered.next(true)
    expect(active.value).toBe(C.Active.ACTIVE)
    expect(selected.value).toBe(AudioTrack.Bird)
    device.onIsPowered.next(false)
    expect([active.value, selected.value]).toEqual([
      C.Active.INACTIVE,
      AudioTrack.None,
    ])
    expect(device.setAudioTrack).not.toHaveBeenCalled()
  })
  it('maps an explicit valid choice and No Sound to only track writes, with no power, light or volume changes', async () => {
    const { device, active, selected } = fixture(true)
    await active.handleSetRequest(C.Active.ACTIVE)
    await expect(active.handleSetRequest(C.Active.INACTIVE)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    await selected.handleSetRequest(AudioTrack.Ocean)
    await selected.handleSetRequest(AudioTrack.Ocean)
    await selected.handleSetRequest(AudioTrack.None)
    expect(device.setAudioTrack.mock.calls).toEqual([
      [AudioTrack.Ocean],
      [AudioTrack.None],
    ])
    expect(device.setPower).not.toHaveBeenCalled()
    expect(device.setVolume).not.toHaveBeenCalled()
    expect(device.setHsb).not.toHaveBeenCalled()
    await expect(selected.handleSetRequest(8)).rejects.toBe(
      HAPStatus.INVALID_VALUE_IN_REQUEST,
    )
    device.onIsPowered.next(false)
    await expect(selected.handleSetRequest(AudioTrack.Ocean)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    expect(device.setAudioTrack.mock.calls).toHaveLength(2)
  })
  it('keeps Off feedback if a track change was in flight and publishes no replay', async () => {
    const { device, selected } = fixture(true)
    let finish!: () => void
    device.setAudioTrack.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const request = selected.handleSetRequest(AudioTrack.Wind),
      failed = expect(request).rejects.toBe(
        HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
      )
    device.onIsPowered.next(false)
    finish()
    await failed
    expect(await selected.handleGetRequest()).toBe(AudioTrack.None)
    expect(device.setAudioTrack.mock.calls).toEqual([[AudioTrack.Wind]])
  })
})
