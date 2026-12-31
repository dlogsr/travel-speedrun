# Travel speed run

Turn a Google Maps Timeline export (and/or flights you type in) into a 9:16 globe video of every trip: flights
drawn as they happen, cities labeled as you arrive, round-the-world trips and your most-visited country highlighted. Make it for all time, one year, a range of months, or a
single trip abroad, where the camera rides along on every flight. Uncheck any flight that never happened and everything is
worked out again without it.

Everything runs in the browser — the Timeline file is parsed in a Web Worker, the preview is a Remotion Player, and the
MP4 is encoded with WebCodecs (`@remotion/web-renderer`). Nothing is uploaded anywhere. MP4 export needs a desktop
Chromium browser (Chrome, Edge).

## Run locally

```bash
npm install
npm run dev
```

`npm test` checks the extraction on a made-up traveler. If your own Timeline, `pre-timeline.json` and `my-flight-record.json`
are in the folder above (or `RECORD_DIR`), it also checks that they reproduce that record exactly; they're never committed.

## Reference data

`public/data/` is generated and committed:

- `cities.json` — GeoNames towns with 15k+ people ([cities15000.zip](https://download.geonames.org/export/dump/cities15000.zip), CC BY 4.0): names stops, decides countries
- `airports.json` — [OurAirports](https://ourairports.com/data/) large/medium airports with IATA codes (public domain): for typed-in flights

To rebuild: `npm run data -- <cities15000.txt> <airports.csv>`

## Deploy

Push to `main` on GitHub with Pages set to "GitHub Actions"; `.github/workflows/deploy.yml` builds with the right base path.

## How it works

- `src/core/normalize.ts` — reads the Android, iPhone, and older Takeout Timeline formats
- `src/core/extract.ts` — flights (dropping drives/trains/GPS glitches, inferring ones Google missed), cities, countries, trips,
  home country, round-the-world detection, most-visited country. Always worked out from all the data, then cut to the period
- `src/video/` — the video (Remotion): tilted globe speed run that morphs into a flat world map. `detail.ts` thins the map and
  trails to what a pixel can show. `sound.ts` synthesizes the soundtrack from
  the same timing, in a worker
