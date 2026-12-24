import { URL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as hap from '@homebridge/hap-nodejs'
import type { PlatformAccessory as PlatformAccessoryType } from 'homebridge'
import { BehaviorSubject } from 'rxjs'
import { setHap } from '../../shared/hap.ts'
import { LightAndSoundMachineAccessory } from '../../shared/light-and-sound-machine.ts'
import { configureVolumeFan } from '../volume-fan.ts'

// The 2.5.1 test dependency's runtime class is not a public value export.
const { PlatformAccessory } = (await import(
    new URL('./platformAccessory.js', import.meta.resolve('homebridge')).href
  )) as { PlatformAccessory: typeof PlatformAccessoryType },
  { Service, Characteristic, HAPStatus } = hap

function fixture() {
  const device = {
      name: 'Test Rest',
      macAddress: '00:00:00:00:00:00',
      model: 'Rest',
      audioTracks: [0, 1, 2],
      onIsPowered: new BehaviorSubject(true),
      onBrightness: new BehaviorSubject(0),
      onHue: new BehaviorSubject(0),
      onSaturation: new BehaviorSubject(0),
      onVolume: new BehaviorSubject(0),
      onAudioPlaying: new BehaviorSubject(false),
      onAudioTrack: new BehaviorSubject(0),
      setVolume: vi.fn(async (_volume: number) => {}),
      setPower: vi.fn(),
      setAudioTrack: vi.fn(),
      setAudioPlaying: vi.fn(),
      setHsb: vi.fn(),
    },
    accessory = new PlatformAccessory(
      device.name,
      hap.uuid.generate(device.name),
    )
  accessory._associatedPlugin = 'homebridge-hatch-rest-bluetooth'
  accessory._associatedPlatform = 'HatchRestBluetooth'
  new LightAndSoundMachineAccessory(device, accessory)
  return { accessory, device }
}

function enable({ accessory, device }: ReturnType<typeof fixture>) {
  configureVolumeFan(device, accessory, true)
  const fan = accessory.getService(Service.Fanv2)!
  return {
    fan,
    speed: fan.getCharacteristic(Characteristic.RotationSpeed),
    active: fan.getCharacteristic(Characteristic.Active),
    current: fan.getCharacteristic(Characteristic.CurrentFanState),
  }
}

// Actual HAP characteristic request path, with no accessory publication or network.
function set(
  characteristic: ReturnType<typeof enable>['speed'],
  value: number | boolean,
) {
  return characteristic.handleSetRequest(value)
}

beforeEach(() => setHap(hap))

describe('optional Bluetooth Rest volume fan', () => {
  it('starts inactive, hides retained volume while off, and tracks master feedback without writing', async () => {
    const f = fixture()
    f.device.onIsPowered.next(false)
    f.device.onVolume.next(23)
    const { active, current, speed } = enable(f)
    expect(current.value).toBe(Characteristic.CurrentFanState.INACTIVE)
    expect([active.value, speed.value]).toEqual([
      Characteristic.Active.INACTIVE,
      0,
    ])
    expect(await active.handleGetRequest()).toBe(Characteristic.Active.INACTIVE)
    await expect(set(active, Characteristic.Active.ACTIVE)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    await expect(set(speed, 15)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    await set(active, Characteristic.Active.INACTIVE)
    f.device.onVolume.next(27)
    expect(await speed.handleGetRequest()).toBe(0)
    f.device.onIsPowered.next(true)
    expect([active.value, speed.value]).toEqual([
      Characteristic.Active.ACTIVE,
      27,
    ])
    expect(current.value).toBe(Characteristic.CurrentFanState.BLOWING_AIR)
    f.device.onVolume.next(0)
    expect(current.value).toBe(Characteristic.CurrentFanState.IDLE)
    f.device.onVolume.next(42)
    expect(await speed.handleGetRequest()).toBe(42)
    f.device.onIsPowered.next(false)
    expect([active.value, speed.value]).toEqual([
      Characteristic.Active.INACTIVE,
      0,
    ])
    expect(f.device.setVolume).not.toHaveBeenCalled()
    expect(await current.handleGetRequest()).toBe(
      Characteristic.CurrentFanState.INACTIVE,
    )
    expect(f.device.setPower).not.toHaveBeenCalled()
    expect(f.device.setAudioPlaying).not.toHaveBeenCalled()
    expect(f.device.setAudioTrack).not.toHaveBeenCalled()
    expect(f.device.setHsb).not.toHaveBeenCalled()
  })

  it('does not let an in-flight write relight the volume tile after a power-off report', async () => {
    const f = fixture(),
      { active, speed } = enable(f)
    let finish!: () => void
    f.device.setVolume.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const response = set(speed, 18),
      checked = expect(response).rejects.toBe(
        HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
      )
    f.device.onIsPowered.next(false)
    finish()
    await checked
    expect([active.value, speed.value]).toEqual([
      Characteristic.Active.INACTIVE,
      0,
    ])
    expect(await speed.handleGetRequest()).toBe(0)
    expect(f.device.setVolume.mock.calls).toEqual([[18]])
    expect(f.device.setPower).not.toHaveBeenCalled()
  })

  it('preserves existing track, speaker, power, and light services and removes only itself', () => {
    const f = fixture(),
      original = [...f.accessory.services],
      track = f.accessory.getService(Service.Fan)!,
      power = f.accessory.getService(Service.Switch)!,
      light = f.accessory.getService(Service.Lightbulb)!
    configureVolumeFan(f.device, f.accessory, false)
    expect(f.accessory.services).toEqual(original)
    const { fan } = enable(f)
    expect(fan.displayName).toBe('Test Rest Volume')
    expect(f.accessory.services).toEqual([...original, fan])
    expect(f.accessory.getService(Service.Fan)).toBe(track)
    expect(f.accessory.getService(Service.Switch)).toBe(power)
    expect(f.accessory.getService(Service.Lightbulb)).toBe(light)
    expect(power.isPrimaryService).toBe(true)
    expect(fan.isPrimaryService).toBe(false)
    expect(enable(f).fan).toBe(fan)
    configureVolumeFan(f.device, f.accessory, false)
    expect(f.accessory.services).toEqual(original)
    expect(f.device.setVolume).not.toHaveBeenCalled()
  })

  it('keeps existing sound, power, light and Speaker setters working independently', async () => {
    const f = fixture()
    enable(f)
    const { accessory, device } = f
    await set(
      accessory
        .getService(Service.Fan)!
        .getCharacteristic(Characteristic.RotationSpeed),
      2,
    )
    await set(
      accessory
        .getService(Service.Switch)!
        .getCharacteristic(Characteristic.On),
      true,
    )
    await set(
      accessory
        .getService(Service.Speaker)!
        .getCharacteristic(Characteristic.Volume),
      71,
    )
    vi.useFakeTimers()
    try {
      await set(
        accessory
          .getService(Service.Lightbulb)!
          .getCharacteristic(Characteristic.Brightness),
        25,
      )
      await vi.advanceTimersByTimeAsync(101)
    } finally {
      vi.useRealTimers()
    }
    expect(device.setAudioTrack).toHaveBeenCalledExactlyOnceWith(2)
    expect(device.setPower).toHaveBeenCalledExactlyOnceWith(true)
    expect(device.setVolume).toHaveBeenCalledExactlyOnceWith(71)
    expect(device.setHsb).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ b: 25 }),
    )
  })

  it('accepts an inert On, rejects Off and an automatic 100%, and sends no device command', async () => {
    const f = fixture()
    f.device.onVolume.next(24)
    const { active, speed } = enable(f)
    await set(active, Characteristic.Active.ACTIVE)
    // A client connection makes HAP apply its own input validation first.
    const client = {} as NonNullable<
      Parameters<typeof speed.handleSetRequest>[1]
    >
    await expect(speed.handleSetRequest(100, client)).rejects.toBe(
      HAPStatus.INVALID_VALUE_IN_REQUEST,
    )
    await expect(set(active, Characteristic.Active.INACTIVE)).rejects.toBe(
      HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE,
    )
    expect(await active.handleGetRequest()).toBe(Characteristic.Active.ACTIVE)
    expect(await speed.handleGetRequest()).toBe(24)
    expect(f.device.setVolume).not.toHaveBeenCalled()
    expect(f.device.setPower).not.toHaveBeenCalled()
    expect(f.device.setAudioPlaying).not.toHaveBeenCalled()
    expect(f.device.setAudioTrack).not.toHaveBeenCalled()
  })

  it('accepts 0 to 50 without start, power, or track commands, and rejects invalid input', async () => {
    const f = fixture(),
      { speed } = enable(f)
    expect(speed.props.maxValue).toBe(100) // keep 100 visible to the guard, never clamp it
    for (const value of [1, 25, 50, 0]) await set(speed, value)
    expect(f.device.setVolume.mock.calls).toEqual([[1], [25], [50], [0]])
    for (const value of [-1, 12.5, 51, 101, NaN, Infinity]) {
      await expect(set(speed, value)).rejects.toBe(
        HAPStatus.INVALID_VALUE_IN_REQUEST,
      )
    }
    expect(f.device.setVolume).toHaveBeenCalledTimes(4)
    expect(f.device.setPower).not.toHaveBeenCalled()
    expect(f.device.setAudioTrack).not.toHaveBeenCalled()
    expect(f.device.setAudioPlaying).not.toHaveBeenCalled()
    expect(f.device.setHsb).not.toHaveBeenCalled()
  })

  it('allows the full 0 to 100 range only when explicitly enabled, without writes on setup or reads', async () => {
    const f = fixture()
    configureVolumeFan(f.device, f.accessory, true, true)
    const speed = f.accessory
      .getService(Service.Fanv2)!
      .getCharacteristic(Characteristic.RotationSpeed)
    await speed.handleGetRequest()
    expect(f.device.setVolume).not.toHaveBeenCalled()
    await set(speed, 100)
    await set(speed, 0)
    await expect(set(speed, 101)).rejects.toBe(
      HAPStatus.INVALID_VALUE_IN_REQUEST,
    )
    expect(f.device.setVolume.mock.calls).toEqual([[100], [0]])
  })

  it('reflects feedback including external levels over the write limit; never writes on feedback, reads, or restart', async () => {
    const f = fixture(),
      { speed } = enable(f)
    expect(await speed.handleGetRequest()).toBe(0)
    f.device.onVolume.next(73)
    expect(await speed.handleGetRequest()).toBe(73)
    const restarted = fixture(),
      // Rehydrate only the service layout and accessory context, as Homebridge does.
      cached = PlatformAccessory.deserialize(
        PlatformAccessory.serialize(f.accessory),
      )
    restarted.accessory = cached
    restarted.device.onVolume.next(19)
    const cachedFan = cached.getService(Service.Fanv2),
      reenabled = enable(restarted)
    expect(reenabled.fan).toBe(cachedFan)
    expect(await reenabled.speed.handleGetRequest()).toBe(19)
    expect(f.device.setVolume).not.toHaveBeenCalled()
    expect(restarted.device.setVolume).not.toHaveBeenCalled()
  })

  it('surfaces transport failure without latching the attempted value and allows a retry', async () => {
    const f = fixture(),
      { speed } = enable(f)
    f.device.onVolume.next(16)
    f.device.setVolume.mockRejectedValueOnce(
      new Error('mock transport dropped'),
    )
    await expect(set(speed, 25)).rejects.toBe(
      HAPStatus.SERVICE_COMMUNICATION_FAILURE,
    )
    expect(await speed.handleGetRequest()).toBe(16)
    await set(speed, 25)
    expect(await speed.handleGetRequest()).toBe(25)
  })

  it('never queues overlapping writes and counts newer feedback as authoritative', async () => {
    const f = fixture(),
      { speed } = enable(f)
    let finish!: () => void
    f.device.setVolume.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const write = set(speed, 35)
    await expect(set(speed, 25)).rejects.toBe(HAPStatus.RESOURCE_BUSY)
    f.device.onVolume.next(21)
    finish()
    await write
    expect(await speed.handleGetRequest()).toBe(21)
    expect(f.device.setVolume.mock.calls).toEqual([[35]])
  })
})
