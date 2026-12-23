# Trail Maps

Mountain trail map that runs on your phone straight from a link. You don't need an app store, and hosting is free on GitHub Pages.

**Live:** https://rcgaidev-creator.github.io/trail-maps/

## Features

- Free base maps, no API keys: [OpenTopoMap](https://opentopomap.org), [IGN España](https://www.ign.es) topo (MTN) and aerial (PNOA), [CyclOSM](https://www.cyclosm.org) and OpenStreetMap. Optional hiking trails overlay ([Waymarked Trails](https://hiking.waymarkedtrails.org)).
- Open a `.gpx` file from your device. It shows the track, start/finish and waypoints. GPX files never leave the device.
- Track stats: distance, ascent/descent, min/max elevation, duration and moving time (when the GPX has timestamps).
- Elevation profile: touch the chart to see that point on the map.
- GPS location: tap once to show and follow, tap again while following to stop. Dragging the map stops following.
- Record a track: tap the red record button. A bar at the top shows distance, time and ascent with **Pause/Resume** and **Stop**. When you stop, name the track and **Download GPX** (or **Share** it). The track is saved every 30 s and whenever the app goes to the background, so a reload or crash loses at most 30 s (it comes back paused).
  - Fixes worse than 30 m accuracy, or less than 5 m from the last point, are skipped.
  - The screen stays on while recording (☀ in the bar). Unlike native apps (e.g. OruxMaps), a web app gets no GPS while the phone is locked or another app is in front, so keep Trail Maps open. To save battery, tap ☀ to allow the screen to lock: GPS pauses while locked and the gap is joined with a straight line when you unlock.
  - Elevation is the phone's GPS altitude, which is less precise than a barometer.
- Offline:
  - The app works without signal after the first visit.
  - Map tiles you view are cached (about 200 MB max).
  - **Save visible area** downloads a small area for zoom levels down to 15, with a 3000-tile limit.

## Install on your phone

**Install link:** https://rcgaidev-creator.github.io/trail-maps/?install

On a PC, scan this QR code with your phone instead:

<img src="public/install-qr.svg" alt="QR code for the install link" width="180" />

1. Open the install link.
   - **Android (Chrome):** tap **Install app**. If no button appears, open the Chrome menu (⋮) and tap **Install app** / **Add to Home screen**.
   - **iPhone:** use Safari, tap **Share**, then **Add to Home Screen**.
2. Open it from the home screen icon. It runs full screen like an app.

Browsers always need one tap to confirm an install; no link can install silently.

iOS may delete a web app's stored data if you don't open it for a few weeks. Re-save offline areas before a trip.

## Develop

```sh
npm install
npm run dev      # http://localhost:5173/trail-maps/
npm test
npm run build    # output in dist/
npm run preview  # test the production build (service worker included)
```

`npm run icons` regenerates the PNG icons and favicon from `public/logo.svg`.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`, which tests, builds and publishes to GitHub Pages. In the repository's **Settings → Pages**, the source must be set to **GitHub Actions**.

## Tile usage

This app uses free tile servers. Please respect their usage policies: OpenTopoMap, CyclOSM and Waymarked Trails are community servers for light personal use; IGN España data is CC-BY 4.0. Offline downloads are deliberately small and throttled, and OpenStreetMap tiles are never bulk-downloaded.
