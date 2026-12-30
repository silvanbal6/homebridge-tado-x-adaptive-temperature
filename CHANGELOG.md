# Changelog

## 1.0.1

- Simpler text with the screenshots in the README. The plugin works the same as in 1.0.0.

## 1.0.0

First stable version, and the first one on npm.

- The plugin works the same as in 1.0.0-beta.2.
- The README has screenshots and explains how to install the plugin from the Homebridge UI.

## 1.0.0-beta.2

- The settings page is more compact: all thermostats are in one table, and pairing fits on one screen.
- Pairing shows how far it is, can be cancelled, and ends with a clear result.
- The ⋯ button of a thermostat unlinks it.
- The page no longer asks you to save and restart after linking when that is not needed.
- The first version works on a real Homebridge with real Tado X thermostats.

## 1.0.0-beta.1

First test version.

- Puts Tado X thermostats in Apple Home as Matter thermostats with humidity and Adaptive Temperature. You can link several, each with its own name.
- Talks to the thermostats over your own network with Matter, without a Tado account or cloud.
- Links and unlinks thermostats from the plugin's settings page.
- Only tested with simulated thermostats so far, not with real Tado X devices.
