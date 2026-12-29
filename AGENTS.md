# Rules for AI tools

A Homebridge plugin for Tado X thermostats, in plain JavaScript without a build step.

## Commands

- `npm ci --ignore-scripts`, then `npm test`. The tests need a computer with IPv6, but use no network interfaces.
- `npm run test:device` links simulated Tado X thermostats, on the computer itself only. On Linux first run `npm run test:network`.
- Support Node.js 22, 24 and 26.

## Releases

- A new version number in `package.json` on `main` is published on GitHub right away, and on npm too once the repository is public. Change it only when the owner asks for a release.
- Use the same version in `package.json` and `package-lock.json`, and list the changes in `CHANGELOG.md`.
- A test version such as `1.0.0-beta.1` gets the npm tag `beta`.

## Do not change

- The package name, the platform `TadoXAdaptiveTemperature`, the text the accessory IDs are made from in `src/thermostat.js` and the folder ID in `src/tado.js`. Apple Home would lose the thermostats and their presets.
- `adaptiveTemperature` is off by default. The plugin uses the Aqara model number only when the user turns it on.
- The model numbers and preset handles in `src/adaptive.js` and `src/thermostat.js`. Apple Home needs them for Adaptive Temperature.
- The names `tado-x` and `link.json` in the storage folder. They lead to the only keys to the thermostats.

## Do not add

- Heat demand or valve control. Tado does that itself.
- The Tado account or cloud.
- Packages the plugin can do without.
- The standard Homebridge settings form. Keep the custom page in `homebridge-ui`.

## Privacy

- No pairing codes, keys, serial numbers, network details or email addresses in the code, tests, reports or commits.

## Texts

- Keep the settings page, README and change list short and plain.
- Say "verified" only about something seen with a real Tado X device or a real Apple Home.
