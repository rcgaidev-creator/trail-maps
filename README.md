# Trail Maps

Mountain trail map that runs on your phone straight from a link. You don't need an app store, and hosting is free on GitHub Pages.

**Live:** https://rcgaidev-creator.github.io/trail-maps/

## Features

- Topographic base map ([OpenTopoMap](https://opentopomap.org)) with an optional hiking trails overlay ([Waymarked Trails](https://hiking.waymarkedtrails.org)). OpenStreetMap is available as an alternative base map.
- Open a `.gpx` file from your device. It shows the track, start/finish and waypoints. GPX files never leave the device.
- Track stats: distance, ascent/descent, min/max elevation, duration and moving time (when the GPX has timestamps).
- Elevation profile: touch the chart to see that point on the map.
- GPS location: tap once to show and follow, tap again while following to stop. Dragging the map stops following.
- Offline:
  - The app works without signal after the first visit.
  - Map tiles you view are cached (about 200 MB max).
  - **Save visible area** downloads a small area for zoom levels down to 15, with a 3000-tile limit.

## Install on your phone

1. Open the live link.
   - **iPhone:** use Safari, tap **Share**, then **Add to Home Screen**.
   - **Android:** use Chrome, then tap **Install** (or menu, then **Add to Home screen**).
2. Open it from the home screen icon. It runs full screen like an app.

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

This app uses free community tile servers. Please respect their usage policies: OpenTopoMap and Waymarked Trails are for light personal use. Offline downloads are deliberately small and throttled, and OpenStreetMap tiles are never bulk-downloaded.
