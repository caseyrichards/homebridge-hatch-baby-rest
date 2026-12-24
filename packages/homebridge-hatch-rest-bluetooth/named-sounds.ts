import type { PlatformAccessory } from 'homebridge'
import { AudioTrack } from '../shared/hatch-sleep-types.ts'
import { hap } from '../shared/hap.ts'
import { logError } from '../shared/util.ts'

// Original Bluetooth Rest track IDs, in the existing Audio Track tile's order.
export const namedSounds = [
  { id: AudioTrack.None, name: 'No Sound' },
  { id: AudioTrack.Stream, name: 'Stream' },
  { id: AudioTrack.PinkNoise, name: 'Pink Noise' },
  { id: AudioTrack.Dryer, name: 'Dryer' },
  { id: AudioTrack.Ocean, name: 'Ocean' },
  { id: AudioTrack.Wind, name: 'Wind' },
  { id: AudioTrack.Rain, name: 'Rain' },
  { id: AudioTrack.Bird, name: 'Birds' },
  { id: AudioTrack.Crickets, name: 'Crickets' },
  { id: AudioTrack.Brahms, name: 'Brahms Lullaby' },
  { id: AudioTrack.Twinkle, name: 'Twinkle Twinkle' },
  { id: AudioTrack.RockABye, name: 'Rock-a-Bye Baby' },
] as const
const validIds = new Set<number>(namedSounds.map(({ id }) => id))

interface SoundDevice {
  onIsPowered: { subscribe(callback: (v: boolean) => void): unknown }
  onAudioTrack: { subscribe(callback: (v: number) => void): unknown }
  setAudioTrack(track: number): Promise<unknown>
  setPower?(on: boolean): unknown
}

export function configureNamedSounds(
  device: SoundDevice,
  accessory: PlatformAccessory,
  controlMasterPower = false,
) {
  const { Service, Characteristic: C, HAPStatus } = hap,
    tv = accessory.addService(
      Service.Television,
      'Sounds',
      'rest-bluetooth-sounds',
    )
  tv.setPrimaryService(true)
  tv.setCharacteristic(C.ConfiguredName, accessory.displayName)
  tv.setCharacteristic(
    C.SleepDiscoveryMode,
    C.SleepDiscoveryMode.ALWAYS_DISCOVERABLE,
  )
  for (const { id, name } of namedSounds) {
    const input = accessory.addService(
      Service.InputSource,
      name,
      `rest-track-${id}`,
    )
    input.setCharacteristic(C.Identifier, id)
    input.setCharacteristic(C.ConfiguredName, name)
    input.setCharacteristic(C.InputSourceType, C.InputSourceType.APPLICATION)
    input.setCharacteristic(C.IsConfigured, C.IsConfigured.CONFIGURED)
    input.setCharacteristic(
      C.CurrentVisibilityState,
      C.CurrentVisibilityState.SHOWN,
    )
    input.setCharacteristic(
      C.TargetVisibilityState,
      C.TargetVisibilityState.SHOWN,
    )
    tv.addLinkedService(input)
  }
  // Each DisplayOrder list item is a little-endian UInt32 input identifier in a TLV.
  const order = namedSounds.flatMap(({ id }, i) => {
    const value = Buffer.alloc(6)
    value[0] = 1
    value[1] = 4
    value.writeUInt32LE(id, 2)
    return i ? [Buffer.from([0, 0]), value] : [value]
  })
  tv.setCharacteristic(C.DisplayOrder, Buffer.concat(order).toString('base64'))
  const active = tv.getCharacteristic(C.Active),
    selection = tv.getCharacteristic(C.ActiveIdentifier)
  let powered = false,
    selected: number = AudioTrack.None,
    revision = 0,
    powerEpoch = 0,
    pending = false,
    powerPending = false,
    powerRevision = 0
  const activeValue = () => (powered ? C.Active.ACTIVE : C.Active.INACTIVE),
    selectedValue = () => (powered ? selected : AudioTrack.None),
    publishState = () => {
      selection.updateValue(selectedValue())
      active.updateValue(activeValue())
    }
  active.onGet(activeValue).onSet(async (value) => {
    if (value !== C.Active.ACTIVE && value !== C.Active.INACTIVE) {
      throw HAPStatus.INVALID_VALUE_IN_REQUEST
    }
    if (value === activeValue()) return
    if (!controlMasterPower || !device.setPower) {
      throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
    }
    if (powerPending) throw HAPStatus.RESOURCE_BUSY
    const before = powerRevision,
      wanted = value === C.Active.ACTIVE
    powerPending = true
    try {
      await device.setPower(wanted)
      if (powerRevision !== before && powered !== wanted) {
        throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
      }
    } catch (error) {
      if (error === HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE) throw error
      logError(`Hatch master power write failed: ${String(error)}`)
      throw HAPStatus.SERVICE_COMMUNICATION_FAILURE
    } finally {
      powerPending = false
    }
  })
  tv.getCharacteristic(C.RemoteKey).onSet(() => {
    throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
  })
  selection.onGet(selectedValue).onSet(async (value) => {
    if (typeof value !== 'number' || !validIds.has(value)) {
      throw HAPStatus.INVALID_VALUE_IN_REQUEST
    }
    if (!powered) {
      if (value === AudioTrack.None) return
      throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
    }
    if (pending) throw HAPStatus.RESOURCE_BUSY
    if (value === selected) return
    const before = revision,
      epoch = powerEpoch
    pending = true
    try {
      try {
        await device.setAudioTrack(value)
      } catch (error) {
        logError(`Hatch sound selection failed: ${String(error)}`)
        throw HAPStatus.SERVICE_COMMUNICATION_FAILURE
      }
      if (epoch !== powerEpoch) throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
      if (revision === before) selected = value
    } finally {
      pending = false
    }
  })
  publishState()
  device.onIsPowered.subscribe((v) => {
    if (typeof v !== 'boolean') return
    powerRevision += 1
    if (v === powered) return
    powered = v
    powerEpoch += 1
    publishState()
  })
  device.onAudioTrack.subscribe((v) => {
    if (typeof v !== 'number' || !Number.isInteger(v)) return
    selected = validIds.has(v) ? v : AudioTrack.None
    revision += 1
    publishState()
  })
  return tv
}
