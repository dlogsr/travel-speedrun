// Builds the compact reference data the app ships with (public/data/):
//   cities.json   — GeoNames towns with 15k+ people: names stops and decides countries
//   airports.json — OurAirports large/medium airports with IATA codes: for typing in flights by code
// Usage: node scripts/build-data.mjs "<GeoNames cities15000.txt>" "<OurAirports airports.csv>"
import fs from 'node:fs';
import path from 'node:path';

const [, , citiesFile, airportsFile] = process.argv;
const OUT = path.resolve(import.meta.dirname, '../public/data');
fs.mkdirSync(OUT, {recursive: true});
const r3 = (n) => Math.round(n * 1000) / 1000;

// [asciiName, lat, lon, countryCode, population]
const cities = [];
for (const line of fs.readFileSync(citiesFile, 'utf8').split('\n')) {
  const c = line.split('\t');
  if (c.length < 15) continue;
  cities.push([c[2], r3(+c[4]), r3(+c[5]), c[8], +c[14]]);
}
fs.writeFileSync(path.join(OUT, 'cities.json'), JSON.stringify(cities));

// Minimal CSV parser (quoted fields, commas inside quotes)
const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (field += '"'), i++;
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') row.push(field), (field = '');
    else if (ch === '\n') row.push(field), rows.push(row), (row = []), (field = '');
    else if (ch !== '\r') field += ch;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
};
const [head, ...rows] = parseCsv(fs.readFileSync(airportsFile, 'utf8'));
const col = Object.fromEntries(head.map((h, i) => [h, i]));
// {IATA: [name, lat, lon, countryCode, city]}
const airports = {};
for (const r of rows) {
  const iata = r[col.iata_code];
  if (!iata || !/^[A-Z]{3}$/.test(iata)) continue;
  if (!['large_airport', 'medium_airport'].includes(r[col.type])) continue;
  if (r[col.scheduled_service] !== 'yes') continue;
  airports[iata] = [r[col.name], r3(+r[col.latitude_deg]), r3(+r[col.longitude_deg]), r[col.iso_country], r[col.municipality]];
}
fs.writeFileSync(path.join(OUT, 'airports.json'), JSON.stringify(airports));

const kb = (f) => `${Math.round(fs.statSync(path.join(OUT, f)).size / 1024)} KB`;
console.log(`cities.json: ${cities.length} towns, ${kb('cities.json')}`);
console.log(`airports.json: ${Object.keys(airports).length} airports, ${kb('airports.json')}`);
