/* Marketing demo only. Sample numbers, integer cents, no backend call.
   The real reconciliation rules live in the Recorda API. */
export type ScenarioKey = 'partial' | 'price' | 'duplicate';
export const SCENARIOS: { key: ScenarioKey; label: string }[] = [
  { key: 'partial', label: 'Short delivery' },
  { key: 'price', label: 'Price drift' },
  { key: 'duplicate', label: 'Double billing' },
];
export type Doc = { k: string; say: string; ref: string; qty: number; price: number; flag: boolean };
export type Scenario = { docs: Doc[]; rule: string; title: string; why: string; amount: string };

export const money = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export function buildScenario(key: ScenarioKey): Scenario {
  const unit = 1240;
  const docs: Doc[] = [
    { k: 'PO', say: 'Ordered', ref: 'PO-1048', qty: 500, price: unit, flag: false },
    { k: 'DC', say: 'Dispatched', ref: 'DC-7731', qty: 500, price: unit, flag: false },
    { k: 'GRN', say: 'Accepted', ref: 'GRN-3302', qty: 500, price: unit, flag: false },
    { k: 'INV', say: 'Billed', ref: 'INV-2291', qty: 500, price: unit, flag: false },
  ];
  if (key === 'partial') {
    docs[2].qty = 460; docs[2].flag = true;
    return { docs, rule: 'Quantity rule', title: '40 units billed but never accepted',
      why: 'Invoice INV-2291 charges 500 units. GRN-3302 accepted 460.', amount: money((docs[3].qty - docs[2].qty) * unit) };
  }
  if (key === 'price') {
    docs[3].price = 1310; docs[3].flag = true;
    return { docs, rule: 'Price rule', title: 'Invoice price is above the order price',
      why: 'PO-1048 agreed $12.40 per unit. INV-2291 bills $13.10.', amount: money((1310 - unit) * 500) };
  }
  docs.push({ k: 'INV', say: 'Billed again', ref: 'INV-2291', qty: 500, price: unit, flag: true });
  return { docs, rule: 'Duplicate rule', title: 'Same invoice number received twice',
    why: 'INV-2291 from the same supplier appears in two uploads.', amount: money(500 * unit) };
}
