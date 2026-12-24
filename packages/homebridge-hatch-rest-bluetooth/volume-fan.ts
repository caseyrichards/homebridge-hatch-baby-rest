import type { PlatformAccessory } from 'homebridge'
import { hap, isTestHomebridge } from '../shared/hap.ts'
import { logError, logInfo } from '../shared/util.ts'

const subtype = 'hatch-bluetooth-volume-v1',
  // Do not use the shared getService helper: this control owns only its subtype.
  feedbackCleanup = new WeakMap<PlatformAccessory, () => void>()

interface VolumeDevice {
  name: string
  onIsPowered: {
    subscribe(callback: (powered: boolean) => void): { unsubscribe(): void }
  }
  onVolume: {
    subscribe(callback: (volume: number) => void): { unsubscribe(): void }
  }
  setVolume(volume: number): Promise<unknown>
}

export function configureVolumeFan(
  device: VolumeDevice,
  accessory: PlatformAccessory,
  enabled: boolean,
  fullRange = false,
) {
  const { Service, Characteristic, HAPStatus } = hap,
    cached = accessory.getServiceById(Service.Fanv2, subtype)
  feedbackCleanup.get(accessory)?.()
  feedbackCleanup.delete(accessory)

  if (!enabled) {
    if (cached) accessory.removeService(cached)
    return
  }

  const maxWriteVolume = fullRange ? 100 : 50,
    name = `${isTestHomebridge ? 'TEST ' : ''}${device.name} Volume`,
    fan = cached ?? accessory.addService(Service.Fanv2, name, subtype),
    speed = fan.getCharacteristic(Characteristic.RotationSpeed),
    active = fan.getCharacteristic(Characteristic.Active),
    current = fan.getCharacteristic(Characteristic.CurrentFanState)
  let volume = 0,
    revision = 0,
    pending = false,
    powered = false,
    powerEpoch = 0
  const activeValue = () =>
      powered ? Characteristic.Active.ACTIVE : Characteristic.Active.INACTIVE,
    visibleVolume = () => (powered ? volume : 0),
    currentValue = () =>
      !powered
        ? Characteristic.CurrentFanState.INACTIVE
        : volume > 0
          ? Characteristic.CurrentFanState.BLOWING_AIR
          : Characteristic.CurrentFanState.IDLE,
    publishState = () => {
      speed.updateValue(visibleVolume())
      active.updateValue(activeValue())
      current.updateValue(currentValue())
    }
  current.onGet(currentValue)

  // This is a slider, not a playback switch. Only reported master power
  // changes its Active state. Accept harmless requests for that same state.
  active.onGet(activeValue).onSet((value) => {
    if (value !== activeValue()) {
      throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
    }
  })

  speed
    // Do not tell Home that 50 is the maximum: some clients normalize a fan's
    // maximum into 100%, potentially mapping an automatic max write to 50.
    .setProps({ minValue: 0, maxValue: 100, minStep: 1 })
    .onGet(visibleVolume)
    .onSet(async (value) => {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > maxWriteVolume
      ) {
        throw HAPStatus.INVALID_VALUE_IN_REQUEST
      }
      if (!powered) throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
      if (pending) throw HAPStatus.RESOURCE_BUSY

      pending = true
      const before = revision,
        requestEpoch = powerEpoch
      try {
        try {
          // Only send the explicit volume command. Never power on, select a
          // track, replay a cached setting, or use the shared Speaker mute setter.
          await device.setVolume(value)
        } catch (error) {
          logError(`Hatch volume write failed: ${String(error)}`)
          throw HAPStatus.SERVICE_COMMUNICATION_FAILURE
        }
        // HAP adopts the requested speed after a successful write. Do not let
        // an earlier request overwrite an Off report, even across a power cycle.
        if (powerEpoch !== requestEpoch) {
          throw HAPStatus.NOT_ALLOWED_IN_CURRENT_STATE
        }
        if (revision === before) {
          volume = value
          current.updateValue(currentValue())
        }
      } finally {
        pending = false
      }
    })

  // Initialize cached Homebridge services to Off until the device reports On.
  publishState()
  const powerSubscription = device.onIsPowered.subscribe((reported) => {
      if (typeof reported !== 'boolean' || reported === powered) return
      powered = reported
      powerEpoch += 1
      publishState()
      logInfo(
        `${device.name}: Home volume ${powered ? 'active' : 'inactive'} from master power feedback`,
      )
    }),
    volumeSubscription = device.onVolume.subscribe((reported) => {
      if (!Number.isInteger(reported) || reported < 0 || reported > 100) return
      volume = reported
      revision += 1
      publishState() // Feedback only; does not send a SET.
    })
  feedbackCleanup.set(accessory, () => {
    powerSubscription.unsubscribe()
    volumeSubscription.unsubscribe()
  })
}
