import { URL } from 'node:url'
import { EventEmitter } from 'node:events'
import { BehaviorSubject } from 'rxjs'
import * as hap from '@homebridge/hap-nodejs'
import { expect, it, vi } from 'vitest'
import { HatchRestBluetoothPlatform } from '../platform.ts'
import { setHap } from '../../shared/hap.ts'
const spies = vi.hoisted(() => ({
  constructions: vi.fn(),
  volume: vi.fn(),
  track: vi.fn(),
  power: vi.fn(),
  color: vi.fn(),
}))
vi.mock('../rest.ts', () => ({
  Rest: class {
    name
    macAddress
    model = 'Rest'
    audioTracks = [0, 2, 3, 4, 5, 6, 7, 9, 10, 11, 13, 14]
    onIsPowered = new BehaviorSubject(false)
    onBrightness = new BehaviorSubject(0)
    onHue = new BehaviorSubject(0)
    onSaturation = new BehaviorSubject(0)
    onVolume = new BehaviorSubject(0)
    onAudioTrack = new BehaviorSubject(0)
    onAudioPlaying = new BehaviorSubject(false)
    onLightOn = new BehaviorSubject(false)
    setPower = spies.power
    setHsb = spies.color
    setVolume = spies.volume
    setAudioTrack = spies.track
    setAudioPlaying = vi.fn()
    constructor(name, macAddress) {
      this.name = name
      this.macAddress = macAddress
      spies.constructions(name, macAddress)
    }
  },
}))
const { PlatformAccessory } = await import(
  new URL('./platformAccessory.js', import.meta.resolve('homebridge')).href
)
it('uses one device and keeps the paired original identity while publishing a separately pairable named receiver', () => {
  setHap(hap)
  const mac = '00:11:22:33:44:55',
    paired = new PlatformAccessory(
      'Test Rest',
      hap.uuid.generate('001122334455'),
      hap.Categories.LIGHTBULB,
    ),
    api = Object.assign(new EventEmitter(), {
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
      publishExternalAccessories: vi.fn(),
    }),
    cfg = {
      platform: 'HatchRestBluetooth',
      restLights: [
        {
          name: 'Test Rest',
          macAddress: mac,
          appleHomeVolume: true,
          appleHomeNamedSounds: true,
          appleHomeFullVolume: true,
        },
      ],
    },
    platform = new HatchRestBluetoothPlatform(
      { info: vi.fn(), debug: vi.fn(), error: vi.fn() },
      cfg,
      api,
    )
  platform.configureAccessory(paired)
  api.emit('didFinishLaunching')
  expect(spies.constructions.mock.calls).toEqual([['Test Rest', mac]])
  expect(api.registerPlatformAccessories).not.toHaveBeenCalled()
  expect(api.unregisterPlatformAccessories).not.toHaveBeenCalled()
  expect(api.publishExternalAccessories).toHaveBeenCalledTimes(1)
  const recv = api.publishExternalAccessories.mock.calls[0][1][0]
  expect(recv.UUID).not.toBe(paired.UUID)
  expect(recv.category).toBe(hap.Categories.AUDIO_RECEIVER)
  expect(recv.getService(hap.Service.Television).linkedServices).toHaveLength(
    12,
  )
  expect(paired.getService(hap.Service.Switch).isPrimaryService).toBe(true)
  expect(paired.getService(hap.Service.Lightbulb)).toBeDefined()
  expect(paired.getService(hap.Service.Fan)).toBeDefined()
  expect(paired.getService(hap.Service.Fanv2)).toBeDefined()
  expect(spies.volume).not.toHaveBeenCalled()
  expect(spies.track).not.toHaveBeenCalled()
})
it('retires only the old cached audio fan after named sounds have been explicitly enabled', () => {
  setHap(hap)
  const mac = '00:11:22:33:44:55',
    paired = new PlatformAccessory(
      'Test Rest',
      hap.uuid.generate('001122334455'),
      hap.Categories.LIGHTBULB,
    )
  paired.addService(hap.Service.Fan, 'Test Rest Audio Track')
  const power = paired.addService(hap.Service.Switch, 'Test Rest'),
    light = paired.addService(hap.Service.Lightbulb, 'Test Rest Light'),
    api = Object.assign(new EventEmitter(), {
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
      publishExternalAccessories: vi.fn(),
    }),
    cfg = {
      platform: 'HatchRestBluetooth',
      restLights: [
        {
          name: 'Test Rest',
          macAddress: mac,
          appleHomeVolume: true,
          appleHomeFullVolume: true,
          appleHomeNamedSounds: true,
          appleHomeHideLegacySounds: true,
        },
      ],
    },
    platform = new HatchRestBluetoothPlatform(
      { info: vi.fn(), debug: vi.fn(), error: vi.fn() },
      cfg,
      api,
    )
  platform.configureAccessory(paired)
  api.emit('didFinishLaunching')
  expect(paired.getService(hap.Service.Fan)).toBeUndefined()
  expect(paired.getService(hap.Service.Fanv2)).toBeDefined()
  expect(paired.getService(hap.Service.Speaker)).toBeDefined()
  expect(paired.getService(hap.Service.Switch)).toBe(power)
  expect(paired.getService(hap.Service.Lightbulb)).toBe(light)
  expect(api.publishExternalAccessories).toHaveBeenCalledOnce()
  expect(api.registerPlatformAccessories).not.toHaveBeenCalled()
  expect(api.unregisterPlatformAccessories).not.toHaveBeenCalled()
})
it('optionally puts names, real master power, light and linked volume on the already paired receiver without removing original services', async () => {
  setHap(hap)
  const mac = '00:11:22:33:44:55',
    paired = new PlatformAccessory(
      'Test Rest',
      hap.uuid.generate('001122334455'),
      hap.Categories.LIGHTBULB,
    ),
    api = Object.assign(new EventEmitter(), {
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
      publishExternalAccessories: vi.fn(),
    }),
    cfg = {
      platform: 'HatchRestBluetooth',
      restLights: [
        {
          name: 'Test Rest',
          macAddress: mac,
          appleHomeVolume: true,
          appleHomeFullVolume: true,
          appleHomeNamedSounds: true,
          appleHomeHideLegacySounds: true,
          appleHomeCombinedReceiver: true,
        },
      ],
    },
    platform = new HatchRestBluetoothPlatform(
      { info: vi.fn(), debug: vi.fn(), error: vi.fn() },
      cfg,
      api,
    )
  platform.configureAccessory(paired)
  api.emit('didFinishLaunching')
  const receiver = api.publishExternalAccessories.mock.calls[0][1][0]
  expect(receiver.UUID).toBe(
    hap.uuid.generate('original-rest-sounds:001122334455'),
  )
  expect(receiver.category).toBe(hap.Categories.AUDIO_RECEIVER)
  const tv = receiver.getService(hap.Service.Television),
    fan = receiver.getService(hap.Service.Fanv2),
    light = receiver.getService(hap.Service.Lightbulb)
  expect(tv.isPrimaryService).toBe(true)
  expect(tv.linkedServices).toContain(fan)
  expect(tv.linkedServices).toHaveLength(13)
  expect(light).toBeDefined()
  expect(tv.linkedServices).not.toContain(light)
  expect(receiver.getService(hap.Service.Switch)).toBeUndefined()
  expect(receiver.getService(hap.Service.Fan)).toBeUndefined()
  expect(receiver.getService(hap.Service.Speaker)).toBeUndefined()
  expect(paired.getService(hap.Service.Switch)).toBeDefined()
  expect(paired.getService(hap.Service.Lightbulb)).toBeDefined()
  expect(paired.getService(hap.Service.Fanv2)).toBeDefined()
  expect(spies.power).not.toHaveBeenCalled()
  await tv
    .getCharacteristic(hap.Characteristic.Active)
    .handleSetRequest(hap.Characteristic.Active.ACTIVE)
  expect(spies.power).toHaveBeenCalledWith(true)
  await light
    .getCharacteristic(hap.Characteristic.Brightness)
    .handleSetRequest(23)
  await vi.waitFor(() =>
    expect(spies.color).toHaveBeenCalledWith(
      expect.objectContaining({ b: 23 }),
    ),
  )
})
it('can retire only the original bridged accessory, retaining the exact already paired combined receiver', () => {
  setHap(hap)
  const mac = '00:11:22:33:44:55',
    paired = new PlatformAccessory(
      'Test Rest',
      hap.uuid.generate('001122334455'),
      hap.Categories.LIGHTBULB,
    ),
    unrelated = new PlatformAccessory(
      'Other Rest',
      hap.uuid.generate('002233445566'),
      hap.Categories.LIGHTBULB,
    ),
    api = Object.assign(new EventEmitter(), {
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: vi.fn(),
      unregisterPlatformAccessories: vi.fn(),
      publishExternalAccessories: vi.fn(),
    }),
    cfg = {
      platform: 'HatchRestBluetooth',
      restLights: [
        {
          name: 'Test Rest',
          macAddress: mac,
          appleHomeVolume: true,
          appleHomeFullVolume: true,
          appleHomeNamedSounds: true,
          appleHomeHideLegacySounds: true,
          appleHomeCombinedReceiver: true,
          appleHomeRetireOriginalAccessory: true,
        },
        {
          name: 'Other Rest',
          macAddress: '00:22:33:44:55:66',
          appleHomeRetireOriginalAccessory: true,
        },
      ],
    },
    platform = new HatchRestBluetoothPlatform(
      { info: vi.fn(), debug: vi.fn(), error: vi.fn() },
      cfg,
      api,
    )
  platform.configureAccessory(paired)
  platform.configureAccessory(unrelated)
  api.emit('didFinishLaunching')
  expect(api.unregisterPlatformAccessories.mock.calls[0][2]).toEqual([paired])
  expect(api.registerPlatformAccessories).not.toHaveBeenCalled()
  const receiver = api.publishExternalAccessories.mock.calls[0][1][0]
  expect(receiver.UUID).toBe(
    hap.uuid.generate('original-rest-sounds:001122334455'),
  )
  expect(receiver.getService(hap.Service.Lightbulb)).toBeDefined()
  expect(receiver.getService(hap.Service.Television).linkedServices).toContain(
    receiver.getService(hap.Service.Fanv2),
  )
  expect(unrelated.getService(hap.Service.Switch)).toBeDefined()
})
