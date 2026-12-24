import { hap, isTestHomebridge } from '../shared/hap.ts'
import { useLogger } from '../shared/util.ts'
import { stripMacAddress } from './util.ts'
import { LightAndSoundMachineAccessory } from '../shared/light-and-sound-machine.ts'
import type {
  API,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  PlatformConfig,
} from 'homebridge'
import { Rest } from './rest.ts'
import { configureVolumeFan } from './volume-fan.ts'
import { configureNamedSounds } from './named-sounds.ts'

export const pluginName = 'homebridge-hatch-rest-bluetooth'
export const platformName = 'HatchRestBluetooth'

interface RestLightConfig {
  name: string
  macAddress: string
  appleHomeVolume?: boolean
  appleHomeFullVolume?: boolean
  appleHomeNamedSounds?: boolean
  appleHomeHideLegacySounds?: boolean
  appleHomeCombinedReceiver?: boolean
  appleHomeRetireOriginalAccessory?: boolean
}

export interface HatchRestBluetoothPlatformOptions {
  restLights?: RestLightConfig[]
}

export class HatchRestBluetoothPlatform implements DynamicPlatformPlugin {
  private readonly homebridgeAccessories: {
    [uuid: string]: PlatformAccessory
  } = {}

  public log
  public config
  public api

  constructor(
    log: Logging,
    config: PlatformConfig & HatchRestBluetoothPlatformOptions,
    api: API,
  ) {
    this.log = log
    this.config = config
    this.api = api

    useLogger({
      logInfo(message) {
        log.info(message)
      },
      logError(message) {
        log.error(message)
      },
    })

    if (!config) {
      this.log.info('No configuration found for platform HatchBabyRest')
      return
    }

    this.api.on('didFinishLaunching', () => {
      this.log.debug('didFinishLaunching')
      this.loadDevices()
    })

    this.homebridgeAccessories = {}
  }

  configureAccessory(accessory: PlatformAccessory) {
    this.log.info(
      `Configuring cached accessory ${accessory.UUID} ${accessory.displayName}`,
    )
    this.log.debug('%j', accessory)
    this.homebridgeAccessories[accessory.UUID] = accessory
  }

  loadDevices() {
    const restLights =
        this.config.restLights?.map(
          ({
            name,
            macAddress,
            appleHomeVolume,
            appleHomeFullVolume,
            appleHomeNamedSounds,
            appleHomeHideLegacySounds,
            appleHomeCombinedReceiver,
            appleHomeRetireOriginalAccessory,
          }) => ({
            device: new Rest(name, macAddress),
            appleHomeVolume: appleHomeVolume === true,
            appleHomeFullVolume: appleHomeFullVolume === true,
            appleHomeNamedSounds: appleHomeNamedSounds === true,
            appleHomeHideLegacySounds:
              appleHomeNamedSounds === true &&
              appleHomeHideLegacySounds === true,
            appleHomeCombinedReceiver:
              appleHomeNamedSounds === true &&
              appleHomeVolume === true &&
              appleHomeCombinedReceiver === true,
            appleHomeRetireOriginalAccessory:
              appleHomeNamedSounds === true &&
              appleHomeVolume === true &&
              appleHomeCombinedReceiver === true &&
              appleHomeRetireOriginalAccessory === true,
          }),
        ) || [],
      { api } = this,
      cachedAccessoryIds = Object.keys(this.homebridgeAccessories),
      platformAccessories: PlatformAccessory[] = [],
      activeAccessoryIds: string[] = [],
      debugPrefix = isTestHomebridge ? 'TEST ' : ''

    this.log.info(`Configuring ${restLights.length} Rest Sound Machines`)

    restLights.forEach(
      ({
        device,
        appleHomeVolume,
        appleHomeFullVolume,
        appleHomeNamedSounds,
        appleHomeHideLegacySounds,
        appleHomeCombinedReceiver,
        appleHomeRetireOriginalAccessory,
      }) => {
        const id = stripMacAddress(device.macAddress),
          uuid = hap.uuid.generate(debugPrefix + id),
          displayName = debugPrefix + device.name,
          createHomebridgeAccessory = () => {
            const accessory = new api.platformAccessory(
              displayName,
              uuid,
              hap.Categories.LIGHTBULB,
            )

            this.log.info(`Adding new Hatch ${device.model} - ${displayName}`)
            platformAccessories.push(accessory)

            return accessory
          }

        if (!appleHomeRetireOriginalAccessory) {
          const homebridgeAccessory =
            this.homebridgeAccessories[uuid] || createHomebridgeAccessory()
          new LightAndSoundMachineAccessory(
            device,
            homebridgeAccessory,
            appleHomeHideLegacySounds,
          )
          configureVolumeFan(
            device,
            homebridgeAccessory,
            appleHomeVolume,
            appleHomeFullVolume,
          )
          this.homebridgeAccessories[uuid] = homebridgeAccessory
          activeAccessoryIds.push(uuid)
        }

        if (appleHomeNamedSounds) {
          // Publish a separate receiver rather than change the existing accessory
          // or its service IDs. Reuse the same pinned Bluetooth Rest instance.
          const receiverUuid = hap.uuid.generate(
              debugPrefix + 'original-rest-sounds:' + id,
            ),
            receiver = new api.platformAccessory(
              `${displayName} Sounds`,
              receiverUuid,
              hap.Categories.AUDIO_RECEIVER,
            ),
            tv = configureNamedSounds(
              device,
              receiver,
              appleHomeCombinedReceiver,
            )
          if (appleHomeCombinedReceiver) {
            // Light is an additional service; TV input and volume remain linked.
            new LightAndSoundMachineAccessory(device, receiver, true, true)
            configureVolumeFan(device, receiver, true, appleHomeFullVolume)
            const volume = receiver.getServiceById(
              hap.Service.Fanv2,
              'hatch-bluetooth-volume-v1',
            )
            if (volume) tv.addLinkedService(volume)
          }
          api.publishExternalAccessories(pluginName, [receiver])
        }
      },
    )

    if (platformAccessories.length) {
      api.registerPlatformAccessories(
        pluginName,
        platformName,
        platformAccessories,
      )
    }

    const staleAccessories = cachedAccessoryIds
      .filter((cachedId) => !activeAccessoryIds.includes(cachedId))
      .map((id) => this.homebridgeAccessories[id])

    staleAccessories.forEach((staleAccessory) => {
      this.log.info(
        `Removing stale cached accessory ${staleAccessory.UUID} ${staleAccessory.displayName}`,
      )
    })

    if (staleAccessories.length) {
      this.api.unregisterPlatformAccessories(
        pluginName,
        platformName,
        staleAccessories,
      )
    }
  }
}
