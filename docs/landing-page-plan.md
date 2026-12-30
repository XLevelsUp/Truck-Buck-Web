# Landing page redesign: plan, section by section

Status: **approved 29 December 2026; all nine sections built** · Scope: the home page and the shared header and footer.

## The aim

Someone booking a truck for the first time should trust the page at a glance and get a price in under a minute. The page should look
made for Indian road freight, not like a template.

**Keep:** brand colours, day mode, five languages, FR8's features, sample labels on prices, our speed limits.
**Avoid:** claims we can't prove, stock photos, invented reviews or numbers, FR8's text or design.

## What is wrong today

| Problem                                                                                                    | Where                     |
| ---------------------------------------------------------------------------------------------------------- | ------------------------- |
| Very long: about 9,100 px on desktop and 15,400 px on a phone                                              | Whole page                |
| Six price tables with 11 rows each take up almost a third of a phone's page                                | Popular routes            |
| Half the first screen is empty, and the phone picture shows grey bars cut off at the edge                  | Hero                      |
| The same outlined white box is used for prices, trucks, steps, audiences and papers, so nothing stands out | Whole page                |
| 20 ft, 22 ft and 24 ft trucks have the same picture, so it doesn't help anyone choose                      | Trucks                    |
| 20+ questions in uneven columns with large gaps                                                            | Questions                 |
| A two-row comparison table, a one-line trust strip and an empty "Contact" heading look unfinished          | Comparison, trust, footer |

## Design direction: the road

One idea carries the page: **a road from pickup to drop.** It starts in the search, where the two cities you pick become its two ends,
and comes back in the steps and the closing section. Everything around it stays quiet.

- **Colour:** white page, Platinum `#F5F6F7` for a few bands, Jet Black `#292F36` for text and two dark sections, Orange `#FC8603` only
  for the main button, the road and the truck.
- **Type:** Barlow, the brand's text font, whose shapes come from road signs. It is used large and bold for headings too until the
  client supplies Helvetica Neue.
- **Layout:** left aligned, wide, with a different shape for each section. Boxes only where something can be opened or chosen.
- **Movement:** one moment, when the truck drives the road after a route is chosen. None for visitors who turn motion off.

```text
HERO, desktop
+------------------------------------------------------------------+
| logo   Book truck | Find load              English   Get a price |
|                                                                  |
|  Book a truck like                                               |
|  you book a cab.            (large, across the page)             |
|                                                                  |
|  [ From  Coimbatore ] <> [ To  Chennai ]          [ Get price ]  |
|                                                                  |
|  o==============[truck]=================================o        |
|  Coimbatore                                        Chennai       |
+------------------------------------------------------------------+
```

## Sections, in build order

Each is built, checked and shown before the next one starts.

| #   | Section                   | What changes                                                                                                                                         |
| --- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Type, header and hero** | Barlow, a new heading scale, a calmer header, the search across the page and the road beneath it. The empty space and the phone picture go           |
| 2   | **Popular routes**        | One rate board instead of six tables. Choose a route, see its trucks and rates, open the rest. Sample label stays                                    |
| 3   | **Trucks**                | Trucks drawn to the same scale beside a length ruler, so 20 ft and 40 ft look different. Choose one to see payload and suitable goods                |
| 4   | **How it works**          | The four steps as stops along the road, each with a small, readable picture of what the shipper sees                                                 |
| 5   | **Why Truck Buck**        | Merges the trust strip and the broker comparison into one dark section that contrasts a broker call with a Truck Buck booking. Confirmed claims only |
| 6   | **Truck owners, drivers** | Merges the three audience boxes and the app strip. One wide panel for truck owners, a smaller one for drivers with the app links                     |
| 7   | **Where we run**          | A larger map. Choose a city to light up its routes and open its page. All 43 cities stay listed                                                      |
| 8   | **Papers and questions**  | The three trip papers drawn as real-looking documents, and the six most useful questions. The rest move behind a link to Help                        |
| 9   | **Closing and footer**    | The road reaches its end with a second search. Footer tidied and the empty heading removed                                                           |

The page follows this same order. The app strip moves down from third place into section 6; every other FR8 feature keeps a place.

Reviews and live counters stay hidden until there are real ones; section 5 leaves room for them.

## Sections 2 to 9 in detail

### 2. Popular routes: one rate board

**Job:** let a visitor see a real-looking price without typing anything.

```text
Truck rates on popular routes                          [Sample rates]

 Coimbatore to Kochi     |  Coimbatore to Kochi
 Chennai to Bengaluru  < |  [truck]  Truck 20 ft          13,440
 ...four more            |  [truck]  Container 32 ft SXL  18,928
                         |  ...five trucks, then
                         |  See all trucks and past rates
```

- Six routes on the left, one board on the right. On a phone the routes become a row that scrolls sideways above the board.
- Each row has the 3D truck, its name, and the rate set large. "Market rate" or "Estimate" stays beside it.
- Each route also shows its lowest rate, so all six can be compared at a glance.
- Five trucks show, one of each class first; the link opens the route page with all 11. Find Load shows all 11, because owners have no route page of their own.
- The first route is open on arrival. All six stay in the page's HTML for search engines, and arrow keys move between them.
- The same block is on Find Load, Container trucks and Freight calculator, so those three pages improve too. Find Load keeps showing freight before GST.

**Needs:** nothing. Prices stay marked sample.

### 3. Trucks to scale

**Job:** help someone pick the right size. This is where the 3D trucks do the most work.

```text
 Trucks for every load
 [ 19 ft | 20 ft | 22 ft | 24 ft | 32 ft SXL | 32 ft MXL | 10-tyre ... | 40 ft ]

        [==== 24 ft closed truck, side view ====][cab]
 0 ft ........ 10 ........ 20 ........ 30 ........ 40

 10 tonnes    24 ft    Bulky cartons, white goods    [ See rates ]  Details
```

- One wide stage with a ruler in feet. Choosing a truck swaps it in at true scale, with the 40 ft trailer as a faint outline behind it.
- **11 new side-view renders**, one per truck in the catalogue: 20, 22 and 24 ft at their real lengths, and 10, 12, 14 and 16-tyre trucks with the right number of wheels. This fixes the repeated picture.
- The same exact trucks then replace the shared pictures on `/trucks`, truck pages and rate rows.
- On a phone: one truck at a time, chosen from a row of sizes, with the ruler under it.

**Needs:** nothing now. The final truck list is still NFC-1; a new truck means one new render.

### 4. How it works: four stops

**Job:** show that booking is short.

- The road from the first screen returns as a line with four kilometre stones. Each stop has one clear picture of what the shipper sees: the two cities, the fare, the 3D truck assigned, the delivery paper.
- The looping phone, its pause button and its grey bars go. Nothing moves here, which also helps the speed score.
- Desktop: four stops across. Phone: a line down the left side.

**Fix the wording of step 4.** It says "Track and get POD", but `content-claims.md` lists trip updates and proof of delivery on every trip as **not yet confirmed**. Until the client confirms them, step 4 becomes "Truck on the way", without those promises, in all five languages. Two unconfirmed promises on `/shippers` ("No idea where the load is", "Lost PODs") now wait for the same switches.

### 5. Why Truck Buck: the dark section

**Job:** answer "why not just call my broker?"

- One Jet Black band with large type. A broker call on the left in grey, a Truck Buck booking on the right in white and orange.
- **Only two points are confirmed today:** the fare range is shown up front, and every transporter is vetted. So the section is designed around two strong statements, not a table with two rows.
- Tracking, proof of delivery and GST invoice are built in but hidden. Each appears when its switch in `company.ts` is turned on, and the layout works with two to five points.
- Reviews join here once there are real ones.

### 6. Truck owners and drivers

**Job:** send the other half of the audience to the right page.

- Truck owners get a wide panel with the open-body truck and "Find load". Drivers get a smaller one with the app links.
- Shippers are dropped from this block: the whole page above is for them.
- No mention of commission or steady loads: those terms are not public yet.

### 7. Where we run

**Job:** answer "do you serve my city?" quickly.

- The map becomes the section: large, with all 43 cities. Choose one, on the map or in the list, and its popular routes light up with links to the city and route pages.
- On a phone the city search and list come first and the map second, because small dots are hard to tap.
- State names and cities stay readable without the map, for screen readers and search engines.

### 8. Papers and questions

**Job:** remove the last doubts.

- The three trip papers (LR, POD, e-way bill) drawn as documents with their key parts labelled. They open the same explanations as today. No government emblem and no copied form.
- Six questions instead of 20+: full truck load, how the fare is worked out, why a range, who carries the goods, which cities, and whether an account is needed. The rest stay one tap away in Help.
- The papers are in all five languages. The four translations are drafts and wait for a reader, like the others.
- On a phone the papers are a row to swipe.

### 9. Closing and footer

- The road ends at a kilometre stone with a second, shorter search, so a visitor at the bottom doesn't scroll back up.
- The footer gets clear groups, and the Contact heading shows only when there is something under it.
- Last pass over the whole page: length, speed, all five languages.

## Order and size

| Step | Sections | Why together                                             | Size   |
| ---- | -------- | -------------------------------------------------------- | ------ |
| A    | 2        | Biggest cut in page length. Improves four pages at once  | Medium |
| B    | 3        | New renders, then used across the site                   | Large  |
| C    | 4 and 5  | Both retell the booking story, and both depend on claims | Medium |
| D    | 6 and 7  | Mostly rearranging what exists, plus the city picker     | Medium |
| E    | 8 and 9  | Fewer questions, paper drawings, the end of the road     | Medium |

Each step ends with pictures for approval, as before. Step B can start before A; no other step depends on the next.

## Questions for the client

These don't block a start, but the first one decides how strong section 5 can be.

1. Can we promise these at launch: trip status updates, proof of delivery on every trip, GST invoice, KYC-checked drivers?
2. Is the 11-truck list final, or should mini trucks, pickups and refrigerated trucks be added? Their pictures are ready.
3. May the website mention the 5% commission to truck owners?

## Approaches considered

| Approach                    | Trade-off                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| Polish the current sections | Quick, but the page stays long and still looks like a template                           |
| Photo-led page              | Strongest once we have real photos. There are none yet, and we don't use stock           |
| **The road (recommended)**  | More drawing work, but it is ours, needs no photos and loads fast. Photos can join later |

## Checks for every section

Section 1 with the 3D trucks scores a median of 96 on a phone (five runs, this computer), so there is a little room to spare.

- Pictures at phone, tablet and desktop widths, in English and Tamil (the longest text).
- Keyboard use, contrast and reduced motion.
- Speed: at most 80 KB of our own compressed JavaScript per page, and a Lighthouse phone score of 95 or more.
- The website browser tests, updated with the section.

**Target:** about half the current length on a phone.

## Would make it better, from the client

None of these stop the work.

1. Real photos of trucks, loading and drivers (`photography-shot-list.md`). This would make the biggest difference.
2. Real rates for the popular routes, so the sample labels can go.
3. Two or three shipper reviews with written permission.
4. Helvetica Neue web font files and licence, or a yes to Barlow for headings.
5. Phone number, WhatsApp number and address for the footer.
