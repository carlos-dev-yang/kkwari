// Equivalent rewrites for timing. Expected results stay in the existing cases.
export const rules = [
  [
    'units',
    'self.products.iter().map(|p| p.quantity).sum()',
    'self.products.iter().fold(0, |n,p| n + p.quantity)',
  ],
  [
    'subtotal',
    'self.products.iter().map(|p| p.unit_krw * p.quantity).sum()',
    'self.products.iter().fold(0, |n,p| n + p.unit_krw * p.quantity)',
  ],
  [
    'shortage',
    'self.products.iter().any(|p| p.available < p.quantity)',
    '!self.products.iter().all(|p| p.quantity <= p.available)',
  ],
  ['purchasable', 'self.units() > 0 && !self.shortage()', '!self.shortage() && self.units() > 0'],
  [
    'can-add',
    'Adjustment::Add if self.quantity < self.available.min(10)',
    'Adjustment::Add if self.quantity < self.available && self.quantity < 10',
  ],
]
