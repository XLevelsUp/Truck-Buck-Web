# SOP: Dispatch

**Goal:** an accepted, verified truck and driver for every confirmed booking before the pickup
window, at or under the target cost.

## Opening (to a transporter)

> "Vanakkam / Namaste {owner}, TruckBuck dispatch. We have a {truck type} load from {pickup} to
> {drop} on {date}, offered at ₹{rate}. Can you take it?"

## Capture

1. Work the queue in pickup-time order; SLA-breached bookings first.
2. Offer to the ranked transporters (offer in batches, not one by one when time is short).
3. Log every outcome: accepted, declined (reason), counter (amount), no answer, call back at.
4. Counter above target: accept only within the margin rule, else ask the team lead.
5. On acceptance: choose a truck and driver from that transporter. Only valid trucks can be
   assigned; if none is valid, ask for another truck, never override.
6. Confirm the driver's language and phone with the transporter.

## Closing

> "Confirmed. Driver {name} with {vehicle} reports at {pickup} by {time}. We will share the
> loading contact on WhatsApp."

## Escalate to the team lead when

- no acceptance after two batches, or pickup is within 4 hours and unassigned;
- a transporter backs out after accepting (move the booking back to offered, with reason);
- only a non-network (spot) truck is available.
