# Inventory reservations

Run public tests with `node --test --test-isolation=none` (single-process mode works inside a Windows workspace sandbox).

Use CommonJS and keep each named export. All functions are synchronous. Do not mutate inputs, share mutable output with inputs, or retain state between calls. Strings compare in ASCII order, case sensitive. Amounts and times are integers. Inputs are small and arithmetic stays safe.

## normalize(events)

Validate every record, even future events. Invalid input throws TypeError. The input is an array of records. Required fields are id and order (nonempty strings matching ^[A-Za-z0-9_-]+$), at (0 or later) and kind (hold, capture or cancel). A hold also requires ttl (>0) and a nonempty array lines of [sku, quantity] pairs. Each pair has exactly two elements. sku follows the id rule and quantity is positive. Ignore extra record fields. Do not coerce types.

Return a new array with only required fields. Combine repeated SKUs within each hold by summing quantities and sort its lines by SKU. Collapse identical normalized events with the same id. Conflicting normalized records for one id throw RangeError. Sort events by at ascending then id ascending.

## replay(stock, sorted, at)

stock is a valid array of distinct [sku, quantity] pairs with nonnegative quantities. sorted is normalized. Process events through the supplied nonnegative time at, inclusive. Before each event and at the final time, release holds expiring at or before that time. Expiry is hold.at + ttl.

Reserve all requested lines together or reject the hold if any item is unknown or insufficient. Reject a hold for an active or captured order. Cancel returns the reservation to stock. Capture consumes it permanently. Reject either action without an active hold. Expired, cancelled and rejected holds do not prevent a new hold for the same order. Rejections have no effect on stock.

Return {rows, active, rejected}. rows contains [sku, free, held, sold] for each stock entry in input order. active lists active order names sorted ascending. rejected lists rejected event ids in processing order.

## report(stock, events, at)

Call normalize then replay. Return the replay result with rows sorted by SKU and an extra totals field [free, held, sold] summed across rows. Propagate errors.
