# Homebridge Tado X Adaptive Temperature

[![Latest](https://img.shields.io/npm/v/homebridge-tado-x-adaptive-temperature?label=latest&color=blue)](https://www.npmjs.com/package/homebridge-tado-x-adaptive-temperature)
[![Downloads](https://img.shields.io/npm/dw/homebridge-tado-x-adaptive-temperature?label=downloads&color=teal)](https://www.npmjs.com/package/homebridge-tado-x-adaptive-temperature)
[![Tests](https://img.shields.io/github/actions/workflow/status/silvanbal6/homebridge-tado-x-adaptive-temperature/test.yml?branch=main&label=tests)](https://github.com/silvanbal6/homebridge-tado-x-adaptive-temperature/actions/workflows/test.yml)
[![Homebridge](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fregistry.npmjs.org%2Fhomebridge-tado-x-adaptive-temperature%2Flatest&query=%24.engines.homebridge&label=homebridge&color=purple&logo=homebridge&logoColor=white)](https://homebridge.io)
[![Node.js](https://img.shields.io/node/v/homebridge-tado-x-adaptive-temperature?label=node&color=brightgreen&logo=nodedotjs&logoColor=white)](https://nodejs.org)

Control Tado X thermostats from Apple Home, with humidity and Adaptive Temperature. The plugin talks to them over your own network with Matter, without a Tado account or cloud.

Found a problem? [Report it here](https://github.com/silvanbal6/homebridge-tado-x-adaptive-temperature/issues).
See [what changed](https://github.com/silvanbal6/homebridge-tado-x-adaptive-temperature/blob/main/CHANGELOG.md) in each version.

For a Tado V3 or V3+ with an Internet Bridge, use [homebridge-tado-v3-adaptive-temperature](https://www.npmjs.com/package/homebridge-tado-v3-adaptive-temperature).

## What you get in Apple Home

For each Tado X thermostat that you link:

- **Thermostat:** current temperature, target temperature within the limits of your Tado, heating on or off, and whether it is heating right now
- **Humidity:** as a separate sensor
- **Adaptive Temperature (optional):** Apple Home chooses between At Home, Away, Night and Extended Away. You set the temperature of each one there

The plugin only passes on the temperature and on or off. Tado still decides when to heat and controls your radiator valves the way you set them up in the Tado app.

## Which device to link

| Device | Link it? |
|---|---|
| Smart Thermostat X (wired) | Yes |
| Wireless Temperature Sensor X | Yes, if you can set a temperature on it in Apple Home. Some older units only measure. The plugin tells you when you link one |
| Smart Radiator Thermostat X | Only for a room without one of the two above |

Link one device for each room.

## Before you install

- **It is only tested in one home so far.** Please report what works and what does not.
- **The thermostats stay in the Tado app.** Matter allows several links side by side.
- **A thermostat that is already in Apple Home shows up twice:** once from Tado and once from this plugin. Use only the one from this plugin in automations. Remove the other one once everything works.
- **Homebridge has to reach your Thread network.** See [Network](#network).
- **Adaptive Temperature is off until you turn it on.** It makes the plugin present your thermostats as Aqara thermostats. See [Adaptive Temperature](#adaptive-temperature).
- **An iOS or Homebridge update may break it,** because it relies on parts that Apple and Homebridge do not document.

## Screenshots

The settings page, when you link a thermostat, while it is linking, and with three thermostats linked:

<p>
  <img src="docs/enter-code.png" width="32%" alt="The page explains where to find the Matter code and asks for a name and the code">
  <img src="docs/pairing.png" width="32%" alt="The page shows how far linking the thermostat is">
  <img src="docs/linked.png" width="32%" alt="Three linked thermostats with their temperature, target and humidity, and the Adaptive Temperature setting">
</p>

In dark mode on a phone:

<img src="docs/phone-dark.png" width="32%" alt="The linked thermostats in dark mode on a phone">

In Apple Home, the thermostat, Adaptive Temperature and the humidity sensor. These three were taken with the [Tado V3 plugin](https://github.com/silvanbal6/homebridge-tado-v3-adaptive-temperature), which adds the same kind of thermostat:

<p>
  <img src="docs/home-thermostat.png" width="32%" alt="A Tado thermostat in Apple Home, set to 15 degrees until the next event">
  <img src="docs/home-adaptive-temperature.png" width="32%" alt="Adaptive Temperature in Apple Home, with a temperature for At Home and Away">
  <img src="docs/home-humidity.png" width="32%" alt="A Tado thermostat and its humidity sensor in Apple Home">
</p>

## Installation

You need:

- **Homebridge 2.6** or a newer 2.x version
- **Node.js 26** (recommended), 24 or 22 (22.20 or newer)
- an Apple home hub that supports Matter, on the same network as Homebridge, with IPv6
- a Thread border router for your Tado X devices, such as the Tado Bridge X

1. Back up Homebridge.
2. In the Homebridge UI, open **Plugins**, search for `homebridge-tado-x-adaptive-temperature` and install it.
3. Add the [configuration](#configuration) below.
4. Restart Homebridge itself, not just the child bridge. Do this after every update too.

Without the Homebridge UI, install it with `sudo npm install -g homebridge-tado-x-adaptive-temperature`.

## Setup

### 1. Link your thermostats

1. In the Tado app on a phone, open **Settings**, **Rooms & Devices** and the thermostat, then choose **Device linking**. You get a Matter code that works for a short time.
2. Open the plugin settings, give the thermostat a name and enter the code.
3. Repeat this for each thermostat.
4. If you want Adaptive Temperature, turn it on here, before you add the thermostats to Apple Home. Choose **Save** and restart Homebridge.
5. In the Tado app, turn off the schedule of these rooms and Geofencing. Otherwise both keep changing the heating.

### 2. Add them to Apple Home

Each thermostat has its own pairing code in the Homebridge UI. Scan them one by one in Apple Home with **Add Accessory**. Expect a warning about an uncertified accessory. With Adaptive Temperature on, Apple Home may call them Aqara thermostats.

## Configuration

Run the plugin in its own child bridge, with HomeKit off and Matter on for standalone accessories only:

```json
{
  "platform": "TadoXAdaptiveTemperature",
  "name": "Tado X",
  "_bridge": {
    "username": "0E:XX:XX:XX:XX:XX",
    "port": 45571,
    "hap": { "enabled": false },
    "matter": { "enabled": false, "externalsOnly": true }
  }
}
```

Replace each `XX` with two characters of your own, from 0 to 9 and A to F. Homebridge needs a different `username` and `port` for every child bridge.

| Setting | Default | Description |
|---|---|---|
| `name` | `Tado X` | Name of the plugin in the log |
| `adaptiveTemperature` | `false` | Turns on [Adaptive Temperature](#adaptive-temperature) for all linked thermostats, with the model number of an Aqara thermostat |

### Network

- Homebridge gives each thermostat its own UDP port, normally from 5530 to 5541. That is room for 12. For more, or to choose the ports yourself, add `"matterPorts": { "start": 5561, "end": 5580 }` at the top level of the Homebridge config. It applies to every standalone Matter accessory.
- Allow those ports and multicast DNS (UDP 5353), from your own network only.
- Tado X devices are on Thread. The computer that runs Homebridge needs IPv6 and has to accept the route that your Thread border router announces. On Linux without NetworkManager, that needs `net.ipv6.conf.<interface>.accept_ra_rt_info_max_plen=64`, and `accept_ra=2` if IP forwarding is on. In Docker, use host networking.

## How it behaves

- **Start:** the plugin takes over what the Tado is set to. It changes nothing by itself.
- **Changes on the Tado:** a change on the thermostat or in the Tado app shows up in Apple Home as a manual change.
- **Changes in Apple Home:** a new temperature stays until the next Adaptive Temperature event, or until you choose End Hold.
- **Off:** while the heating is off in Apple Home, Adaptive Temperature does not turn it on.
- **Heating right now:** not every Tado X reports this. If yours does not, the plugin shows heating while the target is above the current temperature.
- **No contact:** the plugin keeps trying. After 5 minutes Apple Home no longer shows a temperature. A change you made in Apple Home is sent later, unless someone changed the Tado in the meantime.

## Adaptive Temperature

Apple does not document what a thermostat needs for this. According to [tests by gongloo](https://gist.github.com/gongloo/925d6e84673be49084eebf0decccd4a1), Apple Home only offers it for a standalone Matter thermostat with a model number it knows. If you turn this on, the plugin uses the Matter vendor and product number of the **Aqara Thermostat Hub W200**. It is not an Aqara product, and it is not certified for Matter. Turn it on only if you accept that.

With the setting off, the plugin does not use Aqara's number and shows normal thermostats. If a change of this setting does not show up in Apple Home, remove the thermostats there and add them again.

Homebridge has no official way to publish a standalone thermostat yet, so the plugin uses internal parts of it. It was tested with Homebridge 2.6.0. If an update changes those parts, the plugin logs an error and the thermostats do not start. The Tado itself keeps working.

## Troubleshooting

- **No thermostat with this code was found:** ask for a new code, because it expires. Then check the [network](#network).
- **"This device only measures":** link the radiator thermostat of that room instead.
- **"The Tado did not keep" in the log:** the device accepted the temperature but went back to another one. Check the schedule and Geofencing in the Tado app.
- **"Matter is off for the bridge this plugin runs on":** check the `matter` part of the [configuration](#configuration), then restart Homebridge.
- **A thermostat does not start after installing or updating:** restart Homebridge itself, not just the child bridge.

## Removal

1. In the plugin settings, choose **⋯** next to each thermostat, then **Unlink**.
2. Remove the thermostats from Apple Home while Homebridge is running.
3. Uninstall the plugin and remove its Matter accessories in the Homebridge UI.

## Privacy and security

- Use this on a trusted network, and keep the Homebridge UI private.
- The keys to your thermostats are in `tado-x` in the Homebridge storage folder. Do not share it. If you lose it, link the thermostats again.
- Homebridge writes the Matter pairing codes to its log. Leave them out when you share the log.

## Credits and license

Copyright (c) 2026 silvanbal6. Licensed under the [MIT License](LICENSE).

Adaptive Temperature is based on work by gongloo for [Home Assistant Matter Hub](https://github.com/RiDDiX/home-assistant-matter-hub/pull/561), licensed under the Apache License 2.0. See [NOTICE](NOTICE).

This plugin was made with the help of AI tools.

## Disclaimer

This is an independent plugin. It is not made, approved or supported by any company named here. Their names are only used to say what the plugin works with, and all trademarks belong to their owners.
