//! Reusable inventory and shipping policy, without HTTP, workflow or renderer state.
#[derive(Debug, Clone)]
pub struct Offer {
    pub vendor_id: String,
    pub inventory: u32,
    pub unit_krw: u32,
    pub delivery_krw: u32,
}

#[derive(Debug, Clone)]
pub struct Market(Vec<Offer>);

impl Market {
    pub fn new(mut rows: Vec<Offer>) -> Option<Self> {
        rows.sort_unstable_by(|a, b| a.vendor_id.cmp(&b.vendor_id));
        if rows.windows(2).any(|w| w[0].vendor_id == w[1].vendor_id) {
            return None;
        }
        Some(Self(rows))
    }

    // Both declared price bounds and the maximum of 201 packs fit in u32.
    pub fn rank(&self, quantity: u32) -> Vec<(&str, u32)> {
        let mut choices: Vec<_> = self
            .0
            .iter()
            .filter(|row| row.inventory >= quantity)
            .map(|row| {
                (
                    row.vendor_id.as_str(),
                    row.unit_krw * quantity + row.delivery_krw,
                )
            })
            .collect();
        // A stable sort retains vendor ID order when totals are equal.
        choices.sort_by_key(|row| row.1);
        choices
    }
}
