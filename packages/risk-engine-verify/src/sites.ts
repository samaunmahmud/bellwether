/**
 * Places the check is run for: upland and lowland livestock country across the UK, picked to
 * spread the sample over the climates Bellwether is used in rather than one corner of it.
 *
 * These are public place names, not farms or businesses. Coordinates are rounded to 2 decimal
 * places (about a kilometre), which is finer than any of the forecast models behind the API.
 */
export interface Site {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export const SITES: readonly Site[] = [
  { id: 'wasdale', name: 'Wasdale, Cumbria', latitude: 54.45, longitude: -3.29 },
  { id: 'brecon', name: 'Brecon Beacons, Powys', latitude: 51.88, longitude: -3.44 },
  { id: 'dartmoor', name: 'Dartmoor, Devon', latitude: 50.57, longitude: -3.92 },
  { id: 'galloway', name: 'Galloway, Dumfries', latitude: 55.07, longitude: -4.42 },
  { id: 'antrim', name: 'Glens of Antrim', latitude: 55.04, longitude: -6.13 },
  { id: 'norfolk', name: 'Norfolk Broads', latitude: 52.65, longitude: 1.52 },
  { id: 'somerset', name: 'Somerset Levels', latitude: 51.11, longitude: -2.85 },
  { id: 'aberdeenshire', name: 'Aberdeenshire', latitude: 57.25, longitude: -2.38 },
];
