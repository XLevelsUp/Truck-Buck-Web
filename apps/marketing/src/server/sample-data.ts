import "server-only";

import type { RateCard } from "@truckbuck/pricing";

import type { Faq, Lane, ServiceArea, TruckType } from "./catalog-types";

/*
 * OFFLINE MIRROR of supabase/migrations/20261123130100_sample_seed.sql, with the
 * truck list of 20270104090000_fr8_alignment.sql, used
 * only when Supabase isn't configured (local dev without secrets, CI e2e)
 * AND sample data is allowed. Rates are samples nobody has approved (NFC-2).
 * Keep in sync with both migrations.
 */

type SampleTruck = [
  string,
  string,
  string,
  TruckType["iconKey"],
  number,
  number,
  string,
  string,
  number,
  number,
  number,
  string[],
];
const truckRows: SampleTruck[] = [
  [
    "mcv-20ft",
    "Truck 20 ft",
    "closed",
    "mcv",
    20,
    7,
    "Pallets, packaged goods",
    "mcv",
    7,
    7,
    10,
    ["Pallets", "Packaged goods", "Auto parts"],
  ],
  [
    "truck-22ft",
    "Truck 22 ft",
    "closed",
    "mcv",
    22,
    9,
    "Packaged goods, auto parts",
    "mcv",
    7.5,
    7,
    11,
    ["Packaged goods", "Auto parts", "Textiles"],
  ],
  [
    "truck-24ft",
    "Truck 24 ft",
    "closed",
    "mcv",
    24,
    10,
    "Bulky cartons, white goods",
    "mcv",
    7.5,
    7.5,
    12,
    ["White goods", "Bulky cartons", "Furniture"],
  ],
  [
    "container-32ft-sxl",
    "Container 32 ft SXL",
    "container",
    "container",
    32,
    7,
    "Light, high-volume cargo",
    "container",
    8,
    8,
    16,
    ["E-commerce parcels", "Light cartons", "Packaged food"],
  ],
  [
    "container-32ft",
    "Container 32 ft MXL",
    "container",
    "container",
    32,
    15,
    "High-volume, weather-sensitive cargo",
    "container",
    8,
    8,
    16,
    ["High-volume cartons", "Electronics", "Weather-sensitive goods"],
  ],
  [
    "open-19ft",
    "Open body 19 ft",
    "open",
    "open",
    19,
    8,
    "Pipes, building material",
    "hcv",
    7,
    3.5,
    9,
    ["Pipes", "Building material", "Farm produce"],
  ],
  [
    "open-10-tyre",
    "Open body 10 tyre",
    "open",
    "open",
    22,
    16,
    "Steel, building material",
    "hcv",
    7.5,
    3.5,
    12,
    ["Steel", "Building material", "Bagged goods"],
  ],
  [
    "open-12-tyre",
    "Open body 12 tyre",
    "open",
    "open",
    24,
    21,
    "Heavy bagged and steel loads",
    "hcv",
    7.5,
    3.5,
    13,
    ["Steel", "Cement", "Bagged goods"],
  ],
  [
    "open-14-tyre",
    "Open body 14 tyre",
    "open",
    "open",
    28,
    25,
    "Heavy industrial loads",
    "hcv",
    8,
    3.5,
    15,
    ["Steel coils", "Cement", "Granite"],
  ],
  [
    "open-16-tyre",
    "Open body 16 tyre",
    "open",
    "open",
    31,
    30,
    "The heaviest open loads",
    "hcv",
    8,
    3.5,
    16,
    ["Steel coils", "Granite", "Bulk bagged goods"],
  ],
  [
    "trailer-40ft",
    "Trailer 40 ft",
    "trailer",
    "trailer",
    40,
    27,
    "Machinery, long and heavy cargo",
    "trailer",
    8,
    8,
    20,
    ["Machinery", "Long steel", "Shipping containers"],
  ],
];

export const sampleTrucks: TruckType[] = truckRows.map(
  ([
    slug,
    name,
    bodyType,
    iconKey,
    lengthFt,
    payloadTonnes,
    goodFor,
    truckClass,
    widthFt,
    heightFt,
    pallets,
    typicalLoads,
  ]) => ({
    slug,
    name,
    bodyType,
    iconKey,
    lengthFt,
    payloadTonnes,
    goodFor,
    truckClass,
    widthFt,
    heightFt,
    pallets,
    typicalLoads,
    imageUrl: null,
    imageAlt: null,
    isSample: true,
  }),
);

const slabs3 = (a: number, b: number, c: number) => [
  { upToKm: 100, perKmPaise: a },
  { upToKm: 500, perKmPaise: b },
  { upToKm: null, perKmPaise: c },
];

const cardInputs: [string, number, number, RateCard["kmSlabs"], number][] = [
  ["mcv-20ft", 350_000, 50, slabs3(5_000, 4_200, 3_700), 36],
  ["truck-22ft", 380_000, 50, slabs3(5_400, 4_500, 4_000), 36],
  ["truck-24ft", 420_000, 50, slabs3(5_800, 4_900, 4_300), 36],
  ["container-32ft-sxl", 520_000, 100, slabs3(6_600, 5_500, 4_900), 34],
  ["container-32ft", 600_000, 100, slabs3(7_500, 6_200, 5_500), 34],
  ["open-19ft", 360_000, 50, slabs3(5_200, 4_400, 3_900), 36],
  ["open-10-tyre", 560_000, 100, slabs3(7_400, 6_200, 5_600), 34],
  ["open-12-tyre", 640_000, 100, slabs3(8_400, 7_100, 6_400), 32],
  ["open-14-tyre", 720_000, 100, slabs3(9_400, 8_000, 7_200), 32],
  ["open-16-tyre", 800_000, 100, slabs3(10_400, 8_900, 8_000), 30],
  ["trailer-40ft", 860_000, 100, slabs3(11_200, 9_500, 8_600), 30],
];

export const sampleRateCards: RateCard[] = cardInputs.map(
  ([slug, base, minKm, kmSlabs, speed]) => ({
    truckTypeSlug: slug,
    version: "sample-2026-11",
    baseFarePaise: base,
    minKm,
    kmSlabs,
    loadingHours: 2,
    avgSpeedKmph: speed,
    nightSurchargePct: 10,
    nightStartHourIst: 22,
    nightEndHourIst: 6,
    urgentSurchargePct: 15,
    urgentWithinHours: 24,
    gstPct: 12,
    rangeLowPct: 8,
    rangeHighPct: 12,
    roundToPaise: 10_000,
    includes: ["Truck and driver", "Fuel", "Driver allowance"],
    excludes: ["Tolls (paid at actuals)", "Loading and unloading labour", "Waiting beyond 2 hours"],
  }),
);

/**
 * Offline stand-ins for local builds without Supabase. The first eight are
 * the cities the client confirmed (real rows live in Supabase); here every
 * row is flagged sample because nothing below is read from the database.
 */
export const sampleAreas: ServiceArea[] = [
  ["coimbatore", "Coimbatore", "Tamil Nadu", 11.0168, 76.9558, 40],
  ["tiruppur", "Tiruppur", "Tamil Nadu", 11.1085, 77.3411, 30],
  ["erode", "Erode", "Tamil Nadu", 11.341, 77.7172, 30],
  ["salem", "Salem", "Tamil Nadu", 11.6643, 78.146, 35],
  ["chennai", "Chennai", "Tamil Nadu", 13.0827, 80.2707, 60],
  ["madurai", "Madurai", "Tamil Nadu", 9.9252, 78.1198, 40],
  ["bengaluru", "Bengaluru", "Karnataka", 12.9716, 77.5946, 60],
  ["kochi", "Kochi", "Kerala", 9.9312, 76.2673, 40],
  ["hyderabad", "Hyderabad", "Telangana", 17.385, 78.4867, 60],
].map(([slug, name, state, lat, lng, radiusKm]) => ({
  slug: slug as string,
  name: name as string,
  state: state as string,
  lat: lat as number,
  lng: lng as number,
  radiusKm: radiusKm as number,
  isSample: true,
  industries: [],
  factsSource: null,
  factsReviewed: false,
}));

const laneDefaults = {
  isSample: true,
  highways: [] as string[],
  tollNote: null,
  commonGoods: [] as string[],
  factsSource: null,
  factsReviewed: false,
};

export const sampleLanes: Lane[] = [
  // One lane with every fact filled in, so the full route template can be
  // previewed and tested offline. Sample: never indexed, never in production.
  {
    ...laneDefaults,
    from: "coimbatore",
    to: "kochi",
    highways: ["NH 544"],
    tollNote: "Toll plazas on NH 544; tolls are billed as shown in your estimate.",
    commonGoods: ["Textile machinery parts:6", "Coir products:4", "FMCG cartons:3"],
    factsSource: "Sample data for testing",
    factsReviewed: true,
  },
  ...[
    ["chennai", "bengaluru"],
    ["chennai", "coimbatore"],
    ["chennai", "madurai"],
    ["bengaluru", "kochi"],
    ["tiruppur", "bengaluru"],
    ["erode", "chennai"],
    ["salem", "bengaluru"],
    ["madurai", "coimbatore"],
    ["chennai", "hyderabad"],
  ].map(([from, to]) => ({ ...laneDefaults, from: from as string, to: to as string })),
];

export const sampleFaqs: Faq[] = [
  [
    "What is a full truck load (FTL)?",
    "You book the whole truck for your goods. Nobody else's load shares it, so it goes straight from pickup to drop.",
  ],
  [
    "Do I need to sign up to see a price?",
    "No. Enter pickup, drop and truck type to see a fare range. Leave your number only if you want us to call you.",
  ],
  [
    "How is the fare calculated?",
    "From the road distance, the truck type and the pickup time. Night and same-day pickups can cost more. The estimate lists what is included and what is not.",
  ],
  [
    "Why do I see a range, not one price?",
    "The final fare depends on details we confirm with you, such as exact addresses and loading time. You agree the final fare before anything is booked.",
  ],
  [
    "Who carries my goods?",
    "A transporter from TruckBuck's closed network. Every transporter is checked before they can accept a load. It is not an open load board.",
  ],
  [
    "What happens after I ask for a callback?",
    "Our team calls the number you gave, confirms the details and the fare, and assigns a vetted transporter.",
  ],
  [
    "Can I continue on WhatsApp instead?",
    "Yes. After you see your fare, tap Continue on WhatsApp. The message already includes your route, truck and estimate.",
  ],
  [
    "Which cities do you serve?",
    "See the coverage map on this page. If your route is not listed, leave your number and we will call you if we can help.",
  ],
].map(([question, answer]) => ({ question: question as string, answer: answer as string }));
