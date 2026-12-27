//! Shared print calculation. Both callers validate copies 1..10000 and inks 1..4.
pub struct Cost {
    pub sheets: u32,
    pub impressions: u32,
    pub total_krw: u32,
}

pub fn quote(copies: u32, inks: u32) -> Cost {
    let sheets = copies.div_ceil(2) + 5 * inks;
    let impressions = sheets * inks;
    let total_krw = 3000 * inks + 80 * sheets + 40 * impressions;
    Cost {
        sheets,
        impressions,
        total_krw,
    }
}
