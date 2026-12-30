# Truck pictures

The website shows a 3D render for each truck until real photos arrive (NFC-8, `docs/photography-shot-list.md`). The models are our own, so there are no manufacturer names, badges or copied designs on them.

- Pictures: `apps/marketing/src/assets/trucks` (WebP for pages, `share/*.png` for share images)
- Side views, all at one scale, for the home page's size picker: `apps/marketing/src/assets/trucks/side`
- On a page: `<TruckPicture kind="truck-22ft" />` or `<TruckSide model="truck-22ft" />` in `src/components/trucks`
- Examples: `/styleguide` and `/trucks`

## Changing a truck

The models and renderer are in `apps/marketing/scripts/truck-renders`:

| File         | What it holds                                                             |
| ------------ | ------------------------------------------------------------------------- |
| `specs.mjs`  | Each truck's size and shape, in metres: cab, body, wheels, axles          |
| `shader.mjs` | The surfaces and light: paint, glass, tyres, steel, tarpaulin, sun, sky   |
| `frame.mjs`  | How large each truck sits in its 4:3 frame, and the files that come out   |
| `render.mjs` | Draws them. It needs Microsoft Edge and a graphics chip; no other program |

```sh
cd apps/marketing
node scripts/truck-renders/render.mjs mini 12                 # one truck, quick and grainy
node scripts/truck-renders/render.mjs side/truck-22ft 48      # one side view, final quality
node scripts/truck-renders/render.mjs                         # everything, final quality (over an hour)
```

A quick draft overwrites the real picture, so finish with a final-quality run.

## Rules

- **View.** Front 3/4, facing right, the same camera and light for every class. The home page road uses a nearly side-on container truck (`road.webp`).
- **Colour.** Cabs are Princeton Orange, bodies are white or steel. No Truck Buck logo: the trucks belong to transporters, not to us.
- **Region.** Indian commercial vehicles: cab over the engine, yellow plate, yellow reflective tape along the side, side guards.
- **No** brand names, plate numbers or people.
- **Weight.** Under 100 KB a file. `next/image` serves smaller AVIF or WebP versions.
- **Honesty.** They are illustrations. Never describe them as photos of our fleet.

## Trucks

Each truck in the catalogue has its own model, named by its `slug`, with its real load length and tyre count. The real list depends on NFC-1.

| `slug`               | Shows                                               | Rear axles           | Steering axles |
| -------------------- | --------------------------------------------------- | -------------------- | -------------- |
| `open-19ft`          | High side boards, load under a roped tarpaulin      | 1                    | 1              |
| `mcv-20ft`           | Closed box                                          | 1                    | 1              |
| `truck-22ft`         | Closed box                                          | 1                    | 1              |
| `open-10-tyre`       | Open body, 22 ft                                    | 2                    | 1              |
| `truck-24ft`         | Closed box                                          | 1                    | 1              |
| `open-12-tyre`       | Open body, 24 ft                                    | 2                    | 2              |
| `open-14-tyre`       | Open body, 28 ft                                    | 2, and 1 single-tyre | 2              |
| `open-16-tyre`       | Open body, 31 ft                                    | 3                    | 2              |
| `container-32ft-sxl` | Ribbed container, single axle                       | 1                    | 1              |
| `container-32ft`     | Ribbed container, multi axle (MXL)                  | 2                    | 1              |
| `trailer-40ft`       | Tractor and flatbed with steel pipes between stakes | 3 on the trailer     | 1              |

`mini`, `pickup`, `lcv` and `reefer` are ready for when the catalogue adds those classes.

**Adding a truck:** add its model to `specs.mjs` and `frame.mjs`, render both views, then list it in `src/lib/truck-kinds.ts`, `truck-picture.tsx` and `truck-side.tsx`. Until then it shows its class's picture (by `icon_key`) and is left out of the size picker.
