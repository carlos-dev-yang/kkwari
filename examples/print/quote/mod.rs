use super::*;

// Local snapshot of Print Club's coast print and delivery terms.
const UNIT_KRW: u32 = 24_000;
const SHIPPING_KRW: u32 = 3_000;
const FREE_FROM_KRW: u32 = 50_000;

impl Estimate {
    fn new(quantity: u32, budget_krw: u32) -> Self {
        let subtotal_krw = quantity * UNIT_KRW;
        let shipping_krw = if subtotal_krw >= FREE_FROM_KRW {
            0
        } else {
            SHIPPING_KRW
        };
        Self {
            quantity,
            budget_krw,
            subtotal_krw,
            shipping_krw,
            total_krw: subtotal_krw + shipping_krw,
            confirmed: false,
        }
    }

    fn fits(&self) -> bool {
        self.total_krw <= self.budget_krw
    }

    fn largest_affordable(&self) -> Option<Self> {
        // Reducing the quantity can add shipping back to the bill.
        (1..self.quantity)
            .rev()
            .map(|n| Self::new(n, self.budget_krw))
            .find(Self::fits)
    }
}

#[derive(Clone, Debug, Default)]
pub struct State {
    estimate: Option<Estimate>,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        match cmd {
            Command::Review {
                quantity,
                budget_krw,
            } => {
                let estimate = self.estimate.insert(Estimate::new(quantity, budget_krw));
                if estimate.fits() {
                    Ok(Change::to(Phase::QuoteReview))
                } else {
                    Ok(Change::to(Phase::QuoteDeclined).error(Problem::Unavailable))
                }
            }
            Command::Confirm {} => {
                self.estimate
                    .as_mut()
                    .ok_or(Rejection::NotAllowed)?
                    .confirmed = true;
                Ok(Change::to(Phase::QuoteConfirmed))
            }
        }
    }

    fn view(&self, ctx: Context) -> Output {
        let declined = self
            .estimate
            .as_ref()
            .filter(|_| ctx.phase == Phase::QuoteDeclined);
        let offer = declined.and_then(Estimate::largest_affordable);
        Output {
            estimate: self.estimate,
            refusal: declined.map(|request| Refusal {
                reason: "BUDGET_EXCEEDED".into(),
                retryable: false,
                max_affordable_quantity: offer.map_or(0, |price| price.quantity),
                minimum_total_krw: Estimate::new(1, request.budget_krw).total_krw,
            }),
            alternative: offer.map(|price| Alternative {
                alternative_shipping_krw: price.shipping_krw,
                alternative_total_krw: price.total_krw,
            }),
        }
    }
}
